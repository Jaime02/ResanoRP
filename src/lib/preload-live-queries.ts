import { DbClient } from "@tanstack/react-db";
import type { InitialQueryBuilder, LiveQueryOptions, QueryResult } from "@tanstack/react-db";
import { createIsomorphicFn } from "@tanstack/react-start";

import { formatClientError } from "@/lib/formatters";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";

// A slow Postgres subset would otherwise hold back the whole server render
const PRELOAD_TIMEOUT_MS = 5000;

/**
 * The live query a loader preloads, for a hook that may have nothing to query yet. With options it keeps their key and
 * builds the same query, so it picks up the preloaded result
 */
export function optionalLiveQuery<TQuery>(
  options: { queryKey: Array<unknown>; query: (q: InitialQueryBuilder) => TQuery } | undefined,
) {
  return { queryKey: options?.queryKey ?? [], query: (q: InitialQueryBuilder) => options?.query(q) };
}

/**
 * Lets the server render the given live queries with their rows. A component only picks a result up when it builds
 * its live query exactly like the preloaded one, because both are matched by the identity of the query.
 *
 * They load in a DbClient of their own and only their results are handed to the one rendering the request: loading
 * them there would sync their source collections, and every other query rendered over those collections would then
 * show rows the browser does not have yet when it hydrates.
 */
export const preloadLiveQueries = createIsomorphicFn().server(
  async (dbClient: DbClient, queries: Array<LiveQueryOptions>) => {
    const state = await loadLiveQueries(queries);
    if (state !== undefined) dbClient.hydrate(state);
  },
);

/**
 * Preloads one live query like `preloadLiveQueries` and gives its rows, for a loader that builds its next queries from
 * them as the component's hook does. Nothing when it fails, as the browser then loads it
 */
export const preloadLiveQueryRows = createIsomorphicFn().server(
  async (dbClient: DbClient, query: LiveQueryOptions): Promise<Array<unknown> | undefined> => {
    const state = await loadLiveQueries([query]);
    if (state === undefined) return undefined;
    dbClient.hydrate(state);
    return state.liveQueries?.[0]?.snapshot?.rows.map(({ value }) => value);
  },
);

type TNamedLiveQueries = Record<string, { queryKey: Array<unknown>; query: (q: InitialQueryBuilder) => unknown }>;
export type TLiveQueriesRows<TQueries extends TNamedLiveQueries> = {
  [TName in keyof TQueries]: Array<QueryResult<ReturnType<TQueries[TName]["query"]>>>;
};

/**
 * The rows of the given live queries, by name, for a page that shows them until PowerSync has brought the tables its
 * hook waits for. Unlike `preloadLiveQueries`, its hook does not run the queries meanwhile: loading them from Postgres
 * in the browser read whole tables. Nothing when they fail, or when the browser navigates, as PowerSync then has them
 */
export const loadLiveQueryRows = createIsomorphicFn().server(
  async <TQueries extends TNamedLiveQueries>(queries: TQueries): Promise<TLiveQueriesRows<TQueries> | undefined> => {
    const names = Object.keys(queries);
    const state = await loadLiveQueries(names.map((name) => queries[name] as LiveQueryOptions));
    if (state === undefined) return undefined;
    // Dehydrated in the order they were preloaded in
    return Object.fromEntries(
      names.map((name, index) => [name, state.liveQueries?.[index]?.snapshot?.rows.map(({ value }) => value) ?? []]),
    ) as TLiveQueriesRows<TQueries>;
  },
);

async function loadLiveQueries(queries: Array<LiveQueryOptions>) {
  const loadingDbClient = new DbClient();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(queries.map(async (query) => loadingDbClient.preloadLiveQuery(query))),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(`The live queries took longer than ${PRELOAD_TIMEOUT_MS}ms to load`));
        }, PRELOAD_TIMEOUT_MS);
      }),
    ]);
    return loadingDbClient.dehydrate({ shouldDehydrateCollection: () => false });
  } catch (error) {
    // The page still renders, and the browser loads the queries itself, as it does for a filter Postgres cannot answer
    await log(LoggerLevels.info, LogMessages.liveQueriesPreloadFailed, {
      error: formatClientError(error),
    });
    return undefined;
  } finally {
    clearTimeout(timeout);
    await loadingDbClient.cleanup();
  }
}
