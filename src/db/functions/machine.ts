import { and, eq, getColumns, inArray, isNull } from "drizzle-orm";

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

// Locked until the transaction ends, so starting, stopping and removing an Orden of the Máquina at the same time see
// each other's change instead of the Orden it had before
export async function getMachineForUpdate(machineId: number, tx: TDatabase): Promise<BaseMachine | undefined> {
  return (await tx.select().from(dbTableMachine).where(eq(dbTableMachine.id, machineId)).for("update")).at(0);
}
