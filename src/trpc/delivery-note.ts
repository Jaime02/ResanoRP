import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { AdvisoryLock, takeAdvisoryLock } from "@/db/functions/advisory-lock";
import { getConfiguration, getConfigurationVatPercentage } from "@/db/functions/configuration";
import { assertNotDeletedLinks } from "@/db/functions/deleted";
import {
  assertDeliveryDateInOrder,
  assertDeliveryNoteGap,
  getDeliveryNoteWithLinesForDocument,
  getNextDeliveryNoteId,
  restartDeliveryNoteIdSequence,
} from "@/db/functions/delivery-note";
import {
  assertNoUndeliveredTakeBack,
  assertSellOrderLineNotDeleted,
  assertSellOrderLineNotDelivered,
  getDeliveryNoteSellOrderIds,
  getSellOrderLinesDeliveredQuantities,
  lockDeliveryNote,
  updateSellOrderLinesPendingQuantity,
} from "@/db/functions/delivery-note-line";
import { resetChangedDeliveryNoteInvoice, resetInvoiceStatus } from "@/db/functions/invoice";
import { lockSellOrderLines } from "@/db/functions/sell-order-line";
import { dbTableDeliveryNote, dbTableDeliveryNoteLine, dbTableInvoice, dbTableSellOrderLine } from "@/db/schema";
import { printDeliveryNote } from "@/files/delivery-note";
import { getSalesDocumentLineWithNotes, getSalesDocumentSellOrderNotes } from "@/files/sales-document";
import { isSameAppDay } from "@/lib/dates";
import { sortDeliveryNoteLinesBySellOrder } from "@/lib/delivery-note-line";
import { formatDate } from "@/lib/formatters";
import { handleMutationError } from "@/lib/handlers";
import { getPendingQuantity } from "@/lib/sell-order-line";
import { ADMIN_ONLY_MESSAGE } from "@/messages/common";
import {
  CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
  DELIVERY_NOTE_NOT_FOUND_MESSAGE,
  SELL_ORDER_LINE_NOT_OF_CLIENT_MESSAGE,
} from "@/messages/delivery-note";
import { requiredIdObjectSchema } from "@/schemas";
import {
  appendLinesToDeliveryNoteSchema,
  createDeliveryNoteSchema,
  createDeliveryNoteWithLinesSchema,
  printDeliveryNoteSchema,
  updateDeliveryNoteSchema,
} from "@/schemas/delivery-note";
import type { TStagedSellOrderLine } from "@/schemas/delivery-note";
import { router, adminProcedure, procedure } from "@/trpc";
import type { BaseDeliveryNote } from "@/types/delivery-note";

// Takes the next number, or fills the gap of the given id, so the numbering has no holes and its dates are in order
async function insertDeliveryNote(
  {
    id: gapId,
    deliveryDate: requestedDeliveryDate,
    ...values
  }: Omit<typeof dbTableDeliveryNote.$inferInsert, "createdAt" | "deliveryDate"> & { deliveryDate?: Date },
  tx: TDatabase,
): Promise<BaseDeliveryNote> {
  await takeAdvisoryLock(tx, AdvisoryLock.DeliveryNoteNumbering);
  const nextDeliveryNote = gapId === undefined ? undefined : await assertDeliveryNoteGap(gapId, tx);
  const id = gapId ?? (await getNextDeliveryNoteId(tx));
  // Without a date, a gap takes the one of the next Albarán, the latest day it can have, unless that is still to come
  const now = new Date();
  const nextDeliveryDate = nextDeliveryNote?.deliveryDate ?? now;
  const deliveryDate = requestedDeliveryDate ?? (nextDeliveryDate < now ? nextDeliveryDate : now);
  await assertDeliveryDateInOrder({ id, deliveryDate }, tx);

  await assertNotDeletedLinks({ deliveryMethod: values.deliveryMethodId, client: values.clientId }, tx);
  const deliveryNote = (
    await tx
      .insert(dbTableDeliveryNote)
      .values({ ...values, createdAt: new Date(), deliveryDate, id })
      .returning()
  ).at(0);
  if (deliveryNote === undefined) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Error al crear el Albarán",
    });
  }
  await restartDeliveryNoteIdSequence(tx);
  return deliveryNote;
}

