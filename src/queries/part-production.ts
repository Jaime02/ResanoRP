import type { DbClient, InitialQueryBuilder, LiveQueryOptions } from "@tanstack/react-db";
import { count, eq, gte, inArray, lte, materialize, useLiveQuery } from "@tanstack/react-db";
import { useMemo } from "react";
import { z } from "zod";

import blueprintCollection from "@/collections/blueprint";
import clientCollection from "@/collections/client";
import machineCollection from "@/collections/machine";
import partCollection from "@/collections/part";
import partProductionCollection from "@/collections/part-production";
import partReferenceCollection from "@/collections/part-reference";
import productionOrderCollection from "@/collections/production-order";
import sellOrderCollection from "@/collections/sell-order";
import sellOrderLineCollection from "@/collections/sell-order-line";
import { endOfAppDay, startOfAppDay } from "@/lib/dates";
import { optionalLiveQuery, preloadLiveQueries, preloadLiveQueryRows } from "@/lib/preload-live-queries";
import { machinesQuery } from "@/queries/machine";
import { filterProductionOrders } from "@/queries/production-order";
import { requiredIdSchema } from "@/schemas";
import type { TSort } from "@/schemas";
import type { TPartProductionFilters, TTablePartProductionState } from "@/schemas/part-production";
import type { TProductionOrderFilters } from "@/schemas/production-order";
import { getFilterValue } from "@/schemas/utils";
import { DEFAULT_PAGINATION, type TBaseQueryProps } from "@/types";
import { MACHINE_PRODUCTION_HISTORY_PAGE_SIZE } from "@/types/machine";

const DEFAULT_SORTING: Array<TSort> = [{ id: "date", desc: true }];

// The ones of the Orden de producción filters, from useQueryPartProductionHistory
function buildFilteredPartProductions(
  query: InitialQueryBuilder,
  filters?: TPartProductionFilters,
  partProductionOrderIds?: Array<number>,
) {
  let q = query.from({ partProduction: partProductionCollection });

  if (partProductionOrderIds !== undefined) {
    q = q.where(({ partProduction }) => inArray(partProduction.productionOrderId, partProductionOrderIds));
  }
  if (getFilterValue(filters, "machineId") != null) {
    q = q.where(({ partProduction }) => eq(partProduction.machineId, getFilterValue(filters, "machineId")));
  }
  const dateFilter = getFilterValue(filters, "date");
  if (dateFilter?.startDate != null) {
    const startDate = startOfAppDay(dateFilter.startDate);
    q = q.where(({ partProduction }) => gte(partProduction.date, startDate));
  }
  if (dateFilter?.endDate != null) {
    const endDate = endOfAppDay(dateFilter.endDate);
    q = q.where(({ partProduction }) => lte(partProduction.date, endDate));
  }
  return q;
}

