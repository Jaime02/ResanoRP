import { inArray } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { dbTableMachine, dbTableMachineProductionOrderQueue } from "@/db/schema";

export async function removeProductionOrdersFromMachines(
  productionOrderIds: Array<number>,
  tx: TDatabase,
): Promise<void> {
  if (productionOrderIds.length === 0) {
    return;
  }

  await tx
    .delete(dbTableMachineProductionOrderQueue)
    .where(inArray(dbTableMachineProductionOrderQueue.productionOrderId, productionOrderIds));

  await tx
    .update(dbTableMachine)
    .set({ activeProductionOrderId: null })
    .where(inArray(dbTableMachine.activeProductionOrderId, productionOrderIds));
}