async function insertStagedSellOrderLines(
  deliveryNote: BaseDeliveryNote,
  stagedSellOrderLines: Array<TStagedSellOrderLine>,
  tx: TDatabase,
): Promise<void> {
  const vatPercentage = await getConfigurationVatPercentage(tx);
  const client = await tx.query.dbTableClient.findFirst({ where: { id: deliveryNote.clientId } });
  let deliveryNoteSellOrderIds: Set<number> | undefined;
  if (client!.splitSellOrdersInDeliveryNotes) {
    // Locked so two additions can not both pass the check below
    await lockDeliveryNote(deliveryNote.id, tx, "no key update");
    deliveryNoteSellOrderIds = await getDeliveryNoteSellOrderIds(deliveryNote.id, tx);
  }
  const sellOrderLines = await lockSellOrderLines(
    stagedSellOrderLines.map((line) => line.id),
    tx,
  );
  const sellOrders = await tx.query.dbTableSellOrder.findMany({
    where: { id: { in: sellOrderLines.map((line) => line.sellOrderId) } },
  });
  const partReferences = await tx.query.dbTablePartReference.findMany({
    where: { id: { in: sellOrderLines.flatMap((line) => line.partReferenceId ?? []) } },
  });
  const deliveredQuantities = await getSellOrderLinesDeliveredQuantities(
    sellOrderLines.map((line) => line.id),
    tx,
  );
  // A Línea staged twice sees what its first staging did, so these are copies that the loop updates
  const sellOrderLineById = new Map(sellOrderLines.map((line) => [line.id, { ...line }]));
  const sellOrderById = new Map(sellOrders.map((sellOrder) => [sellOrder.id, sellOrder]));
  const partReferenceById = new Map(partReferences.map((partReference) => [partReference.id, partReference]));

  const newDeliveryNoteLines: Array<typeof dbTableDeliveryNoteLine.$inferInsert> = [];
  for (const stagedSellOrderLine of stagedSellOrderLines) {
    const sellOrderLine = sellOrderLineById.get(stagedSellOrderLine.id);
    if (!sellOrderLine) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: `Línea de pedido de venta ${stagedSellOrderLine.id} no encontrada`,
      });
    }
    const sellOrder = sellOrderById.get(sellOrderLine.sellOrderId);
    if (sellOrder?.clientId !== deliveryNote.clientId) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: SELL_ORDER_LINE_NOT_OF_CLIENT_MESSAGE(stagedSellOrderLine.id),
      });
    }
    const deliveredQuantity = deliveredQuantities.get(sellOrderLine.id) ?? 0;
    const newDeliveredQuantity = deliveredQuantity + stagedSellOrderLine.quantity;
    assertNoUndeliveredTakeBack(sellOrderLine, deliveredQuantity, newDeliveredQuantity);
    assertSellOrderLineNotDelivered(sellOrderLine);
    assertSellOrderLineNotDeleted(sellOrderLine, sellOrder);
    if (deliveryNoteSellOrderIds && deliveryNoteSellOrderIds.add(sellOrderLine.sellOrderId).size > 1) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
      });
    }

    let description = sellOrderLine.description;
    if (sellOrderLine.partReferenceId !== null) {
      const partReference = partReferenceById.get(sellOrderLine.partReferenceId);
      if (!partReference) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `Referencia de pieza ${sellOrderLine.partReferenceId} no encontrada`,
        });
      }
      description = partReference.clientDescription;
    }

    newDeliveryNoteLines.push({
      deliveryNoteId: deliveryNote.id,
      description: description!,
      partReferenceId: sellOrderLine.partReferenceId,
      quantity: stagedSellOrderLine.quantity,
      sellOrderLineId: stagedSellOrderLine.id,
      vatPercentage,
    });
    deliveredQuantities.set(sellOrderLine.id, newDeliveredQuantity);
    sellOrderLine.pendingQuantity = getPendingQuantity(sellOrderLine.quantity, newDeliveredQuantity);
  }

  await tx.insert(dbTableDeliveryNoteLine).values(newDeliveryNoteLines);
  await updateSellOrderLinesPendingQuantity(sellOrderLines, deliveredQuantities, tx);
}

