import { TRPCError } from "@trpc/server";
import { and, eq, inArray, ne, sql } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { getSellOrderLineForUpdate } from "@/db/functions/sell-order-line";
import { dbTableDeliveryNote, dbTableDeliveryNoteLine, dbTableSellOrderLine } from "@/db/schema";
import { getPendingQuantity } from "@/lib/sell-order-line";
import {
  CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
  PENDING_QUANTITY_EXCEEDED_MESSAGE,
  SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE,
  SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE,
} from "@/messages/delivery-note";
import { SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE } from "@/messages/sell-order";
import type { BaseDeliveryNoteLine } from "@/types/delivery-note-line";

interface TDeleteDeliveryNoteLineResult {
  deletedDeliveryNoteLine: BaseDeliveryNoteLine;
}

export async function deleteDeliveryNoteLine(id: number, tx: TDatabase): Promise<TDeleteDeliveryNoteLineResult> {
  const deletedDeliveryNoteLine = (
    await tx.delete(dbTableDeliveryNoteLine).where(eq(dbTableDeliveryNoteLine.id, id)).returning()
  ).at(0);

  if (deletedDeliveryNoteLine === undefined) {
    throw new Error(`Línea del Albarán con ID ${id} no encontrada`);
  }

  // Waits for an Albarán of the same Línea de pedido being created, so the delivered sum sees it
  const sellOrderLine =
    deletedDeliveryNoteLine.sellOrderLineId === null
      ? undefined
      : await getSellOrderLineForUpdate(deletedDeliveryNoteLine.sellOrderLineId, tx);
  if (sellOrderLine) {
    await updateSellOrderLinePendingQuantity(
      sellOrderLine,
      await getSellOrderLineDeliveredQuantity(sellOrderLine.id, tx),
      tx,
    );
  }
  return { deletedDeliveryNoteLine };
}

// Parts that were never delivered can not be taken back. Judged on the delivered quantity, not the clamped pending one,
// so correcting an over-delivery, or shrinking a take-back left after its delivery was deleted, is not refused
export function assertNoUndeliveredTakeBack(
  sellOrderLine: { id: number; quantity: number },
  deliveredQuantity: number,
  newDeliveredQuantity: number,
) {
  const getTakenBackBeyondDelivered = (delivered: number) =>
    Math.max(0, -Math.sign(sellOrderLine.quantity) * delivered);
  if (getTakenBackBeyondDelivered(newDeliveredQuantity) > getTakenBackBeyondDelivered(deliveredQuantity)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: PENDING_QUANTITY_EXCEEDED_MESSAGE(sellOrderLine.id),
    });
  }
}

export function assertSellOrderLineKeepsSign(sellOrderLine: { id: number; quantity: number }, quantity: number) {
  if (Math.sign(quantity) !== Math.sign(sellOrderLine.quantity)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE(sellOrderLine.id),
    });
  }
}

export function assertSellOrderLineNotDeleted(
  sellOrderLine: { id: number; deletedAt: Date | null },
  sellOrder: { deletedAt: Date | null },
) {
  if (sellOrderLine.deletedAt !== null || sellOrder.deletedAt !== null) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE(sellOrderLine.id),
    });
  }
}

// Delivering more than ordered is allowed while something is pending, but a Línea that is already delivered must not be
// delivered again, which is what two Albaranes sent at the same time would do
export function assertSellOrderLineNotDelivered(sellOrderLine: { id: number; pendingQuantity: number }) {
  if (sellOrderLine.pendingQuantity === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE(sellOrderLine.id),
    });
  }
}

// The caller must hold lockDeliveryNote, or two Pedidos added at the same time both pass against the old lines. The
// Líneas staged before this one are not written yet, so their Pedidos come with it
export async function assertDeliveryNoteHasNoOtherSellOrder(
  deliveryNoteId: number,
  sellOrderId: number,
  stagedSellOrderIds: Set<number>,
  tx: TDatabase,
) {
  const lineOfOtherSellOrder = await tx
    .select({ id: dbTableDeliveryNoteLine.id })
    .from(dbTableDeliveryNoteLine)
    .innerJoin(dbTableSellOrderLine, eq(dbTableDeliveryNoteLine.sellOrderLineId, dbTableSellOrderLine.id))
    .where(
      and(
        eq(dbTableDeliveryNoteLine.deliveryNoteId, deliveryNoteId),
        ne(dbTableSellOrderLine.sellOrderId, sellOrderId),
      ),
    )
    .limit(1);
  if (lineOfOtherSellOrder.length > 0 || [...stagedSellOrderIds].some((id) => id !== sellOrderId)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
    });
  }
}

