import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { AdvisoryLock, takeAdvisoryLock } from "@/db/functions/advisory-lock";
import { getClientById } from "@/db/functions/client";
import { getCoatingById } from "@/db/functions/coating";
import { removeProductionOrdersFromMachines } from "@/db/functions/machine-production-order-queue";
import { MATERIAL_LOT_IN_STOCK_CONDITION } from "@/db/functions/material";
import { getPartById } from "@/db/functions/part";
import { getPartReferenceById, getPartReferencesByPartId } from "@/db/functions/part-reference";
import { getProductionOrderById } from "@/db/functions/production-order";
import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import {
  dbTableMachine,
  dbTableMachineProductionOrderQueue,
  dbTableMaterial,
  dbTableMaterialLot,
  dbTableMaterialLotMovement,
  dbTablePartMaterial,
  dbTableProductionOrder,
  dbTableRawMaterial,
} from "@/db/schema";
import { printTagPart } from "@/files/part-tag";
import { handleMutationError } from "@/lib/handlers";
import { getPartTagName, getTagSellOrder, PartTagSource } from "@/lib/part-tag";
import { PRODUCTION_ORDER_NOT_FOUND_MESSAGE, SELL_ORDER_LINE_NOT_OF_PART_MESSAGE } from "@/messages/production-order";
import { requiredIdObjectSchema } from "@/schemas";
import { tagPrintIdSchema } from "@/schemas/printer";
import {
  createProductionOrderSchema,
  printTagPartProductionSchema,
  updateProductionOrderSchema,
} from "@/schemas/production-order";
import { router, adminProcedure, procedure } from "@/trpc";
import type { BasePartReference } from "@/types/part-reference";

async function assertSellOrderLineCanBeProduced(sellOrderLineId: number, partId: number, tx: TDatabase) {
  const sellOrderLine = await getSellOrderLineById(sellOrderLineId, tx);
  if (!sellOrderLine) {
    throw new TRPCError({ code: "NOT_FOUND", message: `Línea de pedido de venta ${sellOrderLineId} no encontrada` });
  }
  if (sellOrderLine.deletedAt !== null) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `La Línea de pedido de venta ${sellOrderLineId} está eliminada`,
    });
  }
  if (sellOrderLine.quantity < 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `La Línea de pedido de venta ${sellOrderLineId} es una devolución`,
    });
  }
  const sellOrder = await getSellOrderById(sellOrderLine.sellOrderId, tx);
  if (sellOrder?.deletedAt != null) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `El Pedido de venta de la Línea ${sellOrderLineId} está eliminado`,
    });
  }
  const partReference =
    sellOrderLine.partReferenceId !== null ? await getPartReferenceById(sellOrderLine.partReferenceId, tx) : undefined;
  if (partReference?.partId !== partId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: SELL_ORDER_LINE_NOT_OF_PART_MESSAGE(sellOrderLineId, partId),
    });
  }
}

