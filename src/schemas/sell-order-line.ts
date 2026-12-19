import { z } from "zod";

import {
  nonZeroQuantitySchema,
  nullableIdSchema,
  priceSchema,
  quantitySchema,
  requiredIdSchema,
  stringSchema,
  tableStateSchema,
  nullableDateSchema,
} from "@/schemas";

const baseSellOrderLineSchema = z.object({
  notes: stringSchema({ nullable: true }),
  partPrice: priceSchema.nullable().transform((partPrice) => (partPrice === "" ? null : partPrice)),
  quantity: nonZeroQuantitySchema,
  requestedDeliveryDate: nullableDateSchema,
});

// The form validates each kind of Línea with its own schema, because an error on a field it hides would block it
export const createPartSellOrderLineSchema = baseSellOrderLineSchema.extend({
  description: z.null(),
  partReferenceId: requiredIdSchema,
  sellOrderId: requiredIdSchema,
});

export const createCustomSellOrderLineSchema = baseSellOrderLineSchema.extend({
  description: stringSchema({ nullable: false }),
  partReferenceId: z.null(),
  sellOrderId: requiredIdSchema,
});

export const createSellOrderLineSchema = z.union([createPartSellOrderLineSchema, createCustomSellOrderLineSchema]);
export type TCreateSellOrderLine = z.infer<typeof createSellOrderLineSchema>;

// A cell edit only sends the field it changed, so a stale copy of the others can not overwrite them. The pending
// quantity is not edited: the server keeps it in step with the quantity and the Albaranes
export const updateSellOrderLineSchema = baseSellOrderLineSchema.partial().extend({ id: requiredIdSchema });

export const sellOrderLineSchema = baseSellOrderLineSchema.extend({
  id: requiredIdSchema,
  pendingQuantity: quantitySchema,
  description: z.string().nullable(),
  partReferenceId: nullableIdSchema,
  sellOrderId: requiredIdSchema,
  deletedAt: nullableDateSchema,
});
export type TSellOrderLine = z.infer<typeof sellOrderLineSchema>;

export enum SellOrderLineStatus {
  Completed = "COMPLETED",
  Deleted = "DELETED",
  InProduction = "IN_PRODUCTION",
  InTreatment = "IN_TREATMENT",
  Pending = "PENDING",
  PendingTreatment = "PENDING_TREATMENT",
  ProductionFinished = "PRODUCTION_FINISHED",
  ProductionPending = "PRODUCTION_PENDING",
  SellOrderDeleted = "SELL_ORDER_DELETED",
}
const sellOrderLineStatusSchema = z.enum(SellOrderLineStatus);

const sellOrderLineFiltersSchema = z.array(
  z.discriminatedUnion("id", [
    z.object({ id: z.literal("clientId"), value: z.number().nullable() }),
    z.object({ id: z.literal("clientName"), value: z.string().nullable() }),
    z.object({ id: z.literal("statuses"), value: z.array(sellOrderLineStatusSchema).nullable() }),
  ]),
);

const tableSellOrderLineStateSchema = tableStateSchema({ filtersSchema: sellOrderLineFiltersSchema });
export type TTableSellOrderLineState = z.infer<typeof tableSellOrderLineStateSchema>;

export enum PendingSellOrderLineFilter {
  Description = "description",
  Reference = "reference",
  SellOrder = "clientReference",
}

const pendingSellOrderLineFiltersSchema = z.array(
  z.discriminatedUnion("id", [
    z.object({ id: z.literal(PendingSellOrderLineFilter.Description), value: z.string().nullable() }),
    z.object({ id: z.literal(PendingSellOrderLineFilter.Reference), value: z.string().nullable() }),
    z.object({ id: z.literal(PendingSellOrderLineFilter.SellOrder), value: z.string().nullable() }),
  ]),
);

export const tablePendingSellOrderLineStateSchema = tableStateSchema({
  filtersSchema: pendingSellOrderLineFiltersSchema,
});
export type TTablePendingSellOrderLineState = z.infer<typeof tablePendingSellOrderLineStateSchema>;