// Locked until the transaction ends. Taken before any Línea de pedido is locked, so transactions lock in one order.
// Adding a line takes "key share", which its foreign key would take later, so it waits for a deletion, which takes
// "update", and finds no Albarán. "no key update" is for checks that two additions must not pass at once, as "update"
// would also wait for every line inserted
export async function lockDeliveryNote(
  deliveryNoteId: number,
  tx: TDatabase,
  strength: "key share" | "no key update" | "update",
) {
  return (
    await tx.select().from(dbTableDeliveryNote).where(eq(dbTableDeliveryNote.id, deliveryNoteId)).for(strength)
  ).at(0);
}

// A Línea nobody delivered has no entry
export async function getSellOrderLinesDeliveredQuantities(
  sellOrderLineIds: Array<number>,
  dbConnection: TDatabase = db,
): Promise<Map<number, number>> {
  const result: { rows: Array<{ id: number; deliveredQuantity: number }> } = await dbConnection.execute(
    sql`select ${dbTableDeliveryNoteLine.sellOrderLineId} as id, sum(${dbTableDeliveryNoteLine.quantity})::integer as "deliveredQuantity" from ${dbTableDeliveryNoteLine} where ${inArray(dbTableDeliveryNoteLine.sellOrderLineId, sellOrderLineIds)} group by 1`,
  );
  return new Map(result.rows.map((row) => [row.id, row.deliveredQuantity]));
}

export async function getSellOrderLineDeliveredQuantity(
  sellOrderLineId: number,
  dbConnection: TDatabase = db,
): Promise<number> {
  return (await getSellOrderLinesDeliveredQuantities([sellOrderLineId], dbConnection)).get(sellOrderLineId) ?? 0;
}

// The delivered quantities must include the Albarán lines just written. The Líneas de pedido must come from
// getSellOrderLineForUpdate or lockSellOrderLines, so changes made at the same time are written one after the other
export async function updateSellOrderLinesPendingQuantity(
  sellOrderLines: Array<{ id: number; pendingQuantity: number; quantity: number }>,
  deliveredQuantities: Map<number, number>,
  tx: TDatabase,
): Promise<void> {
  const changes = sellOrderLines.flatMap(({ id, pendingQuantity, quantity }) => {
    const newPendingQuantity = getPendingQuantity(quantity, deliveredQuantities.get(id) ?? 0);
    return newPendingQuantity === pendingQuantity ? [] : [{ id, pendingQuantity: newPendingQuantity }];
  });
  if (changes.length === 0) return;
  await tx
    .update(dbTableSellOrderLine)
    .set({ pendingQuantity: sql`changes.pending_quantity` })
    .from(
      sql`(values ${sql.join(
        changes.map((change) => sql`(${change.id}::integer, ${change.pendingQuantity}::integer)`),
        sql`, `,
      )}) as changes(id, pending_quantity)`,
    )
    .where(sql`${dbTableSellOrderLine.id} = changes.id`);
}

export async function updateSellOrderLinePendingQuantity(
  sellOrderLine: { id: number; pendingQuantity: number; quantity: number },
  deliveredQuantity: number,
  tx: TDatabase,
): Promise<void> {
  await updateSellOrderLinesPendingQuantity([sellOrderLine], new Map([[sellOrderLine.id, deliveredQuantity]]), tx);
}

interface GetDeliveryNoteLineProps {
  id: number;
}

export async function getDeliveryNoteLine(
  { id }: GetDeliveryNoteLineProps,
  dbConnection: TDatabase = db,
): Promise<BaseDeliveryNoteLine | undefined> {
  return dbConnection.query.dbTableDeliveryNoteLine.findFirst({ where: { id } });
}

export async function getDeliveryNoteLinesByDeliveryNoteId(
  deliveryNoteId: number,
  dbConnection: TDatabase = db,
): Promise<Array<BaseDeliveryNoteLine>> {
  return dbConnection.query.dbTableDeliveryNoteLine.findMany({
    where: { deliveryNoteId },
  });
}
