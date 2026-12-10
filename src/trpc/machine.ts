import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, notExists } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { dbGetProductionOrderStatus, getProductionOrderById } from "@/db/functions/production-order";
import {
  MACHINE_NAME_CONSTRAINT,
  dbTableMachine,
  dbTableMachineProductionOrderQueue,
  dbTablePartProduction,
  dbTableProductionOrder,
} from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { isProductionFinished } from "@/lib/production-order";
import { MACHINE_NAME_TAKEN_MESSAGE } from "@/messages/machine";
import {
  ASSIGN_PRODUCTION_ORDER_REQUIRES_STOP_MESSAGE,
  PRODUCTION_ORDER_NOT_FOUND_MESSAGE,
} from "@/messages/production-order";
import { requiredIdObjectSchema } from "@/schemas";
import { createMachineSchema, updateMachineSchema } from "@/schemas/machine";
import {
  updateMachineProductionOrderSchema,
  stopMachineProductionOrderSchema,
} from "@/schemas/machine-production-order";
import { updateMachineActiveProductionOrderSchema } from "@/schemas/production-order";
import { router, adminProcedure, procedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: MACHINE_NAME_CONSTRAINT,
    errorMessage: MACHINE_NAME_TAKEN_MESSAGE,
  },
];

// The machine filter of the Órdenes de producción only looks at the queue, so only a queued Orden can be started
async function startQueuedProductionOrder(machineId: number, productionOrderId: number, tx: TDatabase) {
  const updatedQueueRows = await tx
    .update(dbTableMachineProductionOrderQueue)
    .set({ timestamp: new Date() })
    .where(
      and(
        eq(dbTableMachineProductionOrderQueue.machineId, machineId),
        eq(dbTableMachineProductionOrderQueue.productionOrderId, productionOrderId),
      ),
    )
    .returning();
  if (updatedQueueRows.length === 0) return false;

  await tx
    .update(dbTableMachine)
    .set({ activeProductionOrderId: productionOrderId })
    .where(eq(dbTableMachine.id, machineId));
  return true;
}

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableMachine] })
    .input(createMachineSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const newMachine = (await tx.insert(dbTableMachine).values(input).returning()).at(0);
          if (!newMachine) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Error al crear la Máquina",
            });
          }
          return { item: newMachine };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  update: adminProcedure
    .meta({ writes: [dbTableMachine] })
    .input(updateMachineSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const updatedMachine = (
            await tx.update(dbTableMachine).set(input).where(eq(dbTableMachine.id, input.id)).returning()
          ).at(0);
          if (!updatedMachine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Máquina con ID ${input.id} no encontrada`,
            });
          }
          return { item: updatedMachine };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableMachine, dbTableMachineProductionOrderQueue] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // The active Production Order always belongs to the queue, so it is cleared along with the queue
          const deletedMachine = (
            await tx
              .update(dbTableMachine)
              .set({ activeProductionOrderId: null, deletedAt: new Date() })
              .where(eq(dbTableMachine.id, input.id))
              .returning()
          ).at(0);
          if (!deletedMachine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Máquina con ID ${input.id} no encontrada`,
            });
          }
          await tx
            .delete(dbTableMachineProductionOrderQueue)
            .where(eq(dbTableMachineProductionOrderQueue.machineId, input.id));
          return { item: deletedMachine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTableMachine] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredMachine = (
            await tx
              .update(dbTableMachine)
              .set({ deletedAt: null })
              .where(and(eq(dbTableMachine.id, input.id), isNotNull(dbTableMachine.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredMachine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Máquina con ID ${input.id} no encontrada o no eliminada`,
            });
          }
          return { item: restoredMachine };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  stopProductionOrder: procedure
    .meta({ writes: [dbTableMachine, dbTableMachineProductionOrderQueue, dbTablePartProduction] })
    .input(stopMachineProductionOrderSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // Locked, so a second stop at the same time waits and then finds the Máquina already stopped
          const machine = (
            await tx.select().from(dbTableMachine).where(eq(dbTableMachine.id, input.machineId)).for("update")
          ).at(0);
          if (machine === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Máquina con ID ${input.machineId} no encontrada`,
            });
          }

          const { activeProductionOrderId } = machine;
          if (activeProductionOrderId === null) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `La máquina "${machine.name}" no tiene una orden de producción activa`,
            });
          }
          const activeProductionOrder = await tx.query.dbTableProductionOrder.findFirst({
            where: { id: activeProductionOrderId },
          });
          if (activeProductionOrder === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(activeProductionOrderId),
            });
          }

          const activePart = await tx.query.dbTablePart.findFirst({
            where: { id: activeProductionOrder.partId },
          });
          if (activePart === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Artículo con ID ${activeProductionOrder.partId} no encontrado`,
            });
          }

          if (input.producedQuantity !== null && input.producedQuantity > 0) {
            await tx.insert(dbTablePartProduction).values({
              date: new Date(),
              machineId: input.machineId,
              productionOrderId: activeProductionOrderId,
              quantity: input.producedQuantity,
            });
          }

          await tx
            .update(dbTableMachine)
            .set({ activeProductionOrderId: null })
            .where(eq(dbTableMachine.id, input.machineId));

          // Machines still running a produced order keep it queued so their production can still be reported
          if (isProductionFinished(await dbGetProductionOrderStatus(activeProductionOrder, tx))) {
            await tx.delete(dbTableMachineProductionOrderQueue).where(
              and(
                eq(dbTableMachineProductionOrderQueue.productionOrderId, activeProductionOrderId),
                notExists(
                  tx
                    .select()
                    .from(dbTableMachine)
                    .where(
                      and(
                        eq(dbTableMachine.id, dbTableMachineProductionOrderQueue.machineId),
                        eq(dbTableMachine.activeProductionOrderId, activeProductionOrderId),
                      ),
                    ),
                ),
              ),
            );
          }

          // An Orden that left the queue meanwhile is not started, but the stop and its produced quantity are kept
          if (input.nextProductionOrderId !== undefined) {
            await startQueuedProductionOrder(input.machineId, input.nextProductionOrderId, tx);
          }

          return {};
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  updateActiveProductionOrder: procedure
    .meta({ writes: [dbTableMachine, dbTableMachineProductionOrderQueue] })
    .input(updateMachineActiveProductionOrderSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          if (!(await getProductionOrderById(input.productionOrderId, tx))) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(input.productionOrderId),
            });
          }

          // Locked like in stopProductionOrder, so a screen that missed the start of another Orden cannot replace it
          // and lose its produced quantity
          const machine = (
            await tx.select().from(dbTableMachine).where(eq(dbTableMachine.id, input.machineId)).for("update")
          ).at(0);
          if (machine === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Máquina con ID ${input.machineId} no encontrada`,
            });
          }
          if (machine.activeProductionOrderId !== null) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: ASSIGN_PRODUCTION_ORDER_REQUIRES_STOP_MESSAGE,
            });
          }

          if (!(await startQueuedProductionOrder(input.machineId, input.productionOrderId, tx))) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `La Orden de producción ${input.productionOrderId} no está en la cola de la Máquina "${machine.name}"`,
            });
          }
          return {};
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  updateMachineProductionOrder: procedure
    .meta({ writes: [dbTableProductionOrder] })
    .input(updateMachineProductionOrderSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const updatedProductionOrder = (
            await tx
              .update(dbTableProductionOrder)
              .set(input)
              .where(eq(dbTableProductionOrder.id, input.productionOrderId))
              .returning()
          ).at(0);

          if (!updatedProductionOrder) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(input.productionOrderId),
            });
          }

          return { item: updatedProductionOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
