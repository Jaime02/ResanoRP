import { and, eq, inArray, notExists } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { dbGetProductionOrderStatus } from "@/db/functions/production-order";
import { dbTableMachine, dbTableMachineProductionOrderQueue } from "@/db/schema";
import { isProductionFinished } from "@/lib/production-order";
import type { BaseProductionOrder } from "@/types/production-order";

// Machines still running a finished Orden keep it queued so their production can still be reported
export async function removeFinishedProductionOrderFromQueues(
  productionOrder: BaseProductionOrder,
  tx: TDatabase,
): Promise<void> {
  if (!isProductionFinished(await dbGetProductionOrderStatus(productionOrder, tx))) {
    return;
  }

  await tx.delete(dbTableMachineProductionOrderQueue).where(
    and(
      eq(dbTableMachineProductionOrderQueue.productionOrderId, productionOrder.id),
      notExists(
        tx
          .select()
          .from(dbTableMachine)
          .where(
            and(
              eq(dbTableMachine.id, dbTableMachineProductionOrderQueue.machineId),
              eq(dbTableMachine.activeProductionOrderId, productionOrder.id),
            ),
          ),
      ),
    ),
  );
}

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
