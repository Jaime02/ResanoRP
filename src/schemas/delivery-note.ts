import { z } from "zod";

import {
  nullableIdSchema,
  nonZeroQuantitySchema,
  quantitySchema,
  requiredDateSchema,
  requiredIdSchema,
  tableStateSchema,
  nullableDateSchema,
} from "@/schemas";

const baseDeliveryNoteSchema = z.object({
  deliveryDate: requiredDateSchema,
  deliveryMethodId: nullableIdSchema,
});
const deliveryNoteCreateFieldsSchema = z.object({
  clientId: requiredIdSchema,
});
const deliveryNoteUpdateFieldsSchema = z.object({
  id: requiredIdSchema,
});

export const deliveryNoteSchema = baseDeliveryNoteSchema
  .extend(deliveryNoteUpdateFieldsSchema.shape)
  .extend(deliveryNoteCreateFieldsSchema.shape)
  .extend({
    deliveryDate: nullableDateSchema,
    invoiceId: nullableIdSchema,
    createdAt: z.coerce.date(),
  });

export const createDeliveryNoteSchema = baseDeliveryNoteSchema.extend(deliveryNoteCreateFieldsSchema.shape);
export type TCreateDeliveryNote = z.infer<typeof createDeliveryNoteSchema>;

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

export const createDeliveryNoteWithLinesSchema = z.object({
  clientId: requiredIdSchema,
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
