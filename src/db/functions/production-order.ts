import { eq, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import type { TDatabase } from "@/db";
import db from "@/db";
import { getMachinesWorkingOnProductionOrders } from "@/db/functions/machine";
import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import { dbTableTreatmentReception, dbTableTreatmentShipment } from "@/db/schema";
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

  return computeProductionOrderStatus({
    ...productionOrder,
    ...(await getProductionOrderTreatmentQuantities(productionOrder.id, dbConnection)),
    isActiveOnMachine: machinesWorkingOnOrder.length > 0,
    needsTreatment: part?.coatingId != null,
    producedQuantity: await getProductionOrderProducedQuantity(productionOrder.id, dbConnection),
    sellOrderLine: sellOrderLine && { ...sellOrderLine, sellOrder },
  });
}

const sumQuantity = (column: PgColumn) => sql<number>`coalesce(sum(${column}), 0)`.mapWith(Number);

export async function getProductionOrderTreatmentQuantities(productionOrderId: number, dbConnection: TDatabase = db) {
  const [sent] = await dbConnection
    .select({ quantity: sumQuantity(dbTableTreatmentShipment.quantity) })
    .from(dbTableTreatmentShipment)
    .where(eq(dbTableTreatmentShipment.productionOrderId, productionOrderId));
  const [received] = await dbConnection
    .select({ quantity: sumQuantity(dbTableTreatmentReception.quantity) })
    .from(dbTableTreatmentReception)
    .innerJoin(dbTableTreatmentShipment, eq(dbTableTreatmentShipment.id, dbTableTreatmentReception.treatmentShipmentId))
    .where(eq(dbTableTreatmentShipment.productionOrderId, productionOrderId));
  return { receivedQuantity: received.quantity, sentQuantity: sent.quantity };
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
