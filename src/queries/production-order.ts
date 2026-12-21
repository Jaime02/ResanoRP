import {
  eq,
  sum,
  useLiveQuery,
  materialize,
  ilike,
  count,
  and,
  or,
  not,
  isNull,
  isUndefined,
  gt,
  gte,
  multiply,
  inArray,
  coalesce,
  collectionOptions,
  liveQueryCollectionOptions,
  prepareLiveQueryValue,
} from "@tanstack/react-db";
import type { DbClient, IR, InitialQueryBuilder, Ref } from "@tanstack/react-db";
import { useMemo } from "react";

import blueprintCollection from "@/collections/blueprint";
import clientCollection from "@/collections/client";
import coatingCollection from "@/collections/coating";
import deliveryNoteLineCollection from "@/collections/delivery-note-line";
import machineCollection from "@/collections/machine";
import machineProductionOrderQueueCollection from "@/collections/machine-production-order-queue";
import materialCollection from "@/collections/material";
import partCollection from "@/collections/part";
import partFeatureCollection from "@/collections/part-feature";
import partMaterialCollection from "@/collections/part-material";
import partProductionCollection from "@/collections/part-production";
import partReferenceCollection from "@/collections/part-reference";
import productionOrderCollection from "@/collections/production-order";
import qualityCheckCollection from "@/collections/quality-check";
import rawMaterialCollection from "@/collections/raw-material";
import sellOrderCollection from "@/collections/sell-order";
import sellOrderLineCollection from "@/collections/sell-order-line";
import shapeCollection from "@/collections/shape";
import treatmentReceptionCollection from "@/collections/treatment-reception";
import treatmentShipmentCollection from "@/collections/treatment-shipment";
import { getNumericPartWidth, isMachineCompatible } from "@/lib/machine";
import { optionalLiveQuery } from "@/lib/preload-live-queries";
import type { TLiveQueriesRows } from "@/lib/preload-live-queries";
import { computeProductionOrderStatus } from "@/lib/production-order";
import type { TProductionOrderStatusInput } from "@/lib/production-order";
import { usePowerSynced } from "@/lib/use-power-synced";
import { getAccentInsensitiveLikePattern, includesIgnoringAccents } from "@/lib/utils";
import type { TSort } from "@/schemas";
import type { TProductionOrder, TProductionOrderFilters, TTableProductionOrderState } from "@/schemas/production-order";
import { ASSIGNABLE_PRODUCTION_ORDER_STATUSES, ProductionOrderStatus } from "@/schemas/production-order";
import type { TSellOrder } from "@/schemas/sell-order";
import type { TSellOrderLine } from "@/schemas/sell-order-line";
import { getFilterValue } from "@/schemas/utils";
import { DEFAULT_PAGINATION } from "@/types";
import type { BaseMachine } from "@/types/machine";

export const DEFAULT_PRODUCTION_ORDER_SORTING: Array<TSort> = [{ id: "dimension", desc: false }];

function treatmentQuantityFields(q: InitialQueryBuilder, productionOrder: Ref<TProductionOrder>) {
  return {
    sentQuantity: materialize(
      q
        .from({ rowShipment: treatmentShipmentCollection })
        .where(({ rowShipment }) => eq(rowShipment.productionOrderId, productionOrder.id))
        .select(({ rowShipment }) => ({ sentQuantity: sum(rowShipment.quantity) }))
        .findOne(),
    ),
    receivedQuantity: materialize(
      q
        .from({ rowReception: treatmentReceptionCollection })
        .innerJoin({ rowReceptionShipment: treatmentShipmentCollection }, ({ rowReception, rowReceptionShipment }) =>
          eq(rowReceptionShipment.id, rowReception.treatmentShipmentId),
        )
        .where(({ rowReceptionShipment }) => eq(rowReceptionShipment.productionOrderId, productionOrder.id))
        .select(({ rowReception }) => ({ receivedQuantity: sum(rowReception.quantity) }))
        .findOne(),
    ),
  };
}

// Also nested in the pending lines query, so the server renders their statuses with them
export function productionOrderStatusFields(q: InitialQueryBuilder, productionOrder: Ref<TProductionOrder>) {
  return {
    ...treatmentQuantityFields(q, productionOrder),
    part: materialize(
      q
        .from({ part: partCollection })
        .where(({ part }) => eq(part.id, productionOrder.partId))
        .findOne(),
    ),
    assignedMachines: materialize(
      q
        .from({ machine: machineCollection })
        .where(({ machine }) => eq(machine.activeProductionOrderId, productionOrder.id)),
    ),
  };
}

// The rows a Máquina reads in its queue dialog, which share their columns
export function productionOrderSummaryFields(q: InitialQueryBuilder, productionOrder: Ref<TProductionOrder>) {
  return {
    sellOrderLine: materialize(
      q
        .from({ sellOrderLine: sellOrderLineCollection })
        .where(({ sellOrderLine }) => eq(sellOrderLine.id, productionOrder.sellOrderLineId))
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
        }))
        .findOne(),
    ),
    part: materialize(
      q
        .from({ part: partCollection })
        .where(({ part }) => eq(part.id, productionOrder.partId))
        .select(({ part }) => ({
          ...part,
          shape: materialize(
            q
              .from({ shape: shapeCollection })
              .where(({ shape }) => eq(part.shapeId, shape.id))
              .findOne(),
          ),
          blueprints: materialize(
            q.from({ blueprint: blueprintCollection }).where(({ blueprint }) => eq(blueprint.partId, part.id)),
          ),
        }))
        .findOne(),
    ),
  };
}

export function getLineProductionOrderStatus(
  productionOrder: Omit<Parameters<typeof getProductionOrderStatus>[0], "sellOrderLine">,
) {
  return getProductionOrderStatus({
    ...productionOrder,
    // The Línea checks its own deletion, and the one of its Pedido, before its Órdenes de producción
    sellOrderLine: undefined,
  });
}

