import { z } from "zod";

import {
  nameFiltersSchema,
  nonNegativeQuantitySchema,
  nonZeroQuantitySchema,
  nullableIdSchema,
  positiveQuantitySchema,
  priceSchema,
  requiredIdSchema,
  tableStateSchema,
  stringSchema,
  vatPercentageSchema,
} from "@/schemas";
import { tagLabelSizeSchema } from "@/schemas/printer";

const baseDeliveryNoteLineSchema = z.object({
  description: stringSchema({ nullable: false }),
  quantity: nonZeroQuantitySchema,
});

export const deliveryNoteLineSchema = baseDeliveryNoteLineSchema.extend({
  id: requiredIdSchema,
  deliveryNoteId: requiredIdSchema,
  partReferenceId: nullableIdSchema,
  sellOrderLineId: nullableIdSchema,
  unitPrice: priceSchema.nullable(),
  vatPercentage: vatPercentageSchema,
});

const baseCreateDeliveryNoteLineSchema = baseDeliveryNoteLineSchema.extend({
  deliveryNoteId: requiredIdSchema,
  unitPrice: priceSchema.nullable().transform((unitPrice) => (unitPrice === "" ? null : unitPrice)),
});

// The form validates each kind of Línea with its own schema, because an error on a field it hides would block it
export const createPartDeliveryNoteLineSchema = baseCreateDeliveryNoteLineSchema.extend({
  partReferenceId: requiredIdSchema,
});

export const createCustomDeliveryNoteLineSchema = baseCreateDeliveryNoteLineSchema.extend({
  partReferenceId: z.null(),
});

export const createDeliveryNoteLineSchema = z.union([
  createPartDeliveryNoteLineSchema,
  createCustomDeliveryNoteLineSchema,
]);
export type TCreateDeliveryNoteLine = z.infer<typeof createDeliveryNoteLineSchema>;

// Only the quantity cell of a Línea is edited, and an edit only sends the field it changed
export const updateDeliveryNoteLineSchema = baseDeliveryNoteLineSchema
  .pick({ quantity: true })
  .partial()
  .extend({ id: requiredIdSchema });

export const updateDeliveryNoteLinePriceSchema = z.object({
  id: requiredIdSchema,
  unitPrice: stringSchema({ nullable: false }).pipe(priceSchema),
});
export type TUpdateDeliveryNoteLinePrice = z.infer<typeof updateDeliveryNoteLinePriceSchema>;

const tagGroupSchema = z.object({
  partQuantity: positiveQuantitySchema,
  tagQuantity: positiveQuantitySchema,
});
const deliveryNoteTagGroupSchema = z.array(tagGroupSchema);

// The staged lines of a part also say how many units of each Pedido every tag holds
const sellOrderTagGroupSchema = tagGroupSchema.extend({
  sellOrders: z.array(z.object({ id: requiredIdSchema, quantity: nonNegativeQuantitySchema })).nonempty(),
});
export type TDeliveryNoteLineTagGroup = Array<
  z.infer<typeof tagGroupSchema> & Partial<Pick<z.infer<typeof sellOrderTagGroupSchema>, "sellOrders">>
>;

const basePrintPartTagSchema = z.object({
  labelSize: tagLabelSizeSchema,
  // Only of the dialog, declared because the form validates its values with this schema
  mergeSellOrders: z.boolean().optional(),
  tagGroups: deliveryNoteTagGroupSchema,
});

// A bare z.undefined() also demands that the key is present, and JSON drops keys explicitly set to
// undefined on the way to the server, so the excluded field has to allow an absent key as well.
const excludedSourceSchema = z
  .undefined("Solo se puede indicar una línea de Albarán o líneas de Pedido de venta")
  .optional();

// The staged lines of a part, in the order their units fill the tags
const printTagPartSellOrderLinesSchema = z
  .array(z.object({ id: requiredIdSchema, quantity: positiveQuantitySchema }))
  .nonempty()
  .refine(
    (lines) => new Set(lines.map((line) => line.id)).size === lines.length,
    "Una línea de Pedido de venta no se puede indicar más de una vez",
  );
export type TPrintTagPartSellOrderLines = z.infer<typeof printTagPartSellOrderLinesSchema>;

export const printTagPartSchema = z.union([
  basePrintPartTagSchema.extend({
    deliveryNoteLineId: requiredIdSchema,
    sellOrderLines: excludedSourceSchema,
  }),
  basePrintPartTagSchema.extend({
    deliveryNoteLineId: excludedSourceSchema,
    sellOrderLines: printTagPartSellOrderLinesSchema,
    tagGroups: z.array(sellOrderTagGroupSchema),
  }),
]);
export type TPrintTagPart = z.infer<typeof printTagPartSchema>;

export const tableRawMaterialStateSchema = tableStateSchema({ filtersSchema: nameFiltersSchema });
export type TTableRawMaterialState = z.infer<typeof tableRawMaterialStateSchema>;
