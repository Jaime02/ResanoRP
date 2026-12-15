import { and, eq, gt, gte, inArray, isNull, lt, lte, materialize, or, useLiveQuery } from "@tanstack/react-db";
import type { DbClient, InitialQueryBuilder, Ref } from "@tanstack/react-db";
import { useMemo } from "react";
import { z } from "zod";

import clientCollection from "@/collections/client";
import coatingCollection from "@/collections/coating";
import partCollection from "@/collections/part";
import partReferenceCollection from "@/collections/part-reference";
import productionOrderCollection from "@/collections/production-order";
import sellOrderCollection from "@/collections/sell-order";
import sellOrderLineCollection from "@/collections/sell-order-line";
import treatmentReceptionCollection from "@/collections/treatment-reception";
import treatmentShipmentCollection from "@/collections/treatment-shipment";
import { endOfAppDay, startOfAppDay } from "@/lib/dates";
import { optionalLiveQuery, preloadLiveQueries, preloadLiveQueryRows } from "@/lib/preload-live-queries";
import { requiredIdSchema } from "@/schemas";
import type { TProductionOrder } from "@/schemas/production-order";

function treatmentPart(q: InitialQueryBuilder, owner: Ref<{ partId: number }>) {
  return materialize(
    q
      .from({ part: partCollection })
      .where(({ part }) => eq(part.id, owner.partId))
      .select(({ part }) => ({
        id: part.id,
        deletedAt: part.deletedAt,
        description: part.description,
        references: materialize(
          q
            .from({ partReference: partReferenceCollection })
            .where(({ partReference }) => eq(partReference.partId, part.id))
            .select(({ partReference }) => ({
              ...partReference,
              client: materialize(
                q
                  .from({ client: clientCollection })
                  .where(({ client }) => eq(client.id, partReference.clientId))
                  .findOne(),
              ),
            })),
        ),
        coating: materialize(
          q
            .from({ coating: coatingCollection })
            .where(({ coating }) => eq(coating.id, part.coatingId))
            .findOne(),
        ),
      }))
      .findOne(),
  );
}

function productionOrderSellOrderLine(q: InitialQueryBuilder, productionOrder: Ref<TProductionOrder>) {
  return {
    sellOrderLine: materialize(
      q
        .from({ sellOrderLine: sellOrderLineCollection })
        .where(({ sellOrderLine }) => eq(sellOrderLine.id, productionOrder.sellOrderLineId))
        .select(({ sellOrderLine }) => ({
          ...sellOrderLine,
          sellOrder: materialize(
            q
              .from({ sellOrder: sellOrderCollection })
              .where(({ sellOrder }) => eq(sellOrder.id, sellOrderLine.sellOrderId))
              .select(({ sellOrder }) => ({
                ...sellOrder,
                client: materialize(
                  q
                    .from({ client: clientCollection })
                    .where(({ client }) => eq(client.id, sellOrder.clientId))
                    .findOne(),
                ),
              }))
              .findOne(),
          ),
          partReference: materialize(
            q
              .from({ partReference: partReferenceCollection })
              .where(({ partReference }) => eq(partReference.id, sellOrderLine.partReferenceId))
              .findOne(),
          ),
        }))
        .findOne(),
    ),
  };
}

// Only the stored columns of the Orden de producción filter it, so Postgres answers the pending ones alone
export function treatmentPendingProductionOrdersQuery() {
  return {
    queryKey: ["treatmentPendingProductionOrders"],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ productionOrder: productionOrderCollection })
        .where(({ productionOrder }) =>
          and(
            isNull(productionOrder.deletedAt),
            eq(productionOrder.needsTreatment, true),
            gt(productionOrder.totalProducedQuantity, productionOrder.totalSentQuantity),
          ),
        )
        .orderBy(({ productionOrder }) => productionOrder.id)
        .select(({ productionOrder }) => ({
          ...productionOrder,
          part: treatmentPart(q, productionOrder),
          ...productionOrderSellOrderLine(q, productionOrder),
        })),
  };
}

export function useQueryTreatmentPendingProductionOrders() {
  const { data, ...rest } = useLiveQuery(treatmentPendingProductionOrdersQuery());

  const pendingProductionOrders = useMemo(
    () =>
      data
        .filter(
          (productionOrder) =>
            productionOrder.part?.deletedAt == null &&
            productionOrder.sellOrderLine?.deletedAt == null &&
            productionOrder.sellOrderLine?.sellOrder?.deletedAt == null,
        )
        .map((productionOrder) => ({
          ...productionOrder,
          producedQuantity: productionOrder.totalProducedQuantity,
          sentQuantity: productionOrder.totalSentQuantity,
          unsentQuantity: productionOrder.totalProducedQuantity - productionOrder.totalSentQuantity,
        })),
    [data],
  );
  return { ...rest, data: pendingProductionOrders };
}
export type TTreatmentPendingProductionOrder = ReturnType<
  typeof useQueryTreatmentPendingProductionOrders
>["data"][number];

interface TTreatmentBatchesQueryProps {
  partId?: number | null;
  date?: Date | null;
  // Only the shipments with parts still out, which Postgres answers alone by their stored received total
  pending?: boolean;
}

