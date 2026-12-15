import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { EmptyFilter } from "drizzle-orm/relations";

import type { TDatabase } from "@/db";
import db from "@/db";
import { dbTableDeliveryNote, dbTableDeliveryNoteLine, dbTableInvoice } from "@/db/schema";
import { ACCOUNTED_DELIVERY_NOTE_MESSAGE } from "@/messages/delivery-note";

export async function unaccountInvoice(id: number, dbConnection: TDatabase = db) {
  return (
    await dbConnection
      .update(dbTableInvoice)
      .set({ accounted: false })
      .where(and(eq(dbTableInvoice.id, id), eq(dbTableInvoice.accounted, true)))
      .returning()
  ).at(0);
}

// The content of the Factura changed, so it has to be accounted and sent again. Written even when neither flag is set:
// an export running at the same time has set it without committing, and this waits for it
export async function resetInvoiceStatus(id: number, dbConnection: TDatabase = db) {
  await dbConnection.update(dbTableInvoice).set({ accounted: false, sent: false }).where(eq(dbTableInvoice.id, id));
}

// The Factura is computed from its Albaranes, so changing one means the Factura has to be accounted and sent again.
// Once it is accounted, only the Administrador can do that.
export async function resetChangedDeliveryNoteInvoice(
  {
    deliveryNoteId,
    isAdmin,
    isStatementChanged = true,
  }: { deliveryNoteId: number; isAdmin: boolean; isStatementChanged?: boolean },
  dbConnection: TDatabase = db,
): Promise<void> {
  // Locked, so an export that is accounting the Factura at the same time is waited for and then seen
  const invoices = await dbConnection
    .select({ id: dbTableInvoice.id, accounted: dbTableInvoice.accounted })
    .from(dbTableInvoice)
    .innerJoin(dbTableDeliveryNote, eq(dbTableDeliveryNote.invoiceId, dbTableInvoice.id))
    .where(eq(dbTableDeliveryNote.id, deliveryNoteId))
    .for("no key update", { of: dbTableInvoice });
  const invoice = invoices.at(0);
  if (!invoice) return;
  if (invoice.accounted && !isAdmin) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: ACCOUNTED_DELIVERY_NOTE_MESSAGE(deliveryNoteId),
    });
  }
  if (isStatementChanged) {
    await resetInvoiceStatus(invoice.id, dbConnection);
  }
}

// The Líneas del Albarán of a Línea del Pedido de venta take its price, unless they have their own, so the Facturas of
// their Albaranes change with it
export async function resetSellOrderLineInvoices(sellOrderLineId: number, dbConnection: TDatabase = db) {
  const sellOrderLineInvoiceIds = dbConnection
    .select({ id: dbTableDeliveryNote.invoiceId })
    .from(dbTableDeliveryNote)
    .innerJoin(dbTableDeliveryNoteLine, eq(dbTableDeliveryNoteLine.deliveryNoteId, dbTableDeliveryNote.id))
    .where(
      and(eq(dbTableDeliveryNoteLine.sellOrderLineId, sellOrderLineId), isNull(dbTableDeliveryNoteLine.unitPrice)),
    );
  await dbConnection
    .update(dbTableInvoice)
    .set({ accounted: false, sent: false })
    .where(inArray(dbTableInvoice.id, sellOrderLineInvoiceIds));
}

export async function sendInvoice(id: number, dbConnection: TDatabase = db) {
  return (
    await dbConnection.update(dbTableInvoice).set({ sent: true }).where(eq(dbTableInvoice.id, id)).returning()
  ).at(0);
}

export function getInvoiceWithClientInvoiceEmails(id: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableInvoice.findFirst({
    where: { id },
    with: { client: { with: { invoiceEmails: true } } },
  });
}

export function getInvoiceForDocument(id: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableInvoice.findFirst({
    where: { id },
    with: {
      client: true,
      deliveryNotes: {
        orderBy: { id: "asc" },
        with: {
          deliveryNoteLines: {
            orderBy: { id: "asc" },
            with: {
              partReference: true,
              sellOrderLine: { with: { sellOrder: true } },
            },
          },
        },
      },
      paymentMethod: true,
    },
  });
}

export function getInvoicesForAccountingExport(ids: Array<number>, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableInvoice.findMany({
    where: { id: { in: ids } },
    orderBy: { id: "asc" },
    with: {
      client: true,
      deliveryNotes: {
        with: {
          deliveryNoteLines: { with: { sellOrderLine: true } },
        },
      },
      paymentMethod: true,
    },
  });
}

interface GetDeliveryNotesToInvoiceProps {
  clientId: number;
  startDate?: Date;
  endDate?: Date;
}

export function getDeliveryNotesToInvoice(
  { clientId, startDate, endDate }: GetDeliveryNotesToInvoiceProps,
  dbConnection: TDatabase = db,
) {
  return dbConnection.query.dbTableDeliveryNote.findMany({
    where: {
      clientId,
      deliveryDate: { gte: startDate ?? EmptyFilter, lte: endDate ?? EmptyFilter },
      invoiceId: { isNull: true },
      // Only the ones with lines, as an empty Albarán has nothing to invoice
      deliveryNoteLines: true,
    },
    orderBy: { id: "asc" },
    with: { deliveryNoteLines: { with: { sellOrderLine: true } } },
  });
}
