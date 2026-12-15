import { TRPCError } from "@trpc/server";
import { getTableName, max, sql } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { getConfiguration } from "@/db/functions/configuration";
import { dbTableDeliveryNote } from "@/db/schema";
import { startOfAppDay } from "@/lib/dates";
import { formatDate } from "@/lib/formatters";
import {
  DELIVERY_DATE_AFTER_NEXT_MESSAGE,
  DELIVERY_DATE_BEFORE_PREVIOUS_MESSAGE,
  DELIVERY_DATE_IN_FUTURE_MESSAGE,
  DELIVERY_NOTE_NOT_A_GAP_MESSAGE,
} from "@/messages/delivery-note";
import { newDeliveryDateSchema } from "@/schemas/delivery-note";
import type { BaseDeliveryNote } from "@/types/delivery-note";

interface GetDeliveryNoteProps {
  id: number;
}

export async function getNextDeliveryNoteId(dbConnection: TDatabase = db): Promise<number> {
  const result = await dbConnection.select({ maxId: max(dbTableDeliveryNote.id) }).from(dbTableDeliveryNote);
  return (result.at(0)?.maxId ?? 0) + 1;
}

// Albaranes take their number themselves, so inserts without one, like those of the tests, do not reuse a taken number
export async function restartDeliveryNoteIdSequence(tx: TDatabase) {
  await tx.execute(
    sql`SELECT setval(pg_get_serial_sequence(${getTableName(dbTableDeliveryNote)}, ${dbTableDeliveryNote.id.name}), COALESCE(MAX(${dbTableDeliveryNote.id}), 0) + 1, false) FROM ${dbTableDeliveryNote}`,
  );
}

function getPreviousDeliveryNote(id: number, tx: TDatabase) {
  return tx.query.dbTableDeliveryNote.findFirst({ where: { id: { lt: id } }, orderBy: { id: "desc" } });
}

export async function getNextDeliveryNote(id: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableDeliveryNote.findFirst({ where: { id: { gt: id } }, orderBy: { id: "asc" } });
}

// Returns the Albarán after the gap. The gaps start where getDeliveryNoteGaps starts them
export async function assertDeliveryNoteGap(id: number, tx: TDatabase): Promise<BaseDeliveryNote> {
  const [deliveryNote, previousDeliveryNote, nextDeliveryNote, configuration] = await Promise.all([
    getDeliveryNote({ id }, tx),
    getPreviousDeliveryNote(id, tx),
    getNextDeliveryNote(id, tx),
    getConfiguration(tx),
  ]);
  const lastImportedDeliveryNoteId = configuration?.lastImportedDeliveryNoteId ?? null;
  const isAfterFirstNumber =
    lastImportedDeliveryNoteId === null ? previousDeliveryNote !== undefined : id > lastImportedDeliveryNoteId;
  if (deliveryNote !== undefined || nextDeliveryNote === undefined || !isAfterFirstNumber) {
    throw new TRPCError({ code: "BAD_REQUEST", message: DELIVERY_NOTE_NOT_A_GAP_MESSAGE(id) });
  }
  return nextDeliveryNote;
}

// By day, as it is printed and invoiced. Only new dates are checked, the migrated Albaranes are not always in order
export async function assertDeliveryDateInOrder(
  { id, deliveryDate }: { id: number; deliveryDate: Date },
  tx: TDatabase,
) {
  if (!newDeliveryDateSchema.safeParse(deliveryDate).success) {
    throw new TRPCError({ code: "BAD_REQUEST", message: DELIVERY_DATE_IN_FUTURE_MESSAGE });
  }
  const day = startOfAppDay(deliveryDate);
  const [previousDeliveryNote, nextDeliveryNote] = await Promise.all([
    getPreviousDeliveryNote(id, tx),
    getNextDeliveryNote(id, tx),
  ]);
  if (previousDeliveryNote && day < startOfAppDay(previousDeliveryNote.deliveryDate)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: DELIVERY_DATE_BEFORE_PREVIOUS_MESSAGE(
        previousDeliveryNote.id,
        formatDate(previousDeliveryNote.deliveryDate)!,
      ),
    });
  }
  if (nextDeliveryNote && day > startOfAppDay(nextDeliveryNote.deliveryDate)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: DELIVERY_DATE_AFTER_NEXT_MESSAGE(nextDeliveryNote.id, formatDate(nextDeliveryNote.deliveryDate)!),
    });
  }
}

export async function getDeliveryNote(
  { id }: GetDeliveryNoteProps,
  dbConnection: TDatabase = db,
): Promise<BaseDeliveryNote | undefined> {
  return dbConnection.query.dbTableDeliveryNote.findFirst({ where: { id } });
}

export async function getDeliveryNoteWithLinesForDocument(id: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableDeliveryNote.findFirst({
    where: { id },
    with: {
      client: true,
      deliveryMethod: true,
      deliveryNoteLines: {
        with: {
          partReference: true,
          sellOrderLine: { with: { sellOrder: true } },
        },
      },
    },
  });
}
