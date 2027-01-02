import type { CollectionConfig, Context, InitialQueryBuilder, QueryBuilder } from "@tanstack/react-db";
import { useLiveQuery } from "@tanstack/react-db";
import { useHydrated, useMatch } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

import type { powerSyncCollection } from "@/collections/base";
import { loadRowCount, optionalLiveQuery } from "@/lib/preload-live-queries";
import { toCountRequest } from "@/lib/table-subset-fns";
import { usePowerSynced } from "@/lib/use-power-synced";

/**
 * The count of a table counted in Postgres shows until PowerSync has brought the table: the one the server rendered with
 * (`preloadTableQueries`), and one asked for here when the filters change, as no loader waits for it in the browser. The
 * count query only runs once PowerSync has the table, as from Postgres it would download the whole table to count it. It
 * takes over once it is ready. Until then the count does not follow the user's own changes or other users'
 */
export function useRowCount(
  countQuery: { queryKey: Array<unknown>; query: (q: InitialQueryBuilder) => QueryBuilder<Context> },
  collection: ReturnType<typeof powerSyncCollection<CollectionConfig<any, any, any, any> & { schema: any }>>,
): number | null {
  const isPowerSynced = usePowerSynced(useMemo(() => [collection], [collection]));
  const request = toCountRequest(countQuery.query);
  const requestId = JSON.stringify(request ?? null);
  const isHydrated = useHydrated();
  const preloaded = useMatch({ strict: false, select: ({ loaderData }) => loaderData?.preloadedRowCount });
  // The router keeps the server's count, which may be old when the user comes back to the list
  const [loaded, setLoaded] = useState(isHydrated ? undefined : preloaded);
  // Nothing until it is counted, and null when Postgres could not count it
  const shown = loaded?.requestId === requestId ? loaded.count : undefined;
  const canQuery = isPowerSynced || request === undefined || shown === null;
  const isCountNeeded = !canQuery && shown === undefined;
  const fetchCount = useEffectEvent(async () => (request === undefined ? null : loadRowCount(request)));

  useEffect(() => {
    if (!isCountNeeded) return;
    let active = true;
    void fetchCount().then((count) => {
      if (active) setLoaded({ count, requestId });
    });
    return () => {
      active = false;
    };
  }, [isCountNeeded, requestId]);

  const { data, isReady } = useLiveQuery(optionalLiveQuery(canQuery ? countQuery : undefined));
  const countData = (data ?? []) as Array<{ count: number }>;

  return canQuery && isReady ? (countData[0]?.count ?? 0) : (shown ?? null);
}
