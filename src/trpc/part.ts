import fs from "node:fs";
import path from "node:path";

import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { AdvisoryLock, takeAdvisoryLock } from "@/db/functions/advisory-lock";
import { getClientById } from "@/db/functions/client";
import { assertCoatingIsNotDeleted, getCoatingById, lockCoating } from "@/db/functions/coating";
import { getDeliveryNote } from "@/db/functions/delivery-note";
import { getDeliveryNoteLine } from "@/db/functions/delivery-note-line";
import { assertMaterialIsActive } from "@/db/functions/material";
import { getActivePartSetsUsingPart, getDeletedComponentsOfPart, getPartById } from "@/db/functions/part";
import { getPartsForCopy } from "@/db/functions/part-copy";
import { getPartReferenceById } from "@/db/functions/part-reference";
import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import { getCaller } from "@/db/functions/user";
import {
  dbTableBlueprint,
  dbTablePart,
  dbTablePartMaterial,
  dbTablePartPrice,
  dbTablePartReference,
  dbTableProductionOrder,
} from "@/db/schema";
import { archiveBlueprintFiles } from "@/files/blueprint";
import { removeOnRollback } from "@/files/functions";
import { printTagPart } from "@/files/part-tag";
import { printTrace } from "@/files/printer/common";
import { handleMutationError } from "@/lib/handlers";
import { getPartTagName, getTagSellOrder, PartTagSource } from "@/lib/part-tag";
import type { TTagSellOrder } from "@/lib/part-tag";
import logger from "@/logging/logger";
import { LogMessages } from "@/logging/types";
import {
  PART_IN_ACTIVE_SETS_ERROR_MESSAGE,
  PART_NOT_FOUND_MESSAGE,
  PART_SET_HOLDS_DELETED_PARTS_ERROR_MESSAGE,
  TAG_DELIVERY_NOTE_LINE_NOT_FOUND_MESSAGE,
  TAG_MIXED_CLIENTS_ERROR_MESSAGE,
  TAG_MIXED_PARTS_ERROR_MESSAGE,
  TAG_SELL_ORDER_LINE_NOT_FOUND_MESSAGE,
  TAG_SPLIT_MISMATCH_ERROR_MESSAGE,
  TAG_UNKNOWN_SELL_ORDER_ERROR_MESSAGE,
} from "@/messages/part";
import { requiredIdObjectSchema } from "@/schemas";
import { printTagPartSchema } from "@/schemas/delivery-note-line";
import { createPartFormDataSchema, tablePartStateSchema, updatePartSchema } from "@/schemas/part";
import { tagPrintIdSchema } from "@/schemas/printer";
import { sanitizePath } from "@/schemas/utils";
import { router, adminProcedure, procedure } from "@/trpc";
import { createBlueprint } from "@/trpc/blueprint";
import type { BaseCoating } from "@/types/coating";
import type { BasePart } from "@/types/part";
import type { BasePartReference } from "@/types/part-reference";

function createPartFolder(part: { id: number; description: string }, createdPaths: Array<string>) {
  const partFolder = path.join(
    process.env.BLUEPRINT_ROOT_PATH!,
    sanitizePath(part.description) !== null ? `${part.id} - ${sanitizePath(part.description)}` : `${part.id}`,
  );
  fs.mkdirSync(partFolder);
  createdPaths.push(partFolder);
}

