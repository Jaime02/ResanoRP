import { eq, inArray } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { getMachinesWorkingOnProductionOrders } from "@/db/functions/machine";
import { dbTableSellOrderLine } from "@/db/schema";
import { computeProductionOrderStatus } from "@/lib/production-order";
import { computeSellOrderLineStatus } from "@/lib/sell-order-line";
import type { SellOrderLineStatus } from "@/schemas/sell-order-line";
import type { BaseSellOrder } from "@/types/sell-order";
import type { BaseSellOrderLine } from "@/types/sell-order-line";

export function getPendingSellOrderLinesByClientId(clientId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableSellOrderLine.findMany({
    where: {
      deletedAt: { isNull: true },
      pendingQuantity: { ne: 0 },
      sellOrder: { clientId, deletedAt: { isNull: true } },
    },
    with: {
      partReference: { with: { part: true } },
      sellOrder: true,
    },
  });
}

export async function getSellOrderLineById(
  sellOrderLineId: number,
  dbConnection: TDatabase = db,
): Promise<BaseSellOrderLine | undefined> {
  return dbConnection.query.dbTableSellOrderLine.findFirst({
    where: { id: sellOrderLineId },
  });
}

// Locked until the transaction ends, so changes made at the same time check its pending quantity one after the other
// instead of all passing the check against the same value
export async function getSellOrderLineForUpdate(
  sellOrderLineId: number,
  tx: TDatabase,
): Promise<BaseSellOrderLine | undefined> {
  return (
    await tx.select().from(dbTableSellOrderLine).where(eq(dbTableSellOrderLine.id, sellOrderLineId)).for("update")
  ).at(0);
}

// Transactions that lock several Líneas take them all here first, in id order, so they can not deadlock. The Líneas
// returned are read after the locks
export async function lockSellOrderLines(sellOrderLineIds: Array<number>, tx: TDatabase) {
  return tx
    .select()
    .from(dbTableSellOrderLine)
    .where(inArray(dbTableSellOrderLine.id, sellOrderLineIds))
    .orderBy(dbTableSellOrderLine.id)
    .for("update");
}

// One query per table instead of about seven per Orden de producción, which would fill the connection pool for a
// Cliente with many Líneas
export async function getSellOrderLineStatuses(
  sellOrderLines: Array<BaseSellOrderLine & { sellOrder: BaseSellOrder | null }>,
  dbConnection: TDatabase = db,
): Promise<Map<number, SellOrderLineStatus>> {
  const productionOrders = await dbConnection.query.dbTableProductionOrder.findMany({
    where: { sellOrderLineId: { in: sellOrderLines.map((sellOrderLine) => sellOrderLine.id) } },
    with: { part: true, treatmentShipments: { columns: { totalReceivedQuantity: true } } },
  });
  const activeProductionOrderIds = new Set(
    (
      await getMachinesWorkingOnProductionOrders(
        productionOrders.map((productionOrder) => productionOrder.id),
        dbConnection,
      )
    ).map((machine) => machine.activeProductionOrderId),
  );

  return new Map(
    sellOrderLines.map((sellOrderLine) => {
      const sellOrder = sellOrderLine.sellOrder!;
      const productionOrderStatuses = productionOrders
        .filter((productionOrder) => productionOrder.sellOrderLineId === sellOrderLine.id)
        .map((productionOrder) =>
          computeProductionOrderStatus({
            ...productionOrder,
            isActiveOnMachine: activeProductionOrderIds.has(productionOrder.id),
            needsTreatment: productionOrder.part.coatingId != null,
            producedQuantity: productionOrder.totalProducedQuantity,
            receivedQuantity: productionOrder.treatmentShipments.reduce(
              (total, { totalReceivedQuantity }) => total + totalReceivedQuantity,
              0,
            ),
            sentQuantity: productionOrder.totalSentQuantity,
            sellOrderLine: { ...sellOrderLine, sellOrder },
          }),
        );
      return [sellOrderLine.id, computeSellOrderLineStatus({ productionOrderStatuses, sellOrder, sellOrderLine })];
    }),
  );
}
