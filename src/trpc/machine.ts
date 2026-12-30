import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { AdvisoryLock, takeAdvisoryLock } from "@/db/functions/advisory-lock";
import { getMachineById } from "@/db/functions/machine";
import { removeFinishedProductionOrderFromQueues } from "@/db/functions/machine-production-order-queue";
import { getProductionOrderById } from "@/db/functions/production-order";
import {
  MACHINE_NAME_CONSTRAINT,
  dbTableMachine,
  dbTableMachineProductionOrderQueue,
  dbTablePartProduction,
  dbTableProductionOrder,
} from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import {
  MACHINE_NAME_TAKEN_MESSAGE,
  MACHINE_NOT_DELETED_MESSAGE,
  MACHINE_NOT_FOUND_MESSAGE,
  MACHINE_WITHOUT_ACTIVE_PRODUCTION_ORDER_MESSAGE,
  PRODUCTION_ORDER_NOT_IN_MACHINE_QUEUE_MESSAGE,
} from "@/messages/machine";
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
  const queued = (
    await tx
      .update(dbTableMachineProductionOrderQueue)
      .set({ timestamp: new Date() })
      .where(
        and(
          eq(dbTableMachineProductionOrderQueue.machineId, machineId),
          eq(dbTableMachineProductionOrderQueue.productionOrderId, productionOrderId),
        ),
      )
      .returning()
  ).at(0);
  if (queued) {
    await tx
      .update(dbTableMachine)
      .set({ activeProductionOrderId: productionOrderId })
      .where(eq(dbTableMachine.id, machineId));
  }
  return queued;
}

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableMachine] })
    .input(createMachineSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          return { item: (await tx.insert(dbTableMachine).values(input).returning())[0] };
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
            await tx
              .update(dbTableMachine)
              .set(input)
              .where(and(eq(dbTableMachine.id, input.id), isNull(dbTableMachine.deletedAt)))
              .returning()
          ).at(0);
          if (!updatedMachine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: MACHINE_NOT_FOUND_MESSAGE(input.id),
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
          await takeAdvisoryLock(tx, AdvisoryLock.MachineQueue);
          const runningProductionOrderId = (await getMachineById(input.id, tx))?.activeProductionOrderId;
          const runningProductionOrder =
            runningProductionOrderId == null ? undefined : await getProductionOrderById(runningProductionOrderId, tx);
          // The active Production Order always belongs to the queue, so it is cleared along with the queue
          const deletedMachine = (
            await tx
              .update(dbTableMachine)
              .set({ activeProductionOrderId: null, deletedAt: new Date() })
              .where(and(eq(dbTableMachine.id, input.id), isNull(dbTableMachine.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedMachine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: MACHINE_NOT_FOUND_MESSAGE(input.id),
            });
          }
          await tx
            .delete(dbTableMachineProductionOrderQueue)
            .where(eq(dbTableMachineProductionOrderQueue.machineId, input.id));
          // An Orden without quantity is finished once no Máquina runs it
          if (runningProductionOrder !== undefined) {
            await removeFinishedProductionOrderFromQueues(runningProductionOrder, tx);
          }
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
              message: MACHINE_NOT_DELETED_MESSAGE(input.id),
            });
          }
          return { item: restoredMachine };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  stopProductionOrder: procedure
    // Its part_production trigger adds the quantity to the Orden de producción
    .meta({
      writes: [dbTableMachine, dbTableMachineProductionOrderQueue, dbTablePartProduction, dbTableProductionOrder],
    })
    .input(stopMachineProductionOrderSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await takeAdvisoryLock(tx, AdvisoryLock.MachineQueue);
          const machine = await getMachineById(input.machineId, tx);
          if (machine === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: MACHINE_NOT_FOUND_MESSAGE(input.machineId),
            });
          }

          const { activeProductionOrderId } = machine;
          if (activeProductionOrderId === null) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: MACHINE_WITHOUT_ACTIVE_PRODUCTION_ORDER_MESSAGE(machine.name),
            });
          }
          // The Máquina's foreign key keeps its Orden in the table
          const activeProductionOrder = (await getProductionOrderById(activeProductionOrderId, tx))!;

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

          await removeFinishedProductionOrderFromQueues(activeProductionOrder, tx);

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
          await takeAdvisoryLock(tx, AdvisoryLock.MachineQueue);
          if (!(await getProductionOrderById(input.productionOrderId, tx))) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(input.productionOrderId),
            });
          }

          // A screen that missed the start of another Orden cannot replace it and lose its produced quantity
          const machine = await getMachineById(input.machineId, tx);
          if (machine === undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: MACHINE_NOT_FOUND_MESSAGE(input.machineId),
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
              message: PRODUCTION_ORDER_NOT_IN_MACHINE_QUEUE_MESSAGE(input.productionOrderId, machine.name),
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
              .where(
                and(eq(dbTableProductionOrder.id, input.productionOrderId), isNull(dbTableProductionOrder.deletedAt)),
              )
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
