import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";

import { AdvisoryLock, takeAdvisoryLock } from "@/db/functions/advisory-lock";
import { getMachineById } from "@/db/functions/machine";
import { dbGetProductionOrderStatus, getProductionOrderById } from "@/db/functions/production-order";
import { MACHINE_PRODUCTION_ORDER_QUEUE_CONSTRAINT, dbTableMachineProductionOrderQueue } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { translatedEnums } from "@/lib/translations";
import { MACHINE_DELETED_MESSAGE } from "@/messages/machine";
import {
  ACTIVE_PRODUCTION_ORDER_NOT_REMOVED_FROM_QUEUE_MESSAGE,
  PRODUCTION_ORDER_NOT_ASSIGNABLE_MESSAGE,
  PRODUCTION_ORDER_NOT_FOUND_MESSAGE,
} from "@/messages/production-order";
import {
  addProductionOrderToMachineQueueSchema,
  moveProductionOrderToMachineQueueStartSchema,
  removeProductionOrderFromMachineQueueSchema,
} from "@/schemas/machine-production-order-queue";
import { ASSIGNABLE_PRODUCTION_ORDER_STATUSES } from "@/schemas/production-order";
import { router, procedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: MACHINE_PRODUCTION_ORDER_QUEUE_CONSTRAINT,
    errorMessage: "La Máquina ya tiene esa Orden de producción en la cola",
  },
];

export default router({
  create: procedure
    .meta({ writes: [dbTableMachineProductionOrderQueue] })
    .input(addProductionOrderToMachineQueueSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await takeAdvisoryLock(tx, AdvisoryLock.MachineQueue);
          const machine = await getMachineById(input.machineId, tx);
          if (!machine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "La Máquina no existe",
            });
          }

          if (machine.deletedAt !== null) {
            throw new TRPCError({ code: "BAD_REQUEST", message: MACHINE_DELETED_MESSAGE });
          }

          const productionOrder = await getProductionOrderById(input.productionOrderId, tx);
          if (!productionOrder) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(input.productionOrderId),
            });
          }
          const productionOrderStatus = await dbGetProductionOrderStatus(productionOrder, tx);
          if (!ASSIGNABLE_PRODUCTION_ORDER_STATUSES.includes(productionOrderStatus)) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: PRODUCTION_ORDER_NOT_ASSIGNABLE_MESSAGE(
                input.productionOrderId,
                translatedEnums.ProductionOrderStatus[productionOrderStatus],
              ),
            });
          }

          // The queue shows the newest first, so a new entry goes last by being older than every other one
          const lastQueueEntry = await tx.query.dbTableMachineProductionOrderQueue.findFirst({
            orderBy: { timestamp: "asc" },
            where: { machineId: input.machineId },
          });
          const productionOrderQueueEntry = (
            await tx
              .insert(dbTableMachineProductionOrderQueue)
              .values({
                machineId: input.machineId,
                productionOrderId: input.productionOrderId,
                timestamp: lastQueueEntry === undefined ? new Date() : new Date(lastQueueEntry.timestamp.getTime() - 1),
              })
              .returning()
          ).at(0);
          if (productionOrderQueueEntry === undefined) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Error al añadir la Orden de producción a la cola de la Máquina",
            });
          }
          return { item: productionOrderQueueEntry };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  moveProductionOrderToMachineQueueStart: procedure
    .meta({ writes: [dbTableMachineProductionOrderQueue] })
    .input(moveProductionOrderToMachineQueueStartSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const machine = await getMachineById(input.machineId, tx);
          if (!machine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "La Máquina no existe",
            });
          }

          const updatedMachineProductionOrder = (
            await tx
              .update(dbTableMachineProductionOrderQueue)
              .set({
                timestamp: new Date(),
              })
              .where(
                and(
                  eq(dbTableMachineProductionOrderQueue.productionOrderId, input.productionOrderId),
                  eq(dbTableMachineProductionOrderQueue.machineId, input.machineId),
                ),
              )
              .returning()
          ).at(0);
          if (updatedMachineProductionOrder === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "La Orden de producción no existe en la cola de la Máquina",
            });
          }
          return { item: updatedMachineProductionOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  delete: procedure
    .meta({ writes: [dbTableMachineProductionOrderQueue] })
    .input(removeProductionOrderFromMachineQueueSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await takeAdvisoryLock(tx, AdvisoryLock.MachineQueue);
          const machine = await getMachineById(input.machineId, tx);
          if (machine === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "La Máquina no existe",
            });
          }
          // Only a stop records what the Máquina produced of it
          if (machine.activeProductionOrderId === input.productionOrderId) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: ACTIVE_PRODUCTION_ORDER_NOT_REMOVED_FROM_QUEUE_MESSAGE(machine.name, input.productionOrderId),
            });
          }

          const deletedMachineProductionOrder = (
            await tx
              .delete(dbTableMachineProductionOrderQueue)
              .where(
                and(
                  eq(dbTableMachineProductionOrderQueue.productionOrderId, input.productionOrderId),
                  eq(dbTableMachineProductionOrderQueue.machineId, input.machineId),
                ),
              )
              .returning()
          ).at(0);
          if (deletedMachineProductionOrder === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "La Orden de producción no existe en la cola de la Máquina",
            });
          }

          return { item: deletedMachineProductionOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