function partProductionSelectProjection({
  query,
  filters,
  partProductionOrderIds,
  pagination = DEFAULT_PAGINATION,
  sorts,
}: {
  query: InitialQueryBuilder;
  partProductionOrderIds?: Array<number>;
} & TBaseQueryProps<TPartProductionFilters>) {
  let q = buildFilteredPartProductions(query, filters, partProductionOrderIds);

  for (const sort of sorts ?? DEFAULT_SORTING) {
    q = q.orderBy(
      ({ partProduction }) => partProduction[sort.id as keyof typeof partProduction],
      sort.desc ? "desc" : "asc",
    );
  }

  if (pagination !== null) {
    q = q.limit(pagination.pageSize ?? 10).offset((pagination.pageIndex ?? 0) * (pagination.pageSize ?? 10));
  }

  return q.select(({ partProduction }) => ({
    ...partProduction,
    machine: materialize(
      query
        .from({ machine: machineCollection })
        .where(({ machine }) => eq(machine.id, partProduction.machineId))
        .findOne(),
    ),
    productionOrder: materialize(
      query
        .from({ partProductionProductionOrder: productionOrderCollection })
        .where(({ partProductionProductionOrder }) =>
          eq(partProductionProductionOrder.id, partProduction.productionOrderId),
        )
        .select(({ partProductionProductionOrder }) => ({
          ...partProductionProductionOrder,
          part: materialize(
            query
              .from({ part: partCollection })
              .where(({ part }) => eq(part.id, partProductionProductionOrder.partId))
              .select(({ part }) => ({
                ...part,
                blueprints: materialize(
                  query
                    .from({ blueprint: blueprintCollection })
                    .where(({ blueprint }) => eq(blueprint.partId, part.id)),
                ),
                references: materialize(
                  query
                    .from({ partReference: partReferenceCollection })
                    .where(({ partReference }) => eq(partReference.partId, part.id))
                    .select(({ partReference }) => ({
                      ...partReference,
                      client: materialize(
                        query
                          .from({ client: clientCollection })
                          .where(({ client }) => eq(client.id, partReference.clientId))
                          .findOne(),
                      ),
                    })),
                ),
              }))
              .findOne(),
          ),
          sellOrderLine: materialize(
            query
              .from({ sellOrderLine: sellOrderLineCollection })
              .where(({ sellOrderLine }) => eq(sellOrderLine.id, partProductionProductionOrder.sellOrderLineId))
              .select(({ sellOrderLine }) => ({
                ...sellOrderLine,
                partReference: materialize(
                  query
                    .from({ partReference: partReferenceCollection })
                    .where(({ partReference }) => eq(partReference.id, sellOrderLine.partReferenceId))
                    .findOne(),
                ),
                sellOrder: materialize(
                  query
                    .from({ sellOrder: sellOrderCollection })
                    .where(({ sellOrder }) => eq(sellOrder.id, sellOrderLine.sellOrderId))
                    .select(({ sellOrder }) => ({
                      ...sellOrder,
                      client: materialize(
                        query
                          .from({ client: clientCollection })
                          .where(({ client }) => eq(client.id, sellOrder.clientId))
                          .findOne(),
                      ),
                    }))
                    .findOne(),
                ),
              }))
              .findOne(),
          ),
        }))
        .findOne(),
    ),
  }));
}

// Shared with the loader that preloads the machine production history, which only matches queries built the same way
export function getMachineProductionHistoryQueryProps(
  machineId: number | undefined,
  state: TTablePartProductionState | undefined,
) {
  return {
    filters: state?.filters ?? [{ id: "machineId" as const, value: machineId ?? null }],
    pagination:
      state?.pagination === null ? null : { pageSize: MACHINE_PRODUCTION_HISTORY_PAGE_SIZE, ...state?.pagination },
    sorts: state?.sorts,
  };
}

function getPartProductionOrderFilters(filters: TPartProductionFilters | undefined) {
  return (filters ?? []).filter(
    (filter): filter is Extract<typeof filter, { id: TProductionOrderFilters[number]["id"] }> =>
      filter.id !== "date" && filter.id !== "machineId" && filter.value != null,
  );
}

// Also preloaded on the server, which only matches queries built the same way
function partProductionOrderIdsQuery(productionOrderFilters: ReturnType<typeof getPartProductionOrderFilters>) {
  return {
    // The functional filters make the query unhashable, so its identity can only come from a queryKey
    queryKey: ["partProductionOrderIds", productionOrderFilters],
    query: (q: InitialQueryBuilder) =>
      filterProductionOrders(q, productionOrderFilters).select(({ productionOrder }) => ({ id: productionOrder.id })),
  };
}

// Sorted, as the ids are part of the key of the next queries and the server and the browser list their rows apart
function getPartProductionOrderIds(partProductionOrders: Array<{ id: number }>) {
  return partProductionOrders.map(({ id }) => id).sort((a, b) => a - b);
}

