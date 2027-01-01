import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

import { getConfigurationVatPercentage } from "@/db/functions/configuration";
import { assertNotDeletedLinks } from "@/db/functions/deleted";
import {
  assertNoUndeliveredTakeBack,
  deleteDeliveryNoteLine,
  getSellOrderLineDeliveredQuantity,
  lockDeliveryNote,
  updateSellOrderLinePendingQuantity,
} from "@/db/functions/delivery-note-line";
import { resetChangedDeliveryNoteInvoice } from "@/db/functions/invoice";
import { getSellOrderLineForUpdate } from "@/db/functions/sell-order-line";
import { dbTableDeliveryNoteLine, dbTableInvoice, dbTableSellOrderLine } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { getDeliveryNoteLineUnitPrice, isSamePrice } from "@/lib/prices";
import { DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE, DELIVERY_NOTE_NOT_FOUND_MESSAGE } from "@/messages/delivery-note";
import { requiredIdObjectSchema } from "@/schemas";
import {
  createDeliveryNoteLineSchema,
  updateDeliveryNoteLinePriceSchema,
  updateDeliveryNoteLineSchema,
} from "@/schemas/delivery-note-line";
import { router, adminProcedure, procedure } from "@/trpc";

export default router({
  create: procedure
    .meta({ writes: [dbTableDeliveryNoteLine, dbTableInvoice] })
    .input(createDeliveryNoteLineSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          if (input.unitPrice !== null && !ctx.isAdmin) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE,
            });
          }
          if (!(await lockDeliveryNote(input.deliveryNoteId, tx, "key share"))) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: DELIVERY_NOTE_NOT_FOUND_MESSAGE(input.deliveryNoteId),
            });
          }
          await resetChangedDeliveryNoteInvoice({ deliveryNoteId: input.deliveryNoteId, isAdmin: ctx.isAdmin }, tx);
          await assertNotDeletedLinks({ partReference: input.partReferenceId }, tx);
          const vatPercentage = await getConfigurationVatPercentage(tx);
          const newDeliveryNoteLine = (
            await tx
              .insert(dbTableDeliveryNoteLine)
              .values({ ...input, vatPercentage })
              .returning()
          ).at(0);
          if (!newDeliveryNoteLine) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Error al crear la Línea del Albarán",
            });
          }
          return { item: newDeliveryNoteLine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  update: procedure
    .meta({ writes: [dbTableDeliveryNoteLine, dbTableInvoice, dbTableSellOrderLine] })
    .input(updateDeliveryNoteLineSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // Locked, or two edits at the same time would both give back the difference from the same previous quantity
          const previousDeliveryNoteLine = (
            await tx
              .select()
              .from(dbTableDeliveryNoteLine)
              .where(eq(dbTableDeliveryNoteLine.id, input.id))
              .for("update")
          ).at(0);
          const updatedDeliveryNoteLine = (
            await tx
              .update(dbTableDeliveryNoteLine)
              .set(input)
              .where(eq(dbTableDeliveryNoteLine.id, input.id))
              .returning()
          ).at(0);
          if (!previousDeliveryNoteLine || !updatedDeliveryNoteLine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Línea del Albarán con ID ${input.id} no encontrada`,
            });
          }
          const addedPendingQuantity = previousDeliveryNoteLine.quantity - updatedDeliveryNoteLine.quantity;
          const sellOrderLine =
            updatedDeliveryNoteLine.sellOrderLineId === null
              ? undefined
              : await getSellOrderLineForUpdate(updatedDeliveryNoteLine.sellOrderLineId, tx);
          if (sellOrderLine) {
            // The Albarán line is already updated, so the sum has its new quantity
            const deliveredQuantity = await getSellOrderLineDeliveredQuantity(sellOrderLine.id, tx);
            assertNoUndeliveredTakeBack(sellOrderLine, deliveredQuantity + addedPendingQuantity, deliveredQuantity);
            await updateSellOrderLinePendingQuantity(sellOrderLine, deliveredQuantity, tx);
          }
          await resetChangedDeliveryNoteInvoice(
            {
              deliveryNoteId: updatedDeliveryNoteLine.deliveryNoteId,
              isAdmin: ctx.isAdmin,
              isStatementChanged: addedPendingQuantity !== 0,
            },
            tx,
          );
          return { item: updatedDeliveryNoteLine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  updatePrice: adminProcedure
    .meta({ writes: [dbTableDeliveryNoteLine, dbTableInvoice] })
    .input(updateDeliveryNoteLinePriceSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // Locked, or two price changes at the same time would both compare against the same previous price
          await tx.select().from(dbTableDeliveryNoteLine).where(eq(dbTableDeliveryNoteLine.id, input.id)).for("update");
          const previousDeliveryNoteLine = await tx.query.dbTableDeliveryNoteLine.findFirst({
            where: { id: input.id },
            with: { sellOrderLine: true },
          });
          const updatedDeliveryNoteLine = (
            await tx
              .update(dbTableDeliveryNoteLine)
              .set({ unitPrice: input.unitPrice })
              .where(eq(dbTableDeliveryNoteLine.id, input.id))
              .returning()
          ).at(0);
          if (!previousDeliveryNoteLine || !updatedDeliveryNoteLine) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Línea del Albarán con ID ${input.id} no encontrada`,
            });
          }
          if (!isSamePrice(getDeliveryNoteLineUnitPrice(previousDeliveryNoteLine), updatedDeliveryNoteLine.unitPrice)) {
            await resetChangedDeliveryNoteInvoice(
              { deliveryNoteId: updatedDeliveryNoteLine.deliveryNoteId, isAdmin: ctx.isAdmin },
              tx,
            );
          }
          return { item: updatedDeliveryNoteLine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableDeliveryNoteLine, dbTableInvoice, dbTableSellOrderLine] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedDeliveryNoteLineResult = await deleteDeliveryNoteLine(input.id, tx);
          await resetChangedDeliveryNoteInvoice(
            {
              deliveryNoteId: deletedDeliveryNoteLineResult.deletedDeliveryNoteLine.deliveryNoteId,
              isAdmin: ctx.isAdmin,
            },
            tx,
          );
          return { item: deletedDeliveryNoteLineResult.deletedDeliveryNoteLine };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