// The Lotes with stock of the active Materiales of the Artículo, the ones its Orden de producción could take from
async function getPickableMaterialLotIds(partId: number, tx: TDatabase) {
  const materialLots = await tx
    .select({ id: dbTableMaterialLot.id })
    .from(dbTableMaterialLot)
    .innerJoin(dbTablePartMaterial, eq(dbTablePartMaterial.materialId, dbTableMaterialLot.materialId))
    .innerJoin(dbTableMaterial, eq(dbTableMaterial.id, dbTableMaterialLot.materialId))
    .innerJoin(dbTableRawMaterial, eq(dbTableRawMaterial.id, dbTableMaterial.rawMaterialId))
    .leftJoin(dbTableMaterialLotMovement, eq(dbTableMaterialLotMovement.materialLotId, dbTableMaterialLot.id))
    .where(
      and(
        eq(dbTablePartMaterial.partId, partId),
        isNull(dbTableMaterial.deletedAt),
        isNull(dbTableRawMaterial.deletedAt),
      ),
    )
    .groupBy(dbTableMaterialLot.id)
    .having(MATERIAL_LOT_IN_STOCK_CONDITION)
    .orderBy(dbTableMaterialLot.id);
  return materialLots.map(({ id }) => id);
}

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableProductionOrder, dbTableMaterialLotMovement] })
    .input(createProductionOrderSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const part = await getPartById(input.partId, tx);
          if (!part) {
            throw new TRPCError({ code: "NOT_FOUND", message: `Artículo con ID ${input.partId} no encontrado` });
          }
          if (part.deletedAt !== null) {
            throw new TRPCError({ code: "BAD_REQUEST", message: `El Artículo "${part.description}" está eliminado` });
          }
          if (input.sellOrderLineId !== null) {
            await assertSellOrderLineCanBeProduced(input.sellOrderLineId, input.partId, tx);
          }
          const newProductionOrder = (
            await tx
              .insert(dbTableProductionOrder)
              .values({ ...input, createdAt: new Date() })
              .returning()
          ).at(0);

          if (!newProductionOrder) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Error al crear la Orden de producción",
            });
          }
          // Every Colada it could use is recorded without taking stock, and the users remove the ones it did not use
          const materialLotIds = await getPickableMaterialLotIds(newProductionOrder.partId, tx);
          if (materialLotIds.length > 0) {
            await tx.insert(dbTableMaterialLotMovement).values(
              materialLotIds.map((materialLotId) => ({
                date: newProductionOrder.createdAt,
                materialLotId,
                productionOrderId: newProductionOrder.id,
                quantity: 0,
              })),
            );
          }
          return { item: newProductionOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  update: procedure
    .meta({ writes: [dbTableProductionOrder] })
    .input(updateProductionOrderSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const updatedProductionOrder = (
            await tx
              .update(dbTableProductionOrder)
              .set(input)
              .where(and(eq(dbTableProductionOrder.id, input.id), isNull(dbTableProductionOrder.deletedAt)))
              .returning()
          ).at(0);
          if (!updatedProductionOrder) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(input.id),
            });
          }
          return { item: updatedProductionOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  delete: procedure
    .meta({ writes: [dbTableMachine, dbTableMachineProductionOrderQueue, dbTableProductionOrder] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await takeAdvisoryLock(tx, AdvisoryLock.MachineQueue);
          const deletedProductionOrder = (
            await tx
              .update(dbTableProductionOrder)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTableProductionOrder.id, input.id), isNull(dbTableProductionOrder.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedProductionOrder) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(input.id),
            });
          }
          await removeProductionOrdersFromMachines([deletedProductionOrder.id], tx);
          return { item: deletedProductionOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: procedure
    .meta({ writes: [dbTableProductionOrder] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredProductionOrder = (
            await tx
              .update(dbTableProductionOrder)
              .set({ deletedAt: null })
              .where(and(eq(dbTableProductionOrder.id, input.id), isNotNull(dbTableProductionOrder.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredProductionOrder) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Orden de producción con ID ${input.id} no encontrada o no eliminada`,
            });
          }
          return { item: restoredProductionOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  printTag: procedure
    .meta({ writes: [] })
    .input(printTagPartProductionSchema.and(tagPrintIdSchema))
    .mutation(async ({ input }) => {
      const productionOrder = await getProductionOrderById(input.productionOrderId);
      if (!productionOrder) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: PRODUCTION_ORDER_NOT_FOUND_MESSAGE(input.productionOrderId),
        });
      }

      const part = await getPartById(productionOrder.partId);
      if (!part) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `Artículo con ID ${productionOrder.partId} no encontrado`,
        });
      }

      const sellOrderLine =
        productionOrder.sellOrderLineId !== null
          ? await getSellOrderLineById(productionOrder.sellOrderLineId)
          : undefined;
      const sellOrder = sellOrderLine !== undefined ? await getSellOrderById(sellOrderLine.sellOrderId) : undefined;
      let partReference: BasePartReference | undefined;
      if (sellOrderLine?.partReferenceId != null) {
        partReference = await getPartReferenceById(sellOrderLine.partReferenceId);
      } else {
        // Without a Pedido de venta the Referencia is only unambiguous when the Artículo has a single one
        const partReferences = await getPartReferencesByPartId(part.id);
        partReference = partReferences.length === 1 ? partReferences[0] : undefined;
      }

      const coating = part.coatingId !== null ? await getCoatingById(part.coatingId) : undefined;
      // Without a Pedido de venta, the Cliente is the one of the Referencia, if it has one
      const clientId = sellOrder?.clientId ?? partReference?.clientId;
      const client = clientId != null ? await getClientById(clientId) : undefined;

      await printTagPart({
        clientName: client?.name,
        coatingName: coating?.name,
        partDescription: part.description,
        reference: partReference?.reference,
        sellOrders:
          sellOrder !== undefined
            ? [getTagSellOrder(sellOrder, sellOrderLine?.requestedDeliveryDate ?? null, Infinity)]
            : [],
        labelSize: input.labelSize,
        tagGroups: [{ partQuantity: input.partQuantity, tagQuantity: 1 }],
        tagName: getPartTagName(PartTagSource.ProductionOrder, productionOrder.id, input.printId),
      });
    }),
});
