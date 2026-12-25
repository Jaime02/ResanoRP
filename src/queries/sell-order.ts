import type { DbClient, InitialQueryBuilder } from "@tanstack/react-db";
import {
  and,
  count,
  eq,
  gt,
  groupKeys,
  gte,
  ilike,
  isNull,
  isUndefined,
  lt,
  lte,
  materialize,
  not,
  or,
  useLiveQuery,
} from "@tanstack/react-db";
import { z } from "zod";

import blueprintCollection from "@/collections/blueprint";
import clientCollection from "@/collections/client";
import partCollection from "@/collections/part";
import partReferenceCollection from "@/collections/part-reference";
import paymentMethodCollection from "@/collections/payment-method";
import sellOrderCollection from "@/collections/sell-order";
import sellOrderLineCollection from "@/collections/sell-order-line";
import { endOfAppDay, startOfAppDay } from "@/lib/dates";
import { optionalLiveQuery, preloadLiveQueries, preloadLiveQueryRows } from "@/lib/preload-live-queries";
import { getAccentInsensitiveLikePattern, includesIgnoringAccents } from "@/lib/utils";
import { deliveryNoteLinesBySellOrderLineIdsQuery } from "@/queries/delivery-note";
import { productionOrderStatusesBySellOrderLineIdsQuery } from "@/queries/production-order";
import { requiredIdSchema } from "@/schemas";
import type { TSort } from "@/schemas";
import { SellOrderStatus } from "@/schemas/sell-order";
import type { TSellOrderFilters } from "@/schemas/sell-order";
import { getFilterValue } from "@/schemas/utils";
import { DEFAULT_PAGINATION, type TBaseQueryProps } from "@/types";

const DEFAULT_SORTING: Array<TSort> = [{ id: "id", desc: false }];

const getStatuses = (filters?: TSellOrderFilters) => getFilterValue(filters, "statuses") ?? [];

const readsJoinedTables = (filters?: TSellOrderFilters) =>
  getStatuses(filters).length > 0 || getFilterValue(filters, "clientName") != null;

