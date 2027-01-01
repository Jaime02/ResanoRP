import type { CollectionConfig, Context, InitialQueryBuilder, QueryBuilder } from "@tanstack/react-db";
import { useLiveQuery } from "@tanstack/react-db";
import { deepEqual } from "fast-equals";
import { useEffect, useMemo } from "react";

import type { powerSyncCollection } from "@/collections/base";
import { keepShownRowCount, optionalLiveQuery } from "@/lib/preload-live-queries";
import type { TPreloadedRowCount } from "@/lib/preload-live-queries";
import { usePowerSynced } from "@/lib/use-power-synced";

/**
 * The count of a table that a loader counted in Postgres (`preloadTableQueries`) shows until PowerSync has brought the
 * table. Its count query only runs then, as from Postgres it would download the whole table to count it. It takes over
 * once it is ready. Until then the count does not follow the user's own changes or other users'
 */
export function useRowCount(
  countQuery: { queryKey: Array<unknown>; query: (q: InitialQueryBuilder) => QueryBuilder<Context> },
  collection: ReturnType<typeof powerSyncCollection<CollectionConfig<any, any, any, any> & { schema: any }>>,
  preloaded?: TPreloadedRowCount,
) {
  const isPowerSynced = usePowerSynced(useMemo(() => [collection], [collection]));
  useEffect(() => keepShownRowCount(preloaded), [preloaded]);
  const shown = preloaded !== undefined && deepEqual(preloaded.queryKey, countQuery.queryKey) ? preloaded.count : null;
  const canQuery = shown === null || isPowerSynced;
  const { data, isReady } = useLiveQuery(optionalLiveQuery(canQuery ? countQuery : undefined));
  const countData = (data ?? []) as Array<{ count: number }>;

  return canQuery && isReady ? (countData[0]?.count ?? 0) : shown;
}
