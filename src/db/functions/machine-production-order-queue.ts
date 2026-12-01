import { inArray } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { dbTableMachine, dbTableMachineProductionOrderQueue } from "@/db/schema";

export async function removeProductionOrdersFromMachines(
  productionOrderIds: Array<number>,
  dbConnection: TDatabase = db,
): Promise<void> {
  if (productionOrderIds.length === 0) {
    return;
  }

  await dbConnection
    .delete(dbTableMachineProductionOrderQueue)
    .where(inArray(dbTableMachineProductionOrderQueue.productionOrderId, productionOrderIds));

  await dbConnection
    .update(dbTableMachine)
    .set({ activeProductionOrderId: null })
    .where(inArray(dbTableMachine.activeProductionOrderId, productionOrderIds));
}