function buildFilteredSellOrders(q: InitialQueryBuilder, filters?: TSellOrderFilters) {
  let query = q.from({ sellOrder: sellOrderCollection });

  const id = getFilterValue(filters, "id");
  if (id != null) {
    query = query.where(({ sellOrder }) => eq(sellOrder.id, id));
  }
  const receptionDate = getFilterValue(filters, "receptionDate");
  if (receptionDate?.startDate != null) {
    const startDate = startOfAppDay(receptionDate.startDate);
    query = query.where(({ sellOrder }) => gte(sellOrder.receptionDate, startDate));
  }
  if (receptionDate?.endDate != null) {
    const endDate = endOfAppDay(receptionDate.endDate);
    query = query.where(({ sellOrder }) => lte(sellOrder.receptionDate, endDate));
  }
  const clientReference = getFilterValue(filters, "clientReference");
  if (clientReference != null) {
    query = query.fn.where(({ sellOrder }) => includesIgnoringAccents(sellOrder.clientReference, clientReference));
  }
  const partId = getFilterValue(filters, "partId");
  if (partId != null) {
    // Grouped so that an order with several lines of the part does not fan out into repeated rows
    const sellOrdersWithPart = q
      .from({ partLine: sellOrderLineCollection })
      .innerJoin({ partLineReference: partReferenceCollection }, ({ partLine, partLineReference }) =>
        eq(partLine.partReferenceId, partLineReference.id),
      )
      .where(({ partLineReference }) => eq(partLineReference.partId, partId))
      .groupBy(groupKeys(({ partLine }) => partLine.sellOrderId))
      .select(({ partLine }) => ({ sellOrderId: partLine.sellOrderId }));
    query = query.innerJoin({ partLines: sellOrdersWithPart }, ({ sellOrder, partLines }) =>
      eq(sellOrder.id, partLines.sellOrderId),
    );
  }

  const clientName = getFilterValue(filters, "clientName");
  if (clientName != null) {
    // Starts from the few matching Clientes, so only their Pedidos go through the joins. The `ilike` is the part
    // of the filter that Postgres can run before PowerSync has the Clientes
    const matchingClients = q
      .from({ clientCandidate: clientCollection })
      .where(({ clientCandidate }) => ilike(clientCandidate.name, getAccentInsensitiveLikePattern(clientName)))
      .fn.where(({ clientCandidate }) => includesIgnoringAccents(clientCandidate.name, clientName))
      .select(({ clientCandidate }) => ({ id: clientCandidate.id }));
    query = query.innerJoin({ matchingClient: matchingClients }, ({ sellOrder, matchingClient }) =>
      eq(sellOrder.clientId, matchingClient.id),
    );
  }

  const statuses = getStatuses(filters);
  // Every Pedido goes through each join, so the pending Líneas and the Cliente are only joined when a status is
  // filtered. Named apart from the `client` include of the projection below, since an alias shared with an include leaks
  // into it
  if (statuses.length === 0) return query;

  const pendingLineCounts = q
    .from({ pendingLine: sellOrderLineCollection })
    .where(({ pendingLine }) => and(isNull(pendingLine.deletedAt), not(eq(pendingLine.pendingQuantity, 0))))
    .groupBy(({ pendingLine }) => pendingLine.sellOrderId)
    .select(({ pendingLine }) => ({ sellOrderId: pendingLine.sellOrderId, pendingLineCount: count(pendingLine.id) }));
  const lineCounts = q
    .from({ liveLine: sellOrderLineCollection })
    .where(({ liveLine }) => isNull(liveLine.deletedAt))
    .groupBy(({ liveLine }) => liveLine.sellOrderId)
    .select(({ liveLine }) => ({ sellOrderId: liveLine.sellOrderId, lineCount: count(liveLine.id) }));
  const statusQuery = query
    .leftJoin({ pendingLines: pendingLineCounts }, ({ sellOrder, pendingLines }) =>
      eq(sellOrder.id, pendingLines.sellOrderId),
    )
    .leftJoin({ lineCounts }, ({ sellOrder, lineCounts }) => eq(sellOrder.id, lineCounts.sellOrderId))
    .leftJoin({ statusClient: clientCollection }, ({ sellOrder, statusClient }) =>
      eq(sellOrder.clientId, statusClient.id),
    );
  return statusQuery.where(({ sellOrder, pendingLines, lineCounts, statusClient }) => {
    const isClientDeleted = and(not(isUndefined(statusClient)), not(isNull(statusClient.deletedAt)));
    return statuses
      .map((status) => {
        switch (status) {
          case SellOrderStatus.Deleted:
            return not(isNull(sellOrder.deletedAt));
          case SellOrderStatus.ClientDeleted:
            return and(isNull(sellOrder.deletedAt), isClientDeleted);
          case SellOrderStatus.Completed:
            return and(
              isNull(sellOrder.deletedAt),
              not(isClientDeleted),
              isUndefined(pendingLines),
              not(isUndefined(lineCounts)),
            );
          case SellOrderStatus.Pending:
            return and(
              isNull(sellOrder.deletedAt),
              not(isClientDeleted),
              or(not(isUndefined(pendingLines)), isUndefined(lineCounts)),
            );
        }
      })
      .reduce((combined, predicate) => or(combined, predicate));
  });
}

