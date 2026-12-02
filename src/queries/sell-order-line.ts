import type { InitialQueryBuilder } from "@tanstack/react-db";
import { and, eq, isNull, useLiveQuery, materialize, not } from "@tanstack/react-db";
import { useMemo } from "react";

import blueprintCollection from "@/collections/blueprint";
import partCollection from "@/collections/part";
import partReferenceCollection from "@/collections/part-reference";
import productionOrderCollection from "@/collections/production-order";
import sellOrderCollection from "@/collections/sell-order";
import sellOrderLineCollection from "@/collections/sell-order-line";
import { optionalLiveQuery } from "@/lib/preload-live-queries";
import { sortPendingSellOrderLines } from "@/lib/sell-order-line";
import { productionOrderStatusFields } from "@/queries/production-order";

// Shared with the loader that preloads the create delivery note page on the server, which only matches a query built
// the same way
export function pendingSellOrderLinesQuery(clientId: number) {
  return {
    queryKey: ["pendingSellOrderLines", clientId],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ sellOrderLine: sellOrderLineCollection })
        .innerJoin({ sellOrder: sellOrderCollection }, ({ sellOrderLine, sellOrder }) =>
          eq(sellOrderLine.sellOrderId, sellOrder.id),
        )
        .where(({ sellOrderLine, sellOrder }) =>
          and(isNull(sellOrderLine.deletedAt), isNull(sellOrder.deletedAt), not(eq(sellOrderLine.pendingQuantity, 0))),
        )
        .select(({ sellOrderLine, sellOrder }) => ({
          ...sellOrderLine,
          sellOrder,
          productionOrders: materialize(
            q
              .from({ productionOrder: productionOrderCollection })
              .where(({ productionOrder }) => eq(productionOrder.sellOrderLineId, sellOrderLine.id))
              .select(({ productionOrder }) => ({
                ...productionOrder,
                ...productionOrderStatusFields(q, productionOrder),
              })),
          ),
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
        }))
        .where(({ sellOrder }) => eq(sellOrder.clientId, clientId)),
  };
}

export function useQueryPendingSellOrderLines({ clientId }: { clientId: number | null }) {
  // No Cliente chosen yet has no pending lines
  const { data, ...rest } = useLiveQuery(
    optionalLiveQuery(clientId === null ? undefined : pendingSellOrderLinesQuery(clientId)),
  );

  const sortedData = useMemo(() => {
    if (clientId === null) return [];
    return data === undefined ? undefined : sortPendingSellOrderLines(data);
  }, [data, clientId]);

  return { ...rest, data: sortedData };
}
export type TPendingSellOrderLine = NonNullable<ReturnType<typeof useQueryPendingSellOrderLines>["data"]>[number];

export function useQuerySellOrderLineToProduce(sellOrderLineId?: number) {
  return useLiveQuery({
    query: (q) =>
      sellOrderLineId === undefined
        ? undefined
        : q
            .from({ sellOrderLine: sellOrderLineCollection })
            .where(({ sellOrderLine }) => eq(sellOrderLine.id, sellOrderLineId))
            .select(({ sellOrderLine }) => ({
              ...sellOrderLine,
              partReference: materialize(
                q
                  .from({ partReference: partReferenceCollection })
                  .where(({ partReference }) => eq(partReference.id, sellOrderLine.partReferenceId))
                  .findOne(),
              ),
              sellOrder: materialize(
                q
                  .from({ sellOrder: sellOrderCollection })
                  .where(({ sellOrder }) => eq(sellOrder.id, sellOrderLine.sellOrderId))
                  .findOne(),
              ),
            }))
            .findOne(),
  });
}