export function productionOrderStatusesBySellOrderLineIdsQuery(sellOrderLineIds: Array<number>) {
  return {
    queryKey: ["productionOrderStatusesBySellOrderLineIds", sellOrderLineIds],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ productionOrder: productionOrderCollection })
        .where(({ productionOrder }) => inArray(productionOrder.sellOrderLineId, sellOrderLineIds))
        .select(({ productionOrder }) => ({
          ...productionOrder,
          ...productionOrderStatusFields(q, productionOrder),
        })),
  };
}

export function useQueryProductionOrderStatusesBySellOrderLineIds(sellOrderLineIds: Array<number>) {
  const { data, ...rest } = useLiveQuery(productionOrderStatusesBySellOrderLineIdsQuery(sellOrderLineIds));

  const productionOrderStatuses = useMemo(
    () =>
      data.map((productionOrder) => ({
        id: productionOrder.id,
        quantity: productionOrder.quantity,
        sellOrderLineId: productionOrder.sellOrderLineId,
        status: getLineProductionOrderStatus(productionOrder),
        totalProducedQuantity: productionOrder.totalProducedQuantity,
      })),
    [data],
  );
  return { ...rest, data: productionOrderStatuses };
}

function productionOrderDetailFields(q: InitialQueryBuilder, productionOrder: Ref<TProductionOrder>) {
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
        }))
        .findOne(),
    ),
    part: materialize(
      q
        .from({ part: partCollection })
        .where(({ part }) => eq(part.id, productionOrder.partId))
        .select(({ part }) => ({
          ...part,
          coating: materialize(
            q
              .from({ coating: coatingCollection })
              .where(({ coating }) => eq(coating.id, part.coatingId))
              .findOne(),
          ),
          materials: materialize(
            q
              .from({ partMaterial: partMaterialCollection })
              .innerJoin({ material: materialCollection }, ({ material, partMaterial }) =>
                eq(partMaterial.materialId, material.id),
              )
              .where(({ partMaterial }) => eq(partMaterial.partId, part.id))
              .select(({ material }) => ({
                ...material,
                rawMaterial: materialize(
                  q
                    .from({ rawMaterial: rawMaterialCollection })
                    .where(({ rawMaterial }) => eq(rawMaterial.id, material.rawMaterialId))
                    .findOne(),
                ),
                shape: materialize(
                  q
                    .from({ shape: shapeCollection })
                    .where(({ shape }) => eq(shape.id, material.shapeId))
                    .findOne(),
                ),
              })),
          ),
          shape: materialize(
            q
              .from({ shape: shapeCollection })
              .where(({ shape }) => eq(shape.id, part.shapeId))
              .findOne(),
          ),
          blueprints: materialize(
            q.from({ blueprint: blueprintCollection }).where(({ blueprint }) => eq(blueprint.partId, part.id)),
          ),
          features: materialize(
            q
              .from({ partFeature: partFeatureCollection })
              .where(({ partFeature }) => eq(partFeature.partId, part.id))
              .orderBy(({ partFeature }) => partFeature.id),
          ),
        }))
        .findOne(),
    ),
    qualityChecks: materialize(
      q
        .from({ qualityCheck: qualityCheckCollection })
        .where(({ qualityCheck }) => eq(qualityCheck.productionOrderId, productionOrder.id))
        .orderBy(({ qualityCheck }) => qualityCheck.checkedAt),
    ),
  };
}

export function useQueryActiveProductionOrder({ productionOrderId }: { productionOrderId?: number | null }) {
  return useLiveQuery((q) => {
    if (productionOrderId == null) return undefined;
    return q
      .from({ productionOrder: productionOrderCollection })
      .where(({ productionOrder }) => eq(productionOrder.id, productionOrderId))
      .select(({ productionOrder }) => ({ ...productionOrder, ...productionOrderDetailFields(q, productionOrder) }))
      .findOne();
  });
}

// Shared with the loader of the production panel. It starts from the machine, whose active order the loader cannot
// know yet, as the root loader is still preloading the machine
export function machineActiveProductionOrderQuery(machineId: number) {
  return {
    queryKey: ["machineActiveProductionOrder", machineId],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ machine: machineCollection })
        .where(({ machine }) => eq(machine.id, machineId))
        .innerJoin({ productionOrder: productionOrderCollection }, ({ machine, productionOrder }) =>
          eq(machine.activeProductionOrderId, productionOrder.id),
        )
        .select(({ productionOrder }) => ({ ...productionOrder, ...productionOrderDetailFields(q, productionOrder) }))
        .findOne(),
  };
}

export function useQueryMachineActiveProductionOrder(machineId?: number) {
  return useLiveQuery(
    optionalLiveQuery(machineId === undefined ? undefined : machineActiveProductionOrderQuery(machineId)),
  );
}
export type TActiveProductionOrder = NonNullable<ReturnType<typeof useQueryActiveProductionOrder>["data"]>;

export function useQueryProductionOrderForm({
  editProductionOrderId,
  skip = false,
}: {
  editProductionOrderId?: number;
  skip?: boolean;
}) {
  return useLiveQuery((q) => {
    if (editProductionOrderId === undefined || skip) {
      return undefined;
    }
    return q
      .from({ productionOrder: productionOrderCollection })
      .where(({ productionOrder }) => eq(productionOrder.id, editProductionOrderId))
      .select(({ productionOrder }) => ({
        ...productionOrder,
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
                  .findOne(),
              ),
            }))
            .findOne(),
        ),
        partProductions: materialize(
          q
            .from({ partProduction: partProductionCollection })
            .where(({ partProduction }) => eq(partProduction.productionOrderId, productionOrder.id))
            .select(({ partProduction }) => ({
              ...partProduction,
              productionOrder: materialize(
                q
                  .from({ partProductionProductionOrder: productionOrderCollection })
                  .where(({ partProductionProductionOrder }) =>
                    eq(partProductionProductionOrder.id, partProduction.productionOrderId),
                  )
                  .select(({ partProductionProductionOrder }) => ({
                    ...partProductionProductionOrder,
                    part: materialize(
                      q
                        .from({ part: partCollection })
                        .where(({ part }) => eq(part.id, partProductionProductionOrder.partId))
                        .findOne(),
                    ),
                  }))
                  .findOne(),
              ),
            })),
        ),
        part: materialize(
          q
            .from({ part: partCollection })
            .where(({ part }) => eq(part.id, productionOrder.partId))
            .select(({ part }) => ({
              ...part,
              blueprints: materialize(
                q.from({ blueprint: blueprintCollection }).where(({ blueprint }) => eq(blueprint.partId, part.id)),
              ),
            }))
            .findOne(),
        ),
      }))
      .findOne();
  });
}