function sellOrderSelectProjection(
  q: InitialQueryBuilder,
  { filters, sorts, pagination = null }: TBaseQueryProps<TSellOrderFilters> = {},
) {
  const filtered = buildFilteredSellOrders(q, filters);
  const sortsByClientName = (sorts ?? DEFAULT_SORTING).some((sort) => sort.id === "clientName");
  // A filter that reads a joined table discards its Pedidos after every join, the one of the sort included. As a
  // subquery it discards them first, and the sort only joins the Cliente of the ones left
  let query =
    sortsByClientName && readsJoinedTables(filters)
      ? q.from({ sellOrder: filtered.select(({ sellOrder }) => ({ ...sellOrder })) })
      : filtered;

  for (const sort of sorts ?? DEFAULT_SORTING) {
    if (sort.id === "clientName") {
      query = query
        .leftJoin({ sortClient: clientCollection }, ({ sellOrder, sortClient }) =>
          eq(sellOrder.clientId, sortClient.id),
        )
        .orderBy(({ sortClient }) => sortClient.name, { direction: sort.desc ? "desc" : "asc", nulls: "last" });
      continue;
    }
    query = query.orderBy(({ sellOrder }) => sellOrder[sort.id as keyof typeof sellOrder], sort.desc ? "desc" : "asc");
  }

  if (pagination !== null) {
    query = query.limit(pagination.pageSize ?? 10).offset((pagination.pageIndex ?? 0) * (pagination.pageSize ?? 10));
  }

  return query.select(({ sellOrder }) => ({
    ...sellOrder,
    sellOrderLines: materialize(
      q
        .from({ sellOrderLine: sellOrderLineCollection })
        .where(({ sellOrderLine }) => eq(sellOrderLine.sellOrderId, sellOrder.id))
        .select(({ sellOrderLine }) => ({
          ...sellOrderLine,
          partReference: materialize(
            q
              .from({ partReference: partReferenceCollection })
              .where(({ partReference }) => eq(partReference.id, sellOrderLine.partReferenceId))
              .select(({ partReference }) => ({
                ...partReference,
                part: materialize(
                  q
                    .from({ part: partCollection })
                    .where(({ part }) => eq(part.id, partReference.partId))
                    .select(({ part }) => ({
                      ...part,
                      blueprints: materialize(
                        q
                          .from({ blueprint: blueprintCollection })
                          .where(({ blueprint }) => eq(blueprint.partId, part.id)),
                      ),
                    }))
                    .findOne(),
                ),
              }))
              .findOne(),
          ),
        })),
    ),
    client: materialize(
      q
        .from({ client: clientCollection })
        .where(({ client }) => eq(client.id, sellOrder.clientId))
        .findOne(),
    ),
    paymentMethod: materialize(
      q
        .from({ paymentMethod: paymentMethodCollection })
        .where(({ paymentMethod }) => eq(paymentMethod.id, sellOrder.paymentMethodId))
        .findOne(),
    ),
  }));
}

// Shared with the loader that preloads the sell order page on the server, which only matches a query built the same way
export function sellOrderByIdQuery(sellOrderId: number) {
  return {
    queryKey: ["sellOrderById", sellOrderId],
    query: (q: InitialQueryBuilder) =>
      sellOrderSelectProjection(q)
        .where(({ sellOrder }) => eq(sellOrder.id, sellOrderId))
        .findOne(),
  };
}

const sellOrderLineIdsSchema = z.array(z.object({ sellOrderLines: z.array(z.object({ id: requiredIdSchema })) }));

/**
 * Preloads the sell order page, with the production statuses of its lines: without them the server's rows had no
 * status until the browser loaded them after hydrating. The table builds that query from the ids of the lines of the
 * Pedido de venta, so this does too
 */
export async function preloadSellOrder(dbClient: DbClient, sellOrderId: number) {
  const sellOrders = sellOrderLineIdsSchema.safeParse(
    await preloadLiveQueryRows(dbClient, sellOrderByIdQuery(sellOrderId)),
  );
  if (!sellOrders.success) return;
  const sellOrderLineIds = sellOrders.data.flatMap(({ sellOrderLines }) => sellOrderLines.map(({ id }) => id));
  await preloadLiveQueries(dbClient, [
    productionOrderStatusesBySellOrderLineIdsQuery(sellOrderLineIds),
    deliveryNoteLinesBySellOrderLineIdsQuery(sellOrderLineIds),
  ]);
}

