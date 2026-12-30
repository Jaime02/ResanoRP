import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

import type { TDatabase } from "@/db";
import {
  dbTableClient,
  dbTableDeliveryMethod,
  dbTablePart,
  dbTablePartReference,
  dbTablePaymentMethod,
  dbTableSellOrder,
} from "@/db/schema";
import { DELETED_CLIENT_NOT_ASSIGNABLE_MESSAGE } from "@/messages/client";
import { DELETED_DELIVERY_METHOD_NOT_ASSIGNABLE_MESSAGE } from "@/messages/delivery-method";
import { PART_DELETED_TOOLTIP_MESSAGE, PART_REFERENCE_DELETED_TOOLTIP_MESSAGE } from "@/messages/part";
import { DELETED_PAYMENT_METHOD_NOT_ASSIGNABLE_MESSAGE } from "@/messages/payment-method";
import { DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE } from "@/messages/sell-order";

const LINKABLE = {
  client: { table: dbTableClient, message: DELETED_CLIENT_NOT_ASSIGNABLE_MESSAGE },
  deliveryMethod: { table: dbTableDeliveryMethod, message: DELETED_DELIVERY_METHOD_NOT_ASSIGNABLE_MESSAGE },
  part: { table: dbTablePart, message: PART_DELETED_TOOLTIP_MESSAGE },
  partReference: { table: dbTablePartReference, message: PART_REFERENCE_DELETED_TOOLTIP_MESSAGE },
  paymentMethod: { table: dbTablePaymentMethod, message: DELETED_PAYMENT_METHOD_NOT_ASSIGNABLE_MESSAGE },
  sellOrder: { table: dbTableSellOrder, message: DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE },
};

type TLinks = Partial<Record<keyof typeof LINKABLE, number | null>>;

// Locked, so none of them can be deleted while it is being linked. A link the record already has is kept
export async function assertNotDeletedLinks(links: TLinks, tx: TDatabase, previous: TLinks = {}) {
  for (const [name, id] of Object.entries(links) as Array<[keyof typeof LINKABLE, number | null | undefined]>) {
    if (typeof id !== "number" || id === previous[name]) continue;
    const { table, message } = LINKABLE[name];
    const records = await tx.select({ deletedAt: table.deletedAt }).from(table).where(eq(table.id, id)).for("share");
    if (records.some(({ deletedAt }) => deletedAt !== null)) throw new TRPCError({ code: "BAD_REQUEST", message });
  }
}