type TProductionOrderStatusRefs = {
  productionOrder: Ref<TProductionOrder>;
  sellOrderLine: Ref<TSellOrderLine> | undefined;
  sellOrder: Ref<TSellOrder> | undefined;
  assignedMachineCount: Ref<{ assignedMachineCount: number | undefined }> | undefined;
  part: Ref<{ coatingId: number | null }> | undefined;
  sentQuantity: Ref<{ sentQuantity: number | undefined }> | undefined;
  receivedQuantity: Ref<{ receivedQuantity: number | undefined }> | undefined;
};

// What decides whether an Orden de producción is produced, without the tables of its Pedido, Artículo or Tratamiento
type TProductionOrderCandidateRefs = Pick<TProductionOrderStatusRefs, "assignedMachineCount" | "productionOrder">;

const hasDeletedSellOrderLine = ({ sellOrderLine }: TProductionOrderStatusRefs) =>
  and(not(isUndefined(sellOrderLine)), not(isNull(sellOrderLine?.deletedAt)));

const hasDeletedSellOrder = ({ sellOrder }: TProductionOrderStatusRefs) =>
  and(not(isUndefined(sellOrder)), not(isNull(sellOrder?.deletedAt)));

const isDeletedProductionOrder = ({ productionOrder }: TProductionOrderCandidateRefs) =>
  not(isNull(productionOrder.deletedAt));

const isSellOrderLineDeletedProductionOrder = (refs: TProductionOrderStatusRefs) =>
  and(not(isDeletedProductionOrder(refs)), hasDeletedSellOrderLine(refs));

const isSellOrderDeletedProductionOrder = (refs: TProductionOrderStatusRefs) =>
  and(not(isDeletedProductionOrder(refs)), not(hasDeletedSellOrderLine(refs)), hasDeletedSellOrder(refs));

const isAnyDeletedProductionOrder = (refs: TProductionOrderStatusRefs) =>
  or(isDeletedProductionOrder(refs), hasDeletedSellOrderLine(refs), hasDeletedSellOrder(refs));

const hasActiveMachine = ({ assignedMachineCount }: TProductionOrderCandidateRefs) =>
  and(not(isUndefined(assignedMachineCount)), gt(assignedMachineCount?.assignedMachineCount, 0));

const isProducedByQuantity = (productionOrder: Ref<TProductionOrder>) =>
  and(not(isNull(productionOrder.quantity)), gte(productionOrder.totalProducedQuantity, productionOrder.quantity));

const hasProducedEnough = (refs: TProductionOrderCandidateRefs) =>
  or(
    isProducedByQuantity(refs.productionOrder),
    and(
      isNull(refs.productionOrder.quantity),
      gt(refs.productionOrder.totalProducedQuantity, 0),
      not(hasActiveMachine(refs)),
    ),
  );

const isProducedProductionOrder = (refs: TProductionOrderStatusRefs) =>
  and(not(isAnyDeletedProductionOrder(refs)), hasProducedEnough(refs));

const needsTreatment = ({ part }: TProductionOrderStatusRefs) => not(isNull(part?.coatingId));

const hasPartsInTreatment = ({ sentQuantity, receivedQuantity }: TProductionOrderStatusRefs) =>
  gt(coalesce(sentQuantity?.sentQuantity, 0), coalesce(receivedQuantity?.receivedQuantity, 0));

const hasPartsPendingTreatment = ({ productionOrder, sentQuantity }: TProductionOrderStatusRefs) =>
  gt(productionOrder.totalProducedQuantity, coalesce(sentQuantity?.sentQuantity, 0));

const isInTreatmentProductionOrder = (refs: TProductionOrderStatusRefs) =>
  and(isProducedProductionOrder(refs), needsTreatment(refs), hasPartsInTreatment(refs));

const isPendingTreatmentProductionOrder = (refs: TProductionOrderStatusRefs) =>
  and(
    isProducedProductionOrder(refs),
    needsTreatment(refs),
    not(hasPartsInTreatment(refs)),
    hasPartsPendingTreatment(refs),
  );

const isCompletedProductionOrder = (refs: TProductionOrderStatusRefs) =>
  and(
    isProducedProductionOrder(refs),
    not(isInTreatmentProductionOrder(refs)),
    not(isPendingTreatmentProductionOrder(refs)),
  );

const isInProductionProductionOrder = (refs: TProductionOrderStatusRefs) =>
  and(not(isAnyDeletedProductionOrder(refs)), not(isProducedProductionOrder(refs)), hasActiveMachine(refs));

const isPendingProductionOrder = (refs: TProductionOrderStatusRefs) =>
  and(
    not(isAnyDeletedProductionOrder(refs)),
    not(isProducedProductionOrder(refs)),
    not(isInProductionProductionOrder(refs)),
  );

const productionOrderStatusPredicates: Record<
  ProductionOrderStatus,
  (refs: TProductionOrderStatusRefs) => IR.BasicExpression<boolean>