function partProductionHistoryQueries({
  filters,
  partProductionOrderIds,
  pagination,
  sorts,
}: { partProductionOrderIds?: Array<number> } & TBaseQueryProps<TPartProductionFilters>) {
  return {
    count: {
      queryKey: ["partProductionHistoryCount", filters, partProductionOrderIds],
      query: (q: InitialQueryBuilder) =>
        buildFilteredPartProductions(q, filters, partProductionOrderIds).select(({ partProduction }) => ({
          count: count(partProduction.id),
        })),
    },
    partProductions: {
      queryKey: ["partProductionHistory", filters, partProductionOrderIds, pagination, sorts],
      query: (query: InitialQueryBuilder) =>
        partProductionSelectProjection({ query, filters, partProductionOrderIds, pagination, sorts }),
    },
  };
}

const partProductionOrdersSchema = z.array(z.object({ id: requiredIdSchema }));

/**
 * Preloads the production history of a Máquina, or of every one without it. The
 * hook looks the Órdenes de producción of the filters up first and filters the Producciones by their ids, so this does too
 */
export async function preloadPartProductionHistory(
  dbClient: DbClient,
  machineId: number | undefined,
  state: TTablePartProductionState | undefined,
) {
  const queryProps = getMachineProductionHistoryQueryProps(machineId, state);
  const productionOrderFilters = getPartProductionOrderFilters(queryProps.filters);
  const partProductionOrders =
    productionOrderFilters.length > 0
      ? partProductionOrdersSchema.safeParse(
          await preloadLiveQueryRows(dbClient, partProductionOrderIdsQuery(productionOrderFilters)),
        )
      : undefined;
  // The Máquina filter shows its machine from the list of every machine
  const queries: Array<LiveQueryOptions> = [machinesQuery()];
  if (partProductionOrders?.success !== false) {
    const { count, partProductions } = partProductionHistoryQueries({
      ...queryProps,
      partProductionOrderIds: partProductionOrders && getPartProductionOrderIds(partProductionOrders.data),
    });
    queries.push(count, partProductions);
  }
  await preloadLiveQueries(dbClient, queries);
}

export function useQueryPartProductionHistory({
  skip = false,
  filters,
  pagination,
  sorts,
}: {
  skip?: boolean;
} & TBaseQueryProps<TPartProductionFilters> = {}) {
  // Its Órdenes de producción first: filtered through a join, every Producción was read before the filter kept its
  // own, and their Órdenes de producción looked up by too many keys to load them from Postgres
  const productionOrderFilters = useMemo(() => getPartProductionOrderFilters(filters), [filters]);
  const hasProductionOrderFilters = productionOrderFilters.length > 0;
  const { data: partProductionOrders, isReady: arePartProductionOrdersReady } = useLiveQuery(
    optionalLiveQuery(
      skip || !hasProductionOrderFilters ? undefined : partProductionOrderIdsQuery(productionOrderFilters),
    ),
  );
  const partProductionOrderIds = useMemo(
    () => (hasProductionOrderFilters ? getPartProductionOrderIds(partProductionOrders ?? []) : undefined),
    [hasProductionOrderFilters, partProductionOrders],
  );
  const waitsForPartProductionOrders = hasProductionOrderFilters && !arePartProductionOrdersReady;

  const queries =
    skip || waitsForPartProductionOrders
      ? undefined
      : partProductionHistoryQueries({ filters, partProductionOrderIds, pagination, sorts });
  const { data: countData, isReady: isCountReady } = useLiveQuery(optionalLiveQuery(queries?.count));
  const result = useLiveQuery(optionalLiveQuery(queries?.partProductions));

  return {
    ...result,
    isLoading: result.isLoading || (!skip && waitsForPartProductionOrders),
    rowCount: isCountReady ? (countData?.at(0)?.count ?? 0) : null,
  };
}

export type TPartProductionHistory = NonNullable<ReturnType<typeof useQueryPartProductionHistory>["data"]>[number];
