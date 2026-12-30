import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { AdvisoryLock, takeAdvisoryLock } from "@/db/functions/advisory-lock";
import { assertNotDeletedLinks } from "@/db/functions/deleted";
import { assertSellOrderLineKeepsSign, getSellOrderLineDeliveredQuantity } from "@/db/functions/delivery-note-line";
import { resetSellOrderLineInvoices } from "@/db/functions/invoice";
import { removeProductionOrdersFromMachines } from "@/db/functions/machine-production-order-queue";
import { getSellOrderLineForUpdate } from "@/db/functions/sell-order-line";
import {
  dbTableInvoice,
  dbTableMachine,
  dbTableMachineProductionOrderQueue,
  dbTableProductionOrder,
  dbTableSellOrderLine,
} from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { isSamePrice } from "@/lib/prices";
import { getPendingQuantity } from "@/lib/sell-order-line";
import { SELL_ORDER_LINE_NOT_DELETED_MESSAGE, SELL_ORDER_LINE_NOT_FOUND_MESSAGE } from "@/messages/sell-order";
import { requiredIdObjectSchema } from "@/schemas";
import { createSellOrderLineSchema, updateSellOrderLineSchema } from "@/schemas/sell-order-line";
import { adminProcedure, router } from "@/trpc";

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableSellOrderLine] })
    .input(createSellOrderLineSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await assertNotDeletedLinks({ sellOrder: input.sellOrderId, partReference: input.partReferenceId }, tx);
          const [newSellOrderLine] = await tx
            .insert(dbTableSellOrderLine)
            .values({ ...input, pendingQuantity: input.quantity })
            .returning();
          return { item: newSellOrderLine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  update: adminProcedure
    .meta({ writes: [dbTableInvoice, dbTableSellOrderLine] })
    .input(updateSellOrderLineSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // Locked, so an Albarán sent at the same time changes the pending quantity before or after this edit
          const previousSellOrderLine = await getSellOrderLineForUpdate(input.id, tx);
          if (!previousSellOrderLine || previousSellOrderLine.deletedAt !== null) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: SELL_ORDER_LINE_NOT_FOUND_MESSAGE(input.id),
            });
          }
          // The Líneas of a deleted Pedido are frozen, here and in restore and delete
          await assertNotDeletedLinks({ sellOrder: previousSellOrderLine.sellOrderId }, tx);
          if (input.quantity !== undefined) {
            assertSellOrderLineKeepsSign(previousSellOrderLine, input.quantity);
          }
          // The pending quantity is not edited by hand: it moves with the quantity, so lowering it to what was delivered
          // completes the Línea
          const changes =
            input.quantity === undefined
              ? input
              : {
                  ...input,
                  pendingQuantity: getPendingQuantity(
                    input.quantity,
                    await getSellOrderLineDeliveredQuantity(input.id, tx),
                  ),
                };
          const [updatedSellOrderLine] = await tx
            .update(dbTableSellOrderLine)
            .set(changes)
            .where(eq(dbTableSellOrderLine.id, input.id))
            .returning();
          if (!isSamePrice(previousSellOrderLine.partPrice, updatedSellOrderLine.partPrice)) {
            await resetSellOrderLineInvoices(input.id, tx);
          }
          return { item: updatedSellOrderLine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTableSellOrderLine] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredSellOrderLine = (
            await tx
              .update(dbTableSellOrderLine)
              .set({ deletedAt: null })
              .where(and(eq(dbTableSellOrderLine.id, input.id), isNotNull(dbTableSellOrderLine.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredSellOrderLine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: SELL_ORDER_LINE_NOT_DELETED_MESSAGE(input.id),
            });
          }
          await assertNotDeletedLinks({ sellOrder: restoredSellOrderLine.sellOrderId }, tx);
          return { item: restoredSellOrderLine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableMachine, dbTableMachineProductionOrderQueue, dbTableSellOrderLine] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await takeAdvisoryLock(tx, AdvisoryLock.MachineQueue);
          const deletedSellOrderLine = (
            await tx
              .update(dbTableSellOrderLine)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTableSellOrderLine.id, input.id), isNull(dbTableSellOrderLine.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedSellOrderLine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: SELL_ORDER_LINE_NOT_FOUND_MESSAGE(input.id),
            });
          }
          await assertNotDeletedLinks({ sellOrder: deletedSellOrderLine.sellOrderId }, tx);
          const productionOrders = await tx
            .select({ id: dbTableProductionOrder.id })
            .from(dbTableProductionOrder)
            .where(eq(dbTableProductionOrder.sellOrderLineId, input.id));
          await removeProductionOrdersFromMachines(
            productionOrders.map((productionOrder) => productionOrder.id),
            tx,
          );
          return { item: deletedSellOrderLine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