> = {
  [ProductionOrderStatus.Completed]: isCompletedProductionOrder,
  [ProductionOrderStatus.Deleted]: isDeletedProductionOrder,
  [ProductionOrderStatus.InProduction]: isInProductionProductionOrder,
  [ProductionOrderStatus.InTreatment]: isInTreatmentProductionOrder,
  [ProductionOrderStatus.Pending]: isPendingProductionOrder,
  [ProductionOrderStatus.PendingTreatment]: isPendingTreatmentProductionOrder,
  [ProductionOrderStatus.SellOrderDeleted]: isSellOrderDeletedProductionOrder,
  [ProductionOrderStatus.SellOrderLineDeleted]: isSellOrderLineDeletedProductionOrder,
};

// The only statuses that read the Artículo and its Tratamientos
const TREATMENT_STATUSES = new Set([
  ProductionOrderStatus.Completed,
  ProductionOrderStatus.InTreatment,
  ProductionOrderStatus.PendingTreatment,
]);

const isUnproducedCandidate = (productionOrder: Ref<TProductionOrder>) =>
  and(isNull(productionOrder.deletedAt), not(isProducedByQuantity(productionOrder)));

/**
 * The Órdenes de producción a status may keep, from their own columns alone. Joining the Pedidos, Artículos and
 * Tratamientos of every Orden de producción only to discard most of them took about a second, so these discard them
 * first: almost every one is completed, and the table opens with the pending ones. Postgres can answer them, so a first
 * load only reads those. The other statuses keep most of them, so they have none
 */
const productionOrderStatusCandidates: Partial<
  Record<ProductionOrderStatus, (productionOrder: Ref<TProductionOrder>) => IR.BasicExpression<boolean>>
> = {
  [ProductionOrderStatus.Deleted]: (productionOrder) => not(isNull(productionOrder.deletedAt)),
  [ProductionOrderStatus.InProduction]: isUnproducedCandidate,
  [ProductionOrderStatus.Pending]: isUnproducedCandidate,
};

// The alias must not collide with the `machine` alias used by the `assignedMachines` subquery of the table,
// otherwise its filter leaks into it and hides the assigned machines of the rows
function assignedMachineCounts(q: InitialQueryBuilder) {
  return q
    .from({ statusMachine: machineCollection })
    .where(({ statusMachine }) => not(isNull(statusMachine.activeProductionOrderId)))
    .groupBy(({ statusMachine }) => statusMachine.activeProductionOrderId)
    .select(({ statusMachine }) => ({
      activeProductionOrderId: statusMachine.activeProductionOrderId,
      assignedMachineCount: count(statusMachine.id),
    }));
}

// With the filters on its own columns, which reach its collection before any join, and the Referencia one, so the
// status candidates only compute the statuses of the rows it keeps: about 4 times faster for a specific Referencia
function ownProductionOrders(q: InitialQueryBuilder, filters?: TProductionOrderFilters) {
  let query = q.from({ productionOrder: productionOrderCollection });
  if (getFilterValue(filters, "partId") != null) {
    query = query.where(({ productionOrder }) => eq(productionOrder.partId, getFilterValue(filters, "partId")));
  }
  if (getFilterValue(filters, "quantity") != null) {
    query = query.where(({ productionOrder }) => eq(productionOrder.quantity, getFilterValue(filters, "quantity")));
  }
  const partReference = getFilterValue(filters, "partReference");
  if (partReference != null) {
    query = query.innerJoin(
      { referencedOrder: referencedProductionOrderIds(q, partReference) },
      ({ productionOrder, referencedOrder }) => eq(productionOrder.id, referencedOrder.id),
    );
  }
  return query;
}

function statusCandidates(
  q: InitialQueryBuilder,
  statuses: Array<ProductionOrderStatus>,
  filters?: TProductionOrderFilters,
) {
  const predicates = statuses.flatMap((status) => productionOrderStatusCandidates[status] ?? []);
  if (predicates.length < statuses.length) return undefined;
  return ownProductionOrders(q, filters)
    .where(({ productionOrder }) =>
      [...new Set(predicates)]
        .map((predicate) => predicate(productionOrder))
        .reduce((combined, predicate) => or(combined, predicate)),
    )
    .select(({ productionOrder }) => ({ id: productionOrder.id }));
}

function sentQuantities(q: InitialQueryBuilder) {
  return q
    .from({ sentShipment: treatmentShipmentCollection })
    .groupBy(({ sentShipment }) => sentShipment.productionOrderId)
    .select(({ sentShipment }) => ({
      productionOrderId: sentShipment.productionOrderId,
      sentQuantity: sum(sentShipment.quantity),
    }));
}

function receivedQuantities(q: InitialQueryBuilder) {
  return q
    .from({ receivedReception: treatmentReceptionCollection })
    .innerJoin({ receivedShipment: treatmentShipmentCollection }, ({ receivedReception, receivedShipment }) =>
      eq(receivedShipment.id, receivedReception.treatmentShipmentId),
    )
    .groupBy(({ receivedShipment }) => receivedShipment.productionOrderId)
    .select(({ receivedShipment, receivedReception }) => ({
      productionOrderId: receivedShipment.productionOrderId,
      receivedQuantity: sum(receivedReception.quantity),
    }));
}

// An Orden de producción of a Pedido shows the Referencia of its Línea, the other ones every Referencia of their Artículo.
// Starting from the Órdenes de producción made a search of one letter up to twice as fast as starting from the Referencias
function referencedProductionOrderIds(q: InitialQueryBuilder, reference: string) {
  return q
    .from({ referenceOrder: productionOrderCollection })
    .innerJoin(
      {
        referenceCandidate: q
          .from({ matchedReference: partReferenceCollection })
          .where(({ matchedReference }) =>
            ilike(matchedReference.reference, getAccentInsensitiveLikePattern(reference)),
          )
          .fn.where(({ matchedReference }) => includesIgnoringAccents(matchedReference.reference, reference))
          .select(({ matchedReference }) => ({ id: matchedReference.id, partId: matchedReference.partId })),
      },
      ({ referenceCandidate, referenceOrder }) => eq(referenceOrder.partId, referenceCandidate.partId),
    )
    .leftJoin({ referenceLine: sellOrderLineCollection }, ({ referenceOrder, referenceLine }) =>
      eq(referenceOrder.sellOrderLineId, referenceLine.id),
    )
    .where(({ referenceCandidate, referenceLine }) =>
      or(isUndefined(referenceLine), eq(referenceLine.partReferenceId, referenceCandidate.id)),
    )
    .select(({ referenceOrder }) => ({ id: referenceOrder.id }))
    .distinct();
}

