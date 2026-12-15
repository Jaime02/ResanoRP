import { z } from "zod";

import { endOfAppDay } from "@/lib/dates";
import { DELIVERY_DATE_IN_FUTURE_MESSAGE } from "@/messages/delivery-note";
import {
  nullableIdSchema,
  nonZeroQuantitySchema,
  optionalIdSchema,
  quantitySchema,
  requiredDateSchema,
  requiredIdSchema,
  tableStateSchema,
} from "@/schemas";

const baseDeliveryNoteSchema = z.object({
  deliveryDate: requiredDateSchema,
  deliveryMethodId: nullableIdSchema,
});
// A later Albarán must not be dated before it, so a date after today would block the ones created until then
export const newDeliveryDateSchema = requiredDateSchema.refine((date) => date <= endOfAppDay(new Date()), {
  error: DELIVERY_DATE_IN_FUTURE_MESSAGE,
});
// The id is only sent to fill a gap of the numbering, otherwise the Albarán takes the next number
const deliveryNoteCreateFieldsSchema = z.object({
  clientId: requiredIdSchema,
  id: optionalIdSchema,
});
const deliveryNoteUpdateFieldsSchema = z.object({
  id: requiredIdSchema,
});

export const deliveryNoteSchema = baseDeliveryNoteSchema
  .extend(deliveryNoteCreateFieldsSchema.shape)
  .extend(deliveryNoteUpdateFieldsSchema.shape)
  .extend({
    deliveryDate: requiredDateSchema,
    invoiceId: nullableIdSchema,
    createdAt: z.coerce.date(),
  });

export const createDeliveryNoteSchema = baseDeliveryNoteSchema
  .extend(deliveryNoteCreateFieldsSchema.shape)
  .extend({ deliveryDate: newDeliveryDateSchema });
export type TCreateDeliveryNote = z.infer<typeof createDeliveryNoteSchema>;

// The server checks a new day, as only it knows whether the day changed
export const updateDeliveryNoteSchema = baseDeliveryNoteSchema.extend(deliveryNoteUpdateFieldsSchema.shape);
export type TUpdateDeliveryNote = z.infer<typeof updateDeliveryNoteSchema>;

const createDeliveryNoteLineSchema = z.object({
  id: requiredIdSchema,
  quantity: nonZeroQuantitySchema,
});

// Lowering the total of a part staged from several Pedidos leaves the latest of its lines at 0, which are not delivered
const stagedSellOrderLinesSchema = z
  .array(createDeliveryNoteLineSchema.extend({ quantity: quantitySchema }))
  .transform((lines) => lines.filter((line) => line.quantity !== 0))
  .pipe(z.array(createDeliveryNoteLineSchema).nonempty());
export type TStagedSellOrderLine = z.infer<typeof createDeliveryNoteLineSchema>;

export const createDeliveryNoteWithLinesSchema = deliveryNoteCreateFieldsSchema.extend({
  deliveryMethodId: nullableIdSchema,
  stagedSellOrderLines: stagedSellOrderLinesSchema,
});
export type TCreateDeliveryNoteWithLines = z.infer<typeof createDeliveryNoteWithLinesSchema>;

export const appendLinesToDeliveryNoteSchema = z.object({
  deliveryNoteId: requiredIdSchema,
  stagedSellOrderLines: stagedSellOrderLinesSchema,
});
export type TAppendLinesToDeliveryNote = z.infer<typeof appendLinesToDeliveryNoteSchema>;

export const printDeliveryNoteSchema = z.object({
  copies: z.number().int().positive().max(2).default(1),
  id: requiredIdSchema,
  withPrices: z.boolean(),
});

const deliveryNoteFiltersSchema = z.array(
  z.discriminatedUnion("id", [
    z.object({ id: z.literal("clientId"), value: z.number().nullable() }),
    z.object({ id: z.literal("id"), value: z.number().nullable() }),
    z.object({ id: z.literal("partId"), value: z.number().nullable() }),
  ]),
);
export type TDeliveryNoteFilters = z.infer<typeof deliveryNoteFiltersSchema>;

// A Línea is added from the edit dialog, so without an Albarán to edit the param would open its dialog on the next edit
export function dropOrphanCreateDeliveryNoteLine<
  TSearch extends { createDeliveryNoteLine?: boolean; editDeliveryNoteId?: number },
>(search: TSearch) {
  return search.editDeliveryNoteId === undefined ? { ...search, createDeliveryNoteLine: undefined } : search;
}

export const tableDeliveryNoteStateSchema = tableStateSchema({
  filtersSchema: deliveryNoteFiltersSchema,
});
export type TTableDeliveryNoteState = z.infer<typeof tableDeliveryNoteStateSchema>;
