import { eq, sql } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { getMachinesWorkingOnProductionOrders } from "@/db/functions/machine";
import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import { dbTableTreatmentShipment } from "@/db/schema";
import { computeProductionOrderStatus } from "@/lib/production-order";
import type { ProductionOrderStatus } from "@/schemas/production-order";
import type { BaseProductionOrder } from "@/types/production-order";

export async function dbGetProductionOrderStatus(
  productionOrder: BaseProductionOrder,
  dbConnection: TDatabase = db,
): Promise<ProductionOrderStatus> {
  const sellOrderLine =
    productionOrder.sellOrderLineId !== null
      ? await getSellOrderLineById(productionOrder.sellOrderLineId, dbConnection)
      : undefined;
  const sellOrder =
    sellOrderLine !== undefined ? await getSellOrderById(sellOrderLine.sellOrderId, dbConnection) : undefined;
  const part = await dbConnection.query.dbTablePart.findFirst({ where: { id: productionOrder.partId } });
  const machinesWorkingOnOrder = await getMachinesWorkingOnProductionOrders([productionOrder.id], dbConnection);
  // Read again, as a caller may pass the row from before its own writes moved the totals
  const { totalProducedQuantity, totalSentQuantity } =
    (await getProductionOrderById(productionOrder.id, dbConnection)) ?? productionOrder;
  const [received] = await dbConnection
    .select({
      quantity: sql<number>`coalesce(sum(${dbTableTreatmentShipment.totalReceivedQuantity}), 0)`.mapWith(Number),
    })
    .from(dbTableTreatmentShipment)
    .where(eq(dbTableTreatmentShipment.productionOrderId, productionOrder.id));

  return computeProductionOrderStatus({
    ...productionOrder,
    isActiveOnMachine: machinesWorkingOnOrder.length > 0,
    needsTreatment: part?.coatingId != null,
    producedQuantity: totalProducedQuantity,
    receivedQuantity: received.quantity,
    sellOrderLine: sellOrderLine && { ...sellOrderLine, sellOrder },
    sentQuantity: totalSentQuantity,
  });
}

export function getProductionOrderById(productionOrderId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableProductionOrder.findFirst({
    where: { id: productionOrderId },
  });
}

export async function getProductionOrderProducedQuantity(
  productionOrderId: number,
  dbConnection: TDatabase = db,
): Promise<number> {
  const partProductions = await dbConnection.query.dbTablePartProduction.findMany({
    where: { productionOrderId },
  });
  return partProductions.reduce((sum, mpp) => sum + mpp.quantity, 0);
}