export function useQuerySellOrder({ editSellOrderId, skip = false }: { editSellOrderId?: number; skip?: boolean }) {
  return useLiveQuery(
    optionalLiveQuery(skip || editSellOrderId === undefined ? undefined : sellOrderByIdQuery(editSellOrderId)),
  );
}

export const DEFAULT_SELL_ORDER_TABLE_SORTING: Array<TSort> = [{ desc: true, id: "id" }];

export function sellOrderTableQueries({
  filters,
  sorts = DEFAULT_SELL_ORDER_TABLE_SORTING,
  pagination = DEFAULT_PAGINATION,
}: TBaseQueryProps<TSellOrderFilters> = {}) {
  return {
    count: {
      queryKey: ["sellOrderTableCount", filters],
      query: (q: InitialQueryBuilder) =>
        q
          .from({
            filteredSellOrder: buildFilteredSellOrders(q, filters).select(({ sellOrder }) => ({ id: sellOrder.id })),
          })
          .select(({ filteredSellOrder }) => ({ count: count(filteredSellOrder.id) })),
    },
    sellOrders: {
      queryKey: ["sellOrderTable", filters, sorts, pagination],
      query: (q: InitialQueryBuilder) => sellOrderSelectProjection(q, { filters, sorts, pagination }),
    },
  };
}

export function useQuerySellOrders(state: TBaseQueryProps<TSellOrderFilters> = {}) {
  const queries = sellOrderTableQueries(state);
  const { data: countData, isReady: isCountReady } = useLiveQuery(queries.count);
  const result = useLiveQuery(queries.sellOrders);

  return { ...result, rowCount: isCountReady ? (countData[0]?.count ?? 0) : null };
}

export function useQuerySellOrderNavigationIds(id?: number) {
  const { data: minSellOrder } = useLiveQuery((q) => {
    if (id === undefined) return undefined;
    return q
      .from({ order: sellOrderCollection })
      .select(({ order }) => ({ id: order.id }))
      .orderBy(({ order }) => order.id, "asc")
      .findOne();
  });
  const { data: maxSellOrder } = useLiveQuery((q) => {
    if (id === undefined) {
      return undefined;
    }
    return q
      .from({ order: sellOrderCollection })
      .select(({ order }) => ({ id: order.id }))
      .orderBy(({ order }) => order.id, "desc")
      .findOne();
  });
  const { data: previousSellOrder } = useLiveQuery((q) => {
    if (id === undefined) {
      return undefined;
    }
    return q
      .from({ order: sellOrderCollection })
      .where(({ order }) => lt(order.id, id))
      .select(({ order }) => ({ id: order.id }))
      .orderBy(({ order }) => order.id, "desc")
      .findOne();
  });
  const { data: nextSellOrder } = useLiveQuery((q) => {
    if (id === undefined) {
      return undefined;
    }
    return q
      .from({ order: sellOrderCollection })
      .where(({ order }) => gt(order.id, id))
      .select(({ order }) => ({ id: order.id }))
      .orderBy(({ order }) => order.id, "asc")
      .findOne();
  });

  return {
    minId: minSellOrder?.id ?? null,
    previousId: previousSellOrder?.id ?? null,
    nextId: nextSellOrder?.id ?? null,
    maxId: maxSellOrder?.id ?? null,
  };
}

export function useQuerySellOrderByClientReference({
  clientId,
  clientReference,
  skip,
}: {
  clientId: number | null;
  clientReference: string | null;
  skip?: boolean;
}) {
  return useLiveQuery((q) => {
    if (skip === true || clientId === null || clientReference === null) return undefined;
    return q
      .from({ sellOrder: sellOrderCollection })
      .where(({ sellOrder }) =>
        and(
          eq(sellOrder.clientId, clientId),
          eq(sellOrder.clientReference, clientReference),
          isNull(sellOrder.deletedAt),
        ),
      )
      .findOne();
  });
}
