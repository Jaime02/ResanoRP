import { DbClient, Query } from "@tanstack/react-db";
import type { BaseQueryBuilder, InitialQueryBuilder, LiveQueryOptions, QueryResult } from "@tanstack/react-db";
import { createIsomorphicFn } from "@tanstack/react-start";
import { deepEqual } from "fast-equals";

import { isPowerSynced } from "@/collections/base";
import { formatClientError } from "@/lib/formatters";
import { countTableSubsetFn, toCountRequest } from "@/lib/table-subset-fns";
import type { TCountRequest } from "@/lib/table-subset-fns";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";

// A slow Postgres, or a request that never gets a response, would otherwise hold back the whole page
export const PRELOAD_TIMEOUT_MS = 5000;

async function withPreloadTimeout<TResult>(load: Promise<TResult>) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      load,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(`The preload took longer than ${PRELOAD_TIMEOUT_MS}ms`));
        }, PRELOAD_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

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

// Nothing in count when Postgres could not count the query
export type TPreloadedRowCount = { count: number | null; queryKey: Array<unknown> };
type TCountQuery = LiveQueryOptions & { queryKey: Array<unknown>; query: (q: InitialQueryBuilder) => unknown };

// The count of the list on screen. Only an effect sets it, so the server never shares one user's count with another
let shownRowCount: TPreloadedRowCount | undefined;

/**
 * Keeps the count of the list on screen for its loader, which runs again on every page or sort change, until the
 * returned function is called
 */
export function keepShownRowCount(rowCount: TPreloadedRowCount | undefined) {
  if (rowCount === undefined) return undefined;
  shownRowCount = rowCount;
  return () => {
    shownRowCount = undefined;
  };
}

async function preloadRowCount({ queryKey }: TCountQuery, request: TCountRequest): Promise<TPreloadedRowCount> {
  if (shownRowCount !== undefined && deepEqual(shownRowCount.queryKey, queryKey)) return shownRowCount;
  try {
    return { count: await withPreloadTimeout(countTableSubsetFn({ data: request })), queryKey };
  } catch (error) {
    // The page still works: the browser counts the table itself. Not awaited, as the log may get no response either
    void log(LoggerLevels.info, LogMessages.liveQueriesPreloadFailed, { error: formatClientError(error) });
    return { count: null, queryKey };
  }
}

/**
 * Preloads the rows of a table like `preloadLiveQueries`, and its count from Postgres, for a table that shows it until
 * PowerSync has brought the table (`useRowCount`). Preloaded as a live query, the count read the whole table: the server
 * loaded and counted it in TanStack DB and the browser then downloaded it again. Only a count
 * `toCountRequest` refuses is preloaded that way. Nothing when this browser already has the table, which counts it in memory
 */
export async function preloadTableQueries(
  dbClient: DbClient,
  countQuery: TCountQuery,
  rowsQuery: LiveQueryOptions,
): Promise<TPreloadedRowCount | undefined> {
  const source = toCountRequest((countQuery.query(new Query()) as BaseQueryBuilder)._getQuery());
  if (source === undefined) {
    await preloadLiveQueries(dbClient, [countQuery, rowsQuery]);
    return undefined;
  }
  if (!import.meta.env.SSR && isPowerSynced([dbClient.collection(source.descriptor)])) return undefined;
  // Together, so that a slow Postgres holds the page back for one timeout, not two
  const [rowCount] = await Promise.all([
    preloadRowCount(countQuery, source.request),
    preloadLiveQueries(dbClient, [rowsQuery]),
  ]);
  return rowCount;
}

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
  try {
    await withPreloadTimeout(Promise.all(queries.map(async (query) => loadingDbClient.preloadLiveQuery(query))));
    return loadingDbClient.dehydrate({ shouldDehydrateCollection: () => false });
  } catch (error) {
    // The page still renders, and the browser loads the queries itself, as it does for a filter Postgres cannot answer
    await log(LoggerLevels.info, LogMessages.liveQueriesPreloadFailed, {
      error: formatClientError(error),
    });
    return undefined;
  } finally {
    await loadingDbClient.cleanup();
  }
}