// Every filter but the statuses, which need the produced quantities of buildFilteredProductionOrders
export function filterProductionOrders(q: InitialQueryBuilder, filters?: TProductionOrderFilters) {
  const statuses = getFilterValue(filters, "statuses");
  const candidates = statuses != null && statuses.length > 0 ? statusCandidates(q, statuses, filters) : undefined;
  // The candidates already have the filters of ownProductionOrders, and running the Referencia one twice made a
  // broad search slower
  let query =
    candidates === undefined
      ? ownProductionOrders(q, filters)
      : q
          .from({ productionOrder: productionOrderCollection })
          .innerJoin({ statusCandidate: candidates }, ({ productionOrder, statusCandidate }) =>
            eq(productionOrder.id, statusCandidate.id),
          );

  if (
    getFilterValue(filters, "sellOrderId") != null ||
    getFilterValue(filters, "sellOrderReference") != null ||
    getFilterValue(filters, "clientName") != null ||
    getFilterValue(filters, "deliveryNoteId") != null
  ) {
    let joinedQuery = query.innerJoin(
      { sellOrderLine: sellOrderLineCollection },
      ({ productionOrder, sellOrderLine }) => eq(productionOrder.sellOrderLineId, sellOrderLine.id),
    );

    if (getFilterValue(filters, "sellOrderId") != null) {
      joinedQuery = joinedQuery.where(({ sellOrderLine }) =>
        eq(sellOrderLine.sellOrderId, getFilterValue(filters, "sellOrderId")),
      );
    }
    const sellOrderReference = getFilterValue(filters, "sellOrderReference");
    const clientName = getFilterValue(filters, "clientName");
    if (sellOrderReference != null || clientName != null) {
      let sellOrderQuery = joinedQuery.innerJoin({ sellOrder: sellOrderCollection }, ({ sellOrderLine, sellOrder }) =>
        eq(sellOrderLine.sellOrderId, sellOrder.id),
      );
      if (sellOrderReference != null) {
        sellOrderQuery = sellOrderQuery
          // Without a reference the id stands in for it, which only the functional filter matches
          .where(({ sellOrder }) =>
            or(
              isNull(sellOrder.clientReference),
              ilike(sellOrder.clientReference, getAccentInsensitiveLikePattern(sellOrderReference)),
            ),
          )
          .fn.where(({ sellOrder }) =>
            includesIgnoringAccents(sellOrder.clientReference ?? String(sellOrder.id), sellOrderReference),
          );
      }
      if (clientName != null) {
        sellOrderQuery = sellOrderQuery
          .innerJoin({ client: clientCollection }, ({ sellOrder, client }) => eq(sellOrder.clientId, client.id))
          .where(({ client }) => ilike(client.name, getAccentInsensitiveLikePattern(clientName)))
          .fn.where(({ client }) => includesIgnoringAccents(client.name, clientName));
      }
      joinedQuery = sellOrderQuery;
    }
    if (getFilterValue(filters, "deliveryNoteId") != null) {
      joinedQuery = joinedQuery
        .innerJoin({ deliveryNoteLine: deliveryNoteLineCollection }, ({ sellOrderLine, deliveryNoteLine }) =>
          eq(sellOrderLine.id, deliveryNoteLine.sellOrderLineId),
        )
        .where(({ deliveryNoteLine }) =>
          eq(deliveryNoteLine.deliveryNoteId, getFilterValue(filters, "deliveryNoteId")),
        );
    }
    query = joinedQuery;
  }

  const partDescription = getFilterValue(filters, "partDescription");
  const partShapeId = getFilterValue(filters, "partShapeId");
  const partWidth = getFilterValue(filters, "partWidth");
  if (partDescription != null || partShapeId != null || partWidth != null) {
    let partQuery = query.innerJoin({ filterPart: partCollection }, ({ productionOrder, filterPart }) =>
      eq(productionOrder.partId, filterPart.id),
    );
    if (partDescription != null) {
      partQuery = partQuery
        .where(({ filterPart }) => ilike(filterPart.description, getAccentInsensitiveLikePattern(partDescription)))
        .fn.where(({ filterPart }) => includesIgnoringAccents(filterPart.description, partDescription));
    }
    if (partShapeId != null) {
      partQuery = partQuery.where(({ filterPart }) => eq(filterPart.shapeId, partShapeId));
    }
    // The width is free text, so "10" and "10.0" are compared as numbers, which only a functional filter can do
    const getNumericWidth = (width: string | null) => (width === null ? Number.NaN : Number(width));
    if (partWidth != null) {
      partQuery = partQuery.fn.where(({ filterPart }) => getNumericWidth(filterPart.width) === Number(partWidth));
    }
    query = partQuery;
  }

  // An Artículo has no Materia prima of its own, only the ones of its Materiales. Prefixed aliases, so the filter
  // does not leak into the subqueries of the projection
  const materialRawMaterialId = getFilterValue(filters, "materialRawMaterialId");
  if (materialRawMaterialId != null) {
    query = query
      .innerJoin({ filterPartMaterial: partMaterialCollection }, ({ productionOrder, filterPartMaterial }) =>
        eq(filterPartMaterial.partId, productionOrder.partId),
      )
      .innerJoin({ filterMaterial: materialCollection }, ({ filterPartMaterial, filterMaterial }) =>
        eq(filterMaterial.id, filterPartMaterial.materialId),
      )
      .where(({ filterMaterial }) => eq(filterMaterial.rawMaterialId, materialRawMaterialId));
  }

  if (getFilterValue(filters, "assignedMachineId") != null) {
    query = query
      .innerJoin(
        { assignedMachineQueue: machineProductionOrderQueueCollection },
        ({ productionOrder, assignedMachineQueue }) => eq(assignedMachineQueue.productionOrderId, productionOrder.id),
      )
      .where(({ assignedMachineQueue }) =>
        eq(assignedMachineQueue.machineId, getFilterValue(filters, "assignedMachineId")),
      );
  }

  return query;
}

