import { TRPCError } from "@trpc/server";
import { asc, eq, inArray } from "drizzle-orm";

import { dbGetProductionOrderStatus } from "@/db/functions/production-order";
import { dbTableProductionOrder, dbTableTreatmentReception, dbTableTreatmentShipment } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { translatedEnums } from "@/lib/translations";
import { PART_NOT_FOUND_MESSAGE } from "@/messages/part";
import { PRODUCTION_ORDER_NOT_FOUND_MESSAGE } from "@/messages/production-order";
import {
  DELETED_PART_NOT_SENDABLE_MESSAGE,
  PART_WITHOUT_COATING_MESSAGE,
  PRODUCTION_ORDER_NOT_SENDABLE_MESSAGE,
  PRODUCTION_ORDER_PART_WITHOUT_COATING_MESSAGE,
  SHIPMENT_PENDING_QUANTITY_EXCEEDED_MESSAGE,
  SHIPMENT_WITH_RECEPTIONS_MESSAGE,
  TREATMENT_RECEPTION_NOT_FOUND_MESSAGE,
  TREATMENT_SHIPMENT_NOT_FOUND_MESSAGE,
} from "@/messages/treatment";
import { requiredIdObjectSchema } from "@/schemas";
import { ProductionOrderStatus } from "@/schemas/production-order";
import { receiveTreatmentSchema, sendPartTreatmentSchema, sendTreatmentSchema } from "@/schemas/treatment";
import { procedure, router } from "@/trpc";

const DELETED_STATUSES = [
  ProductionOrderStatus.Deleted,
  ProductionOrderStatus.SellOrderDeleted,
  ProductionOrderStatus.SellOrderLineDeleted,
];

export default router({
  send: procedure
    .meta({ writes: [dbTableProductionOrder, dbTableTreatmentShipment] })
    .input(sendTreatmentSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const productionOrders = await tx.query.dbTableProductionOrder.findMany({
            where: { id: { in: input.map((item) => item.productionOrderId) } },
            with: { part: true },
          });

          for (const item of input) {
            const productionOrder = productionOrders.find(({ id }) => id === item.productionOrderId);
            if (!productionOrder) {
              throw new TRPCError({
                code: "NOT_FOUND",
                message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(item.productionOrderId),
              });
            }
            if (productionOrder.part.deletedAt !== null) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: DELETED_PART_NOT_SENDABLE_MESSAGE(productionOrder.part.description),
              });
            }
            if (productionOrder.part.coatingId === null) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: PRODUCTION_ORDER_PART_WITHOUT_COATING_MESSAGE(productionOrder.id),
              });
            }
            const status = await dbGetProductionOrderStatus(productionOrder, tx);
            if (DELETED_STATUSES.includes(status)) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: PRODUCTION_ORDER_NOT_SENDABLE_MESSAGE(
                  productionOrder.id,
                  translatedEnums.ProductionOrderStatus[status],
                ),
              });
            }
          }

          const sentAt = new Date();
          const treatmentShipments = await tx
            .insert(dbTableTreatmentShipment)
            .values(
              input.map((item) => ({
                ...item,
                partId: productionOrders.find(({ id }) => id === item.productionOrderId)!.partId,
                sentAt,
              })),
            )
            .returning();
          return { item: { treatmentShipments } };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  sendPart: procedure
    .meta({ writes: [dbTableTreatmentShipment] })
    .input(sendPartTreatmentSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const part = await tx.query.dbTablePart.findFirst({ where: { id: input.partId } });
          if (!part) {
            throw new TRPCError({ code: "NOT_FOUND", message: PART_NOT_FOUND_MESSAGE(input.partId) });
          }
          if (part.deletedAt !== null) {
            throw new TRPCError({ code: "BAD_REQUEST", message: DELETED_PART_NOT_SENDABLE_MESSAGE(part.description) });
          }
          if (part.coatingId === null) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: PART_WITHOUT_COATING_MESSAGE(part.description),
            });
          }
          const [treatmentShipment] = await tx
            .insert(dbTableTreatmentShipment)
            .values({ ...input, sentAt: new Date() })
            .returning();
          return { item: treatmentShipment };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  receive: procedure
    .meta({ writes: [dbTableTreatmentReception, dbTableTreatmentShipment] })
    .input(receiveTreatmentSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const treatmentShipments = await tx
            .select()
            .from(dbTableTreatmentShipment)
            .where(
              inArray(
                dbTableTreatmentShipment.id,
                input.map((item) => item.treatmentShipmentId),
              ),
            )
            .orderBy(asc(dbTableTreatmentShipment.id))
            .for("update");

          for (const item of input) {
            const treatmentShipment = treatmentShipments.find(({ id }) => id === item.treatmentShipmentId);
            if (!treatmentShipment) {
              throw new TRPCError({
                code: "NOT_FOUND",
                message: TREATMENT_SHIPMENT_NOT_FOUND_MESSAGE(item.treatmentShipmentId),
              });
            }
            const pendingQuantity = treatmentShipment.quantity - treatmentShipment.totalReceivedQuantity;
            if (item.quantity > pendingQuantity) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: SHIPMENT_PENDING_QUANTITY_EXCEEDED_MESSAGE(treatmentShipment.id, pendingQuantity),
              });
            }
          }

          const receivedAt = new Date();
          const treatmentReceptions = await tx
            .insert(dbTableTreatmentReception)
            .values(input.map((item) => ({ ...item, receivedAt })))
            .returning();
          return { item: { treatmentReceptions } };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  deleteShipment: procedure
    .meta({ writes: [dbTableProductionOrder, dbTableTreatmentShipment] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const reception = await tx.query.dbTableTreatmentReception.findFirst({
            where: { treatmentShipmentId: input.id },
          });
          if (reception) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: SHIPMENT_WITH_RECEPTIONS_MESSAGE,
            });
          }
          const deletedShipment = (
            await tx.delete(dbTableTreatmentShipment).where(eq(dbTableTreatmentShipment.id, input.id)).returning()
          ).at(0);
          if (!deletedShipment) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: TREATMENT_SHIPMENT_NOT_FOUND_MESSAGE(input.id),
            });
          }
          return { item: deletedShipment };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  deleteReception: procedure
    .meta({ writes: [dbTableTreatmentReception, dbTableTreatmentShipment] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedReception = (
            await tx.delete(dbTableTreatmentReception).where(eq(dbTableTreatmentReception.id, input.id)).returning()
          ).at(0);
          if (!deletedReception) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: TREATMENT_RECEPTION_NOT_FOUND_MESSAGE(input.id),
            });
          }
          return { item: deletedReception };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
