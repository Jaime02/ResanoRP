import { and, getColumns, inArray, isNull } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { dbTableMachine } from "@/db/schema";
import type { BaseMachine } from "@/types/machine";

export async function getMachinesWorkingOnProductionOrders(
  productionOrderIds: Array<number>,
  dbConnection: TDatabase = db,
): Promise<Array<BaseMachine>> {
  return dbConnection
    .select(getColumns(dbTableMachine))
    .from(dbTableMachine)
    .where(and(inArray(dbTableMachine.activeProductionOrderId, productionOrderIds), isNull(dbTableMachine.deletedAt)));
}

export function getMachineById(machineId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableMachine.findFirst({
    where: { id: machineId },
  });
}