function buildFilteredProductionOrders(q: InitialQueryBuilder, filters?: TProductionOrderFilters) {
  const statuses = getFilterValue(filters, "statuses");
  let joinedQuery = filterProductionOrders(q, filters);

  if (statuses != null && statuses.length > 0) {
    const matchesStatuses = (refs: TProductionOrderStatusRefs) =>
      statuses
        .map((status) => productionOrderStatusPredicates[status](refs))
        .reduce((combined, predicate) => or(combined, predicate));
    const statusQuery = joinedQuery
      .leftJoin({ statusSellOrderLine: sellOrderLineCollection }, ({ productionOrder, statusSellOrderLine }) =>
        eq(productionOrder.sellOrderLineId, statusSellOrderLine.id),
      )
      .leftJoin({ statusSellOrder: sellOrderCollection }, ({ statusSellOrderLine, statusSellOrder }) =>
        eq(statusSellOrderLine.sellOrderId, statusSellOrder.id),
      )
      .leftJoin({ assignedMachineCount: assignedMachineCounts(q) }, ({ productionOrder, assignedMachineCount }) =>
        eq(productionOrder.id, assignedMachineCount.activeProductionOrderId),
      );
    // An inner join of two empty collections, as in a server render, loads the Artículos whole and then the Órdenes de
    // producción of every one of them, so the statuses the table opens with go without the Artículo
    joinedQuery = statuses.some((status) => TREATMENT_STATUSES.has(status))
      ? statusQuery
          .innerJoin({ statusPart: partCollection }, ({ productionOrder, statusPart }) =>
            eq(productionOrder.partId, statusPart.id),
          )
          .leftJoin({ statusSentQuantity: sentQuantities(q) }, ({ productionOrder, statusSentQuantity }) =>
            eq(productionOrder.id, statusSentQuantity.productionOrderId),
          )
          .leftJoin({ statusReceivedQuantity: receivedQuantities(q) }, ({ productionOrder, statusReceivedQuantity }) =>
            eq(productionOrder.id, statusReceivedQuantity.productionOrderId),
          )
          .where(
            ({
              productionOrder,
              statusSellOrderLine,
              statusSellOrder,
              assignedMachineCount,
              statusPart,
              statusSentQuantity,
              statusReceivedQuantity,
            }) =>
              matchesStatuses({
                assignedMachineCount,
                part: statusPart,
                productionOrder,
                receivedQuantity: statusReceivedQuantity,
                sellOrder: statusSellOrder,
                sellOrderLine: statusSellOrderLine,
                sentQuantity: statusSentQuantity,
              }),
          )
      : statusQuery.where(({ productionOrder, statusSellOrderLine, statusSellOrder, assignedMachineCount }) =>
          matchesStatuses({
            assignedMachineCount,
            part: undefined,
            productionOrder,
            receivedQuantity: undefined,
            sellOrder: statusSellOrder,
            sellOrderLine: statusSellOrderLine,
            sentQuantity: undefined,
          }),
        );
  }

  return joinedQuery;
}

/**
 * The filtered Órdenes de producción as a collection of the DbClient, which the count and the rows of the table both
 * read, so its joins run once and not once per query: 30 to 50% faster. The filters name it, so both get the same one
 */
function filteredProductionOrders(filters?: TProductionOrderFilters) {
  const id = `productionOrderTableFilter:${JSON.stringify(filters ?? [])}`;
  // The Línea join of the Albarán filter and the Material join of the Artículo can fan a Production Order out into
  // several rows, like an Artículo with two Materiales of the filtered Materia prima
  const fansOut =
    getFilterValue(filters, "deliveryNoteId") != null || getFilterValue(filters, "materialRawMaterialId") != null;
  const query = (q: InitialQueryBuilder) => {
    const filtered = buildFilteredProductionOrders(q, filters).select(({ productionOrder }) => ({
      id: productionOrder.id,
    }));
    return fansOut ? filtered.distinct() : filtered;
  };
  return collectionOptions(id, (dbClient: DbClient) =>
    liveQueryCollectionOptions({
      id,
      // As the live queries of useLiveQuery, which only keep it while they read it
      gcTime: 1,
      getKey: ({ id: productionOrderId }) => productionOrderId,
      // Its sources are collection definitions, which only the DbClient turns into collections
      query: prepareLiveQueryValue(query, dbClient) as ReturnType<typeof query>,
    }),
  );
}

// The tables the table's joins read whatever its filters
const PRODUCTION_ORDER_TABLE_COLLECTIONS = [
  blueprintCollection,
  clientCollection,
  machineCollection,
  machineProductionOrderQueueCollection,
  partCollection,
  partProductionCollection,
  partReferenceCollection,
  productionOrderCollection,
  sellOrderCollection,
  sellOrderLineCollection,
  shapeCollection,
  treatmentReceptionCollection,
  treatmentShipmentCollection,
];