export function treatmentBatchesQuery({
  partId = null,
  date = null,
  pending = false,
  receivedShipmentIds = [],
}: TTreatmentBatchesQueryProps & { receivedShipmentIds?: Array<number> } = {}) {
  return {
    queryKey: ["treatment-batches", partId, date?.getTime(), pending, receivedShipmentIds],
    query: (q: InitialQueryBuilder) => {
      let query = q.from({ treatmentShipment: treatmentShipmentCollection });
      if (pending) {
        query = query.where(({ treatmentShipment }) =>
          lt(treatmentShipment.totalReceivedQuantity, treatmentShipment.quantity),
        );
      }
      if (partId != null) {
        query = query.where(({ treatmentShipment }) => eq(treatmentShipment.partId, partId));
      }
      // A shipment sent on another day is shown on the day its parts came back too
      if (date != null) {
        query = query.where(({ treatmentShipment }) =>
          or(
            and(gte(treatmentShipment.sentAt, startOfAppDay(date)), lte(treatmentShipment.sentAt, endOfAppDay(date))),
            inArray(treatmentShipment.id, receivedShipmentIds),
          ),
        );
      }
      return query
        .orderBy(({ treatmentShipment }) => treatmentShipment.id)
        .select(({ treatmentShipment }) => ({
          ...treatmentShipment,
          part: treatmentPart(q, treatmentShipment),
          productionOrder: materialize(
            q
              .from({ shipmentProductionOrder: productionOrderCollection })
              .where(({ shipmentProductionOrder }) =>
                eq(shipmentProductionOrder.id, treatmentShipment.productionOrderId),
              )
              .select(({ shipmentProductionOrder }) => ({
                ...shipmentProductionOrder,
                ...productionOrderSellOrderLine(q, shipmentProductionOrder),
              }))
              .findOne(),
          ),
          treatmentReceptions: materialize(
            q
              .from({ treatmentReception: treatmentReceptionCollection })
              .where(({ treatmentReception }) => eq(treatmentReception.treatmentShipmentId, treatmentShipment.id))
              .orderBy(({ treatmentReception }) => treatmentReception.id),
          ),
        }));
    },
  };
}

function treatmentReceptionsOfDateQuery(date: Date) {
  return {
    queryKey: ["treatment-receptions-of-date", date.getTime()],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ treatmentReception: treatmentReceptionCollection })
        .where(({ treatmentReception }) =>
          and(
            gte(treatmentReception.receivedAt, startOfAppDay(date)),
            lte(treatmentReception.receivedAt, endOfAppDay(date)),
          ),
        ),
  };
}

// Sorted, so the loader and the hook build the same batches query from the same receptions
function getReceivedShipmentIds(receptions: Array<{ treatmentShipmentId: number }>) {
  return [...new Set(receptions.map(({ treatmentShipmentId }) => treatmentShipmentId))].sort((a, b) => a - b);
}

const receptionsOfDateSchema = z.array(z.object({ treatmentShipmentId: requiredIdSchema }));

/** Preloads the history of a day: its receptions, then the shipments sent or received that day, as the hook does */
export async function preloadTreatmentHistory(dbClient: DbClient, date: Date) {
  const receptions = receptionsOfDateSchema.safeParse(
    await preloadLiveQueryRows(dbClient, treatmentReceptionsOfDateQuery(date)),
  );
  if (!receptions.success) return;
  await preloadLiveQueries(dbClient, [
    treatmentBatchesQuery({ date, receivedShipmentIds: getReceivedShipmentIds(receptions.data) }),
  ]);
}

export function useQueryTreatmentBatches({
  partId = null,
  date = null,
  pending = false,
  enabled = true,
}: TTreatmentBatchesQueryProps & { enabled?: boolean } = {}) {
  const { data: receptionsOfDate } = useLiveQuery(
    optionalLiveQuery(enabled && date != null ? treatmentReceptionsOfDateQuery(date) : undefined),
  );
  const receivedShipmentIds = useMemo(() => getReceivedShipmentIds(receptionsOfDate ?? []), [receptionsOfDate]);

  const { data, ...rest } = useLiveQuery(
    optionalLiveQuery(enabled ? treatmentBatchesQuery({ partId, date, pending, receivedShipmentIds }) : undefined),
  );

  const batches = useMemo(() => {
    const shipmentsBySentAt = new Map<number, Array<NonNullable<typeof data>[number] & { pendingQuantity: number }>>();
    for (const treatmentShipment of data ?? []) {
      const sentAt = treatmentShipment.sentAt.getTime();
      shipmentsBySentAt.set(sentAt, [
        ...(shipmentsBySentAt.get(sentAt) ?? []),
        { ...treatmentShipment, pendingQuantity: treatmentShipment.quantity - treatmentShipment.totalReceivedQuantity },
      ]);
    }
    return [...shipmentsBySentAt.entries()]
      .map(([sentAt, treatmentShipments]) => ({
        sentAt: new Date(sentAt),
        treatmentShipments,
        isReceived: treatmentShipments.every((treatmentShipment) => treatmentShipment.pendingQuantity === 0),
      }))
      .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
  }, [data]);
  return { ...rest, data: batches };
}
export type TTreatmentBatch = ReturnType<typeof useQueryTreatmentBatches>["data"][number];
export type TTreatmentBatchShipment = TTreatmentBatch["treatmentShipments"][number];