export default router({
  create: procedure
    .meta({ writes: [dbTableDeliveryNote] })
    .input(createDeliveryNoteSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          return { item: await insertDeliveryNote(input, tx) };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  createWithLines: procedure
    .meta({ writes: [dbTableDeliveryNote, dbTableDeliveryNoteLine, dbTableSellOrderLine] })
    .input(createDeliveryNoteWithLinesSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deliveryNote = await insertDeliveryNote(
            { clientId: input.clientId, deliveryMethodId: input.deliveryMethodId, id: input.id },
            tx,
          );
          await insertStagedSellOrderLines(deliveryNote, input.stagedSellOrderLines, tx);
          return { item: deliveryNote };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  appendLines: procedure
    .meta({ writes: [dbTableDeliveryNoteLine, dbTableInvoice, dbTableSellOrderLine] })
    .input(appendLinesToDeliveryNoteSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deliveryNote = await lockDeliveryNote(input.deliveryNoteId, tx, "key share");
          if (!deliveryNote) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: DELIVERY_NOTE_NOT_FOUND_MESSAGE(input.deliveryNoteId),
            });
          }
          await resetChangedDeliveryNoteInvoice({ deliveryNoteId: deliveryNote.id, isAdmin: ctx.isAdmin }, tx);

          await insertStagedSellOrderLines(deliveryNote, input.stagedSellOrderLines, tx);
          return { item: deliveryNote };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  update: procedure
    .meta({ writes: [dbTableDeliveryNote, dbTableInvoice] })
    .input(updateDeliveryNoteSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await takeAdvisoryLock(tx, AdvisoryLock.DeliveryNoteNumbering);
          const previousDeliveryNote = await tx.query.dbTableDeliveryNote.findFirst({ where: { id: input.id } });
          if (
            previousDeliveryNote === undefined ||
            !isSameAppDay(previousDeliveryNote.deliveryDate, input.deliveryDate)
          ) {
            await assertDeliveryDateInOrder(input, tx);
          }
          // The Administrador alone moves the day of an Albarán, and changes one whose Factura is accounted
          if (!ctx.isAdmin && previousDeliveryNote) {
            if (!isSameAppDay(previousDeliveryNote.deliveryDate, input.deliveryDate)) {
              throw new TRPCError({ code: "FORBIDDEN", message: ADMIN_ONLY_MESSAGE });
            }
            await resetChangedDeliveryNoteInvoice(
              { deliveryNoteId: input.id, isAdmin: false, isStatementChanged: false },
              tx,
            );
          }
          await assertNotDeletedLinks({ deliveryMethod: input.deliveryMethodId }, tx, {
            deliveryMethod: previousDeliveryNote?.deliveryMethodId,
          });
          const updatedDeliveryNote = (
            await tx
              .update(dbTableDeliveryNote)
              .set(ctx.isAdmin ? input : { deliveryMethodId: input.deliveryMethodId })
              .where(eq(dbTableDeliveryNote.id, input.id))
              .returning()
          ).at(0);
          if (!previousDeliveryNote || !updatedDeliveryNote) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: DELIVERY_NOTE_NOT_FOUND_MESSAGE(input.id),
            });
          }
          // The Factura lists the delivery date of its Albaranes, so the one the Cliente got no longer matches it
          if (
            updatedDeliveryNote.invoiceId !== null &&
            !isSameAppDay(previousDeliveryNote.deliveryDate, updatedDeliveryNote.deliveryDate)
          ) {
            await tx
              .update(dbTableInvoice)
              .set({ sent: false })
              .where(eq(dbTableInvoice.id, updatedDeliveryNote.invoiceId));
          }
          return { item: updatedDeliveryNote };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableDeliveryNote, dbTableDeliveryNoteLine, dbTableInvoice, dbTableSellOrderLine] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // An Albarán created meanwhile would still see this one as the last and leave its number as a gap. Taken
          // first, as creating does, so both wait for the Líneas de pedido in the same order
          await takeAdvisoryLock(tx, AdvisoryLock.DeliveryNoteNumbering);
          // A line added from now on waits, and finds no Albarán
          await lockDeliveryNote(input.id, tx, "update");
          // Deleting its lines locks them before their Líneas de pedido, the order an edit of one of them locks in
          const deliveryNoteLines = await tx
            .delete(dbTableDeliveryNoteLine)
            .where(eq(dbTableDeliveryNoteLine.deliveryNoteId, input.id))
            .returning({ sellOrderLineId: dbTableDeliveryNoteLine.sellOrderLineId });
          const sellOrderLines = await lockSellOrderLines(
            deliveryNoteLines.flatMap((line) => line.sellOrderLineId ?? []),
            tx,
          );
          await updateSellOrderLinesPendingQuantity(
            sellOrderLines,
            await getSellOrderLinesDeliveredQuantities(
              sellOrderLines.map((line) => line.id),
              tx,
            ),
            tx,
          );

          const deletedDeliveryNote = (
            await tx.delete(dbTableDeliveryNote).where(eq(dbTableDeliveryNote.id, input.id)).returning()
          ).at(0);
          if (!deletedDeliveryNote) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: DELIVERY_NOTE_NOT_FOUND_MESSAGE(input.id),
            });
          }
          // The Factura is computed from its Albaranes, so it has to be accounted and sent again without this one
          if (deletedDeliveryNote.invoiceId !== null) {
            await resetInvoiceStatus(deletedDeliveryNote.invoiceId, tx);
          }
          return { item: deletedDeliveryNote };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  print: procedure
    .meta({ writes: [] })
    .input(printDeliveryNoteSchema)
    .mutation(async ({ ctx, input }) => {
      const deliveryNote = await getDeliveryNoteWithLinesForDocument(input.id);
      if (!deliveryNote) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: DELIVERY_NOTE_NOT_FOUND_MESSAGE(input.id),
        });
      }

      const configuration = await getConfiguration();
      if (!configuration) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "No se ha configurado los datos de la empresa",
        });
      }

      const deliveryNoteLines = sortDeliveryNoteLinesBySellOrder(deliveryNote.deliveryNoteLines);
      await printDeliveryNote({
        client: deliveryNote.client,
        company: configuration,
        copies: input.copies,
        deliveryDate: formatDate(deliveryNote.deliveryDate),
        deliveryMethodName: deliveryNote.deliveryMethod?.name ?? null,
        deliveryNoteId: deliveryNote.id,
        lines: deliveryNoteLines.map(getSalesDocumentLineWithNotes),
        sellOrderNotes: getSalesDocumentSellOrderNotes(deliveryNoteLines),
        withPrices: input.withPrices && ctx.isAdmin,
      });
    }),
});