// Shared with the loader that preloads the table, whose rows only match queries built the same way
export function getProductionOrderTableQueryProps(
  state: TTableProductionOrderState | undefined,
  defaultState: TTableProductionOrderState,
) {
  const filters = state?.filters ?? defaultState.filters;
  // A status filter keeps the list short enough to show it whole
  const statuses = getFilterValue(filters, "statuses");
  // Completed ones pile up over time, so a list that can include them is paginated
  const isPaginated = (statuses?.length ?? 0) === 0 || statuses?.includes(ProductionOrderStatus.Completed) === true;
  return {
    filters,
    pagination: isPaginated ? (state?.pagination ?? undefined) : null,
    sorts: state?.sorts ?? defaultState.sorts,
  };
}

export function productionOrderTableQueries({
  filters,
  pagination = DEFAULT_PAGINATION,
  sorts = DEFAULT_PRODUCTION_ORDER_SORTING,
}: TTableProductionOrderState = {}) {
  const limit = pagination?.pageSize ?? 10;
  const offset = (pagination?.pageIndex ?? 0) * limit;
  return {
    // The functional width filters make the query unhashable, so its identity can only come from a queryKey
    count: {
      queryKey: ["productionOrderTableCount", filters],
      query: (q: InitialQueryBuilder) =>
        q.from({ order: filteredProductionOrders(filters) }).select(({ order }) => ({ count: count(order.id) })),
    },
    productionOrders: {
      queryKey: ["productionOrderTable", filters, sorts, pagination],
      query: (q: InitialQueryBuilder) => {
        let query = q
          .from({ productionOrder: productionOrderCollection })
          .innerJoin({ filteredOrder: filteredProductionOrders(filters) }, ({ productionOrder, filteredOrder }) =>
            eq(productionOrder.id, filteredOrder.id),
          )
          // Inner, though a server render then loads the Artículos whole: a left join made the broad filters of the
          // browser up to 40% slower, and it only saved a first load about 30 ms
          .innerJoin({ sortPart: partCollection }, ({ productionOrder, sortPart }) =>
            eq(productionOrder.partId, sortPart.id),
          )
          .leftJoin({ sortSellOrderLine: sellOrderLineCollection }, ({ productionOrder, sortSellOrderLine }) =>
            eq(productionOrder.sellOrderLineId, sortSellOrderLine.id),
          );

        for (const sort of sorts) {
          if (sort.id === "dimension") {
            query = query
              .orderBy(({ sortPart }) => multiply(sortPart.width, 1), sort.desc ? "desc" : "asc")
              .orderBy(({ sortPart }) => sortPart.shapeId, "desc");
            continue;
          }
          if (sort.id === "requestedDeliveryDate") {
            query = query.orderBy(({ sortSellOrderLine }) => sortSellOrderLine.requestedDeliveryDate, {
              direction: sort.desc ? "desc" : "asc",
              nulls: "last",
            });
            continue;
          }
          query = query.orderBy(
            ({ productionOrder }) => productionOrder[sort.id as keyof typeof productionOrder],
            sort.desc ? "desc" : "asc",
          );
        }

        if (pagination !== null) {
          query = query.limit(limit).offset(offset);
        }

        return query.select(({ productionOrder }) => ({
          ...productionOrder,
          ...treatmentQuantityFields(q, productionOrder),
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
          assignedMachines: materialize(
            q
              .from({ machineProductionOrderQueue: machineProductionOrderQueueCollection })
              .where(({ machineProductionOrderQueue }) =>
                eq(machineProductionOrderQueue.productionOrderId, productionOrder.id),
              )
              .innerJoin({ machine: machineCollection }, ({ machineProductionOrderQueue, machine }) =>
                eq(machine.id, machineProductionOrderQueue.machineId),
              )
              .select(({ machine }) => ({ ...machine })),
          ),
          producedMachines: materialize(
            q
              .from({ partProduction: partProductionCollection })
              .where(({ partProduction }) => eq(partProduction.productionOrderId, productionOrder.id))
              .innerJoin({ machine: machineCollection }, ({ partProduction, machine }) =>
                eq(machine.id, partProduction.machineId),
              )
              .select(({ machine }) => ({ ...machine })),
          ),
          part: materialize(
            q
              .from({ part: partCollection })
              .where(({ part }) => eq(part.id, productionOrder.partId))
              .select(({ part }) => ({
                ...part,
                shape: materialize(
                  q
                    .from({ shape: shapeCollection })
                    .where(({ shape }) => eq(shape.id, part.shapeId))
                    .findOne(),
                ),
                blueprints: materialize(
                  q.from({ blueprint: blueprintCollection }).where(({ blueprint }) => eq(blueprint.partId, part.id)),
                ),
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
              }))
              .findOne(),
          ),
          partProductions: materialize(
            q
              .from({ partProduction: partProductionCollection })
              .where(({ partProduction }) => eq(partProduction.productionOrderId, productionOrder.id))
              .select(({ partProduction }) => ({
                ...partProduction,
                machine: materialize(
                  q
                    .from({ machine: machineCollection })
                    .where(({ machine }) => eq(machine.id, partProduction.machineId))
                    .findOne(),
                ),
                productionOrder: materialize(
                  q
                    .from({ partProductionProductionOrder: productionOrderCollection })
                    .where(({ partProductionProductionOrder }) =>
                      eq(partProductionProductionOrder.id, partProduction.productionOrderId),
                    )
                    .select(({ partProductionProductionOrder }) => ({
                      id: partProductionProductionOrder.id,
                      part: materialize(
                        q
                          .from({ part: partCollection })
                          .where(({ part }) => eq(part.id, partProductionProductionOrder.partId))
                          .select(({ part }) => ({
                            id: part.id,
                            description: part.description,
                          })),
                      ),
                    }))
                    .findOne(),
                ),
              })),
          ),
        }));
      },
    },
  };
}

export type TProductionOrderTablePreloaded = TLiveQueriesRows<ReturnType<typeof productionOrderTableQueries>>;