export default router({
  copy: procedure
    .meta({ writes: [] })
    .input(tablePartStateSchema.pick({ filters: true }))
    .query(async ({ ctx, input }) => getPartsForCopy(input, ctx.db)),
  createWithPartReference: adminProcedure
    .meta({ writes: [dbTableBlueprint, dbTablePart, dbTablePartMaterial, dbTablePartPrice, dbTablePartReference] })
    .input(createPartFormDataSchema)
    .mutation(async ({ ctx, input }) =>
      removeOnRollback(async (createdPaths) =>
        ctx.db.transaction(async (tx) => {
          try {
            const { blueprint, fileName, clientDescription, clientId, reference, materialIds, prices, ...partData } =
              input;
            if (partData.coatingId !== null) {
              assertCoatingIsNotDeleted(await lockCoating(partData.coatingId, tx));
            }
            const newPart = (await tx.insert(dbTablePart).values(partData).returning()).at(0);
            if (!newPart) {
              throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Error al crear el Artículo" });
            }
            const newPartReference = (
              await tx
                .insert(dbTablePartReference)
                .values({ clientDescription, clientId, partId: newPart.id, reference })
                .returning()
            ).at(0);
            if (!newPartReference) {
              throw new TRPCError({
                code: "INTERNAL_SERVER_ERROR",
                message: "Error al crear la Referencia del Artículo",
              });
            }
            for (const materialId of materialIds) {
              await assertMaterialIsActive(materialId, tx);
            }
            if (materialIds.length > 0) {
              await tx
                .insert(dbTablePartMaterial)
                .values(materialIds.map((materialId) => ({ materialId, partId: newPart.id })));
            }
            if (prices.length > 0) {
              await tx.insert(dbTablePartPrice).values(prices.map((price) => ({ ...price, partId: newPart.id })));
            }
            createPartFolder(newPart, createdPaths);
            if (blueprint != null && fileName !== undefined) {
              await createBlueprint(tx, { blueprint, fileName, partId: newPart.id }, createdPaths);
            }
            return { item: newPart };
          } catch (error) {
            handleMutationError({ error });
          }
        }),
      ),
    ),
  update: adminProcedure
    .meta({ writes: [dbTablePart, dbTableProductionOrder] })
    .input(updatePartSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const coating = input.coatingId == null ? null : await lockCoating(input.coatingId, tx);
          const updatedPart = (
            await tx
              .update(dbTablePart)
              .set(input)
              .where(and(eq(dbTablePart.id, input.id), isNull(dbTablePart.deletedAt)))
              .returning()
          ).at(0);
          if (!updatedPart) {
            throw new TRPCError({ code: "NOT_FOUND", message: PART_NOT_FOUND_MESSAGE(input.id) });
          }
          if (coating) assertCoatingIsNotDeleted(coating);
          return { item: updatedPart };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableBlueprint, dbTablePart] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // Otherwise this Artículo could be added to a Conjunto while it is being deleted
          await takeAdvisoryLock(tx, AdvisoryLock.PartComponent);
          const partSetsUsingPart = await getActivePartSetsUsingPart(input.id, tx);
          if (partSetsUsingPart.length > 0) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `${PART_IN_ACTIVE_SETS_ERROR_MESSAGE} ${partSetsUsingPart.map((partSet) => `"${partSet.description}"`).join(", ")}`,
            });
          }
          const deletedPart = (
            await tx
              .update(dbTablePart)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTablePart.id, input.id), isNull(dbTablePart.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedPart) {
            throw new TRPCError({ code: "NOT_FOUND", message: PART_NOT_FOUND_MESSAGE(input.id) });
          }
          const deletedBlueprints = await tx
            .delete(dbTableBlueprint)
            .where(eq(dbTableBlueprint.partId, input.id))
            .returning();
          const blueprintWithoutFile = await archiveBlueprintFiles(deletedBlueprints);
          if (blueprintWithoutFile !== undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `No se encontró la ruta del archivo para el Plano con ID ${blueprintWithoutFile.id}`,
            });
          }
          return { item: deletedPart };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTablePart] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // A component deleted at the same time would pass both checks
          await takeAdvisoryLock(tx, AdvisoryLock.PartComponent);
          const deletedComponents = await getDeletedComponentsOfPart(input.id, tx);
          if (deletedComponents.length > 0) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `${PART_SET_HOLDS_DELETED_PARTS_ERROR_MESSAGE} ${deletedComponents.map((component) => `"${component.description}"`).join(", ")}`,
            });
          }
          const restoredPart = (
            await tx
              .update(dbTablePart)
              .set({ deletedAt: null })
              .where(and(eq(dbTablePart.id, input.id), isNotNull(dbTablePart.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredPart) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Artículo con ID ${input.id} no encontrado o no eliminado`,
            });
          }
          return { item: restoredPart };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  printTag: procedure
    .meta({ writes: [] })
    .input(printTagPartSchema.and(tagPrintIdSchema))
    .mutation(async ({ ctx, input }) => {
      const startedAt = Date.now();
      let reference: string | undefined;
      let partReferenceId: number | null;
      // A Línea del Albarán added by hand belongs to no Pedido de venta, so the tag is printed without it
      const sellOrders: Array<TTagSellOrder> = [];
      let tagName: string;
      let clientId: number | undefined;

      if (input.deliveryNoteLineId !== undefined) {
        const deliveryNoteLine = await getDeliveryNoteLine({ id: input.deliveryNoteLineId });
        if (!deliveryNoteLine) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: TAG_DELIVERY_NOTE_LINE_NOT_FOUND_MESSAGE,
          });
        }

        if (deliveryNoteLine.sellOrderLineId !== null) {
          const sellOrderLine = await getSellOrderLineById(deliveryNoteLine.sellOrderLineId);
          const sellOrder = sellOrderLine && (await getSellOrderById(sellOrderLine.sellOrderId));
          if (sellOrder) sellOrders.push(getTagSellOrder(sellOrder, sellOrderLine.requestedDeliveryDate, Infinity));
        }

        clientId = (await getDeliveryNote({ id: deliveryNoteLine.deliveryNoteId }))?.clientId;
        reference = deliveryNoteLine.description;
        partReferenceId = deliveryNoteLine.partReferenceId;
        tagName = getPartTagName(PartTagSource.DeliveryNoteLine, deliveryNoteLine.id, input.printId);
      } else {
        const sellOrderLines = await Promise.all(input.sellOrderLines.map(async ({ id }) => getSellOrderLineById(id)));
        if (sellOrderLines.some((sellOrderLine) => sellOrderLine === undefined)) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: TAG_SELL_ORDER_LINE_NOT_FOUND_MESSAGE,
          });
        }
        const definedSellOrderLines = sellOrderLines.filter((sellOrderLine) => sellOrderLine !== undefined);

        // One tag can only hold a single part, a line without one is printed on its own
        const partReferenceIds = [
          ...new Set(definedSellOrderLines.map((sellOrderLine) => sellOrderLine.partReferenceId)),
        ];
        const partReferenceById = new Map(
          await Promise.all(
            partReferenceIds.map(async (id) => [id, id === null ? null : await getPartReferenceById(id)] as const),
          ),
        );
        const partIds = new Set(
          [...partReferenceById.values()].map((found) => (found === null ? null : found?.partId)),
        );
        if (partIds.size !== 1 || (partIds.has(null) && definedSellOrderLines.length > 1)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: TAG_MIXED_PARTS_ERROR_MESSAGE,
          });
        }

        const sellOrderIds = [...new Set(definedSellOrderLines.map((sellOrderLine) => sellOrderLine.sellOrderId))];
        const sellOrderById = new Map(
          (await Promise.all(sellOrderIds.map(async (id) => getSellOrderById(id))))
            .filter((sellOrder) => sellOrder !== undefined)
            .map((sellOrder) => [sellOrder.id, sellOrder]),
        );
        if (sellOrderById.size !== sellOrderIds.length) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Pedido de Venta no encontrado",
          });
        }
        const lineSellOrders = definedSellOrderLines.flatMap(
          (sellOrderLine) => sellOrderById.get(sellOrderLine.sellOrderId) ?? [],
        );
        for (const { partQuantity, sellOrders: units } of input.tagGroups) {
          if (units.some(({ id }) => !sellOrderById.has(id))) {
            throw new TRPCError({ code: "BAD_REQUEST", message: TAG_UNKNOWN_SELL_ORDER_ERROR_MESSAGE });
          }
          if (units.reduce((total, { quantity }) => total + quantity, 0) !== partQuantity) {
            throw new TRPCError({ code: "BAD_REQUEST", message: TAG_SPLIT_MISMATCH_ERROR_MESSAGE });
          }
        }
        // A box is sent to a single Cliente
        const clientIds = new Set(lineSellOrders.map((sellOrder) => sellOrder.clientId));
        if (clientIds.size !== 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: TAG_MIXED_CLIENTS_ERROR_MESSAGE,
          });
        }
        [clientId] = clientIds;

        for (const [index, sellOrder] of lineSellOrders.entries()) {
          sellOrders.push({
            ...getTagSellOrder(
              sellOrder,
              definedSellOrderLines[index].requestedDeliveryDate,
              input.sellOrderLines[index].quantity,
              partReferenceById.get(definedSellOrderLines[index].partReferenceId)?.reference,
            ),
            sellOrderId: sellOrder.id,
          });
        }

        const [sellOrderLine] = definedSellOrderLines;
        reference = sellOrderLine.description ?? undefined;
        partReferenceId = sellOrderLine.partReferenceId;
        tagName = getPartTagName(PartTagSource.SellOrderLine, sellOrderLine.id, input.printId);
      }

      let partReference: BasePartReference | undefined;
      let part: BasePart | undefined;
      let coating: BaseCoating | undefined;

      if (partReferenceId !== null) {
        partReference = await getPartReferenceById(partReferenceId);
        if (!partReference) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Referencia de pieza no encontrada",
          });
        }

        part = await getPartById(partReference.partId);
        if (part === undefined) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Pieza no encontrada",
          });
        }

        if (part.coatingId !== null) {
          coating = await getCoatingById(part.coatingId);
        }
        reference = partReference.reference;
      }

      if (reference === undefined) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "No se pudo determinar el artículo para el que generar la etiqueta",
        });
      }

      const client = clientId !== undefined ? await getClientById(clientId) : undefined;

      const renderStartedAt = Date.now();
      const steps: Array<Record<string, unknown>> = [];
      await printTrace.run(steps, async () =>
        printTagPart({
          clientName: client?.name,
          coatingName: coating?.name,
          partDescription: part?.description,
          reference,
          sellOrders,
          labelSize: input.labelSize,
          tagGroups: input.tagGroups,
          tagName,
        }),
      );
      logger.debug(LogMessages.partTagRendered, {
        elapsedMs: Date.now() - startedAt,
        renderElapsedMs: Date.now() - renderStartedAt,
        steps,
        tagName,
        // Last, so the times above are taken before the lookup
        ...(await getCaller(ctx.ip, ctx.db)),
      });
    }),
});