export function useQueryProductionOrderTable({
  preloaded,
  ...state
}: TTableProductionOrderState & { preloaded?: TProductionOrderTablePreloaded } = {}) {
  const isPowerSynced = usePowerSynced(PRODUCTION_ORDER_TABLE_COLLECTIONS);
  // Without these, the joins read every Production Order
  const isNarrowed =
    getFilterValue(state.filters, "partId") != null || getFilterValue(state.filters, "quantity") != null;
  const canQuery = isPowerSynced || isNarrowed;
  const queries = productionOrderTableQueries(state);
  const { data: countData, isReady: isCountReady } = useLiveQuery(
    optionalLiveQuery(canQuery ? queries.count : undefined),
  );
  const { data, ...rest } = useLiveQuery(optionalLiveQuery(canQuery ? queries.productionOrders : undefined));
  // The server's rows stay on screen until PowerSync brings the tables the query waits for and it has run over them
  const shownPreloaded = canQuery && rest.isReady && isCountReady ? undefined : preloaded;

  // Marked on each row, not passed to the columns: new columns when the browser's rows replace the server's would
  // remount every cell and close a dialog opened from one
  const rows = useMemo(
    () =>
      shownPreloaded !== undefined
        ? shownPreloaded.productionOrders.map((row) => ({ ...row, isPreloaded: true }))
        : (data ?? []).map((row) => ({ ...row, isPreloaded: false })),
    [shownPreloaded, data],
  );
  return {
    ...rest,
    data: rows,
    isLoading: shownPreloaded === undefined && (rest.isLoading || !canQuery),
    rowCount:
      shownPreloaded !== undefined
        ? (shownPreloaded.count[0]?.count ?? 0)
        : canQuery && isCountReady
          ? (countData?.[0]?.count ?? 0)
          : null,
  };
}

export type TProductionOrderTableRow = NonNullable<ReturnType<typeof useQueryProductionOrderTable>["data"][number]>;

// The ones the Máquina can produce and does not have in its queue, the ones no other Máquina has first
export function useQueryMachineAvailableProductionOrders(machine?: BaseMachine) {
  const isPowerSynced = usePowerSynced(PRODUCTION_ORDER_TABLE_COLLECTIONS);
  const { data, ...rest } = useLiveQuery({
    // The functional compatibility filter makes the query unhashable, so its identity can only come from a queryKey
    queryKey: [
      "machineAvailableProductionOrders",
      machine?.id,
      machine?.minDiameter,
      machine?.maxDiameter,
      isPowerSynced,
    ],
    query: (q) => {
      if (machine === undefined || !isPowerSynced) return undefined;
      return buildFilteredProductionOrders(q, [{ id: "statuses", value: ASSIGNABLE_PRODUCTION_ORDER_STATUSES }])
        .innerJoin({ availablePart: partCollection }, ({ productionOrder, availablePart }) =>
          eq(productionOrder.partId, availablePart.id),
        )
        .leftJoin(
          {
            ownQueueEntry: q
              .from({ ownQueue: machineProductionOrderQueueCollection })
              .where(({ ownQueue }) => eq(ownQueue.machineId, machine.id)),
          },
          ({ productionOrder, ownQueueEntry }) => eq(productionOrder.id, ownQueueEntry.productionOrderId),
        )
        .leftJoin({ availableSellOrderLine: sellOrderLineCollection }, ({ productionOrder, availableSellOrderLine }) =>
          eq(productionOrder.sellOrderLineId, availableSellOrderLine.id),
        )
        .where(({ ownQueueEntry }) => isUndefined(ownQueueEntry))
        .fn.where(({ availablePart }) => isMachineCompatible(machine, getNumericPartWidth(availablePart.width)))
        .orderBy(({ availableSellOrderLine }) => availableSellOrderLine.requestedDeliveryDate, {
          direction: "asc",
          nulls: "last",
        })
        .select(({ productionOrder }) => ({
          id: productionOrder.id,
          ...productionOrderSummaryFields(q, productionOrder),
          otherMachines: materialize(
            q
              .from({ otherMachineQueue: machineProductionOrderQueueCollection })
              .where(({ otherMachineQueue }) => eq(otherMachineQueue.productionOrderId, productionOrder.id))
              .innerJoin({ otherMachine: machineCollection }, ({ otherMachineQueue, otherMachine }) =>
                eq(otherMachine.id, otherMachineQueue.machineId),
              )
              .select(({ otherMachine }) => ({ id: otherMachine.id, name: otherMachine.name })),
          ),
        }));
    },
  });

  const rows = useMemo(
    () => [...(data ?? [])].sort((a, b) => Number(a.otherMachines.length > 0) - Number(b.otherMachines.length > 0)),
    [data],
  );
  return { ...rest, data: rows, isLoading: rest.isLoading || !isPowerSynced };
}
export type TMachineAvailableProductionOrder = ReturnType<
  typeof useQueryMachineAvailableProductionOrders
>["data"][number];

export function getProductionOrderStatus(productionOrder: {
  id: number;
  deletedAt: Date | null;
  quantity: number | null;
  sellOrderLine: TProductionOrderStatusInput["sellOrderLine"];
  totalProducedQuantity: number;
  assignedMachines: Array<{ activeProductionOrderId: number | null }>;
  part: { coatingId: number | null } | undefined;
  sentQuantity: { sentQuantity: number | undefined } | undefined;
  receivedQuantity: { receivedQuantity: number | undefined } | undefined;
}): ProductionOrderStatus {
  return computeProductionOrderStatus({
    ...productionOrder,
    isActiveOnMachine: productionOrder.assignedMachines.some(
      (machine) => machine.activeProductionOrderId === productionOrder.id,
    ),
    needsTreatment: productionOrder.part?.coatingId != null,
    producedQuantity: productionOrder.totalProducedQuantity,
    receivedQuantity: productionOrder.receivedQuantity?.receivedQuantity ?? 0,
    sentQuantity: productionOrder.sentQuantity?.sentQuantity ?? 0,
  });
}
