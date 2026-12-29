import fs from "node:fs";
import path from "node:path";

import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { AdvisoryLock, takeAdvisoryLock } from "@/db/functions/advisory-lock";
import { assertCoatingIsNotDeleted, lockCoating } from "@/db/functions/coating";
import { assertNotDeletedLinks } from "@/db/functions/deleted";
import { assertMaterialIsActive } from "@/db/functions/material";
import { getActivePartSetsUsingPart, getDeletedComponentsOfPart } from "@/db/functions/part";
import { getPartsForCopy } from "@/db/functions/part-copy";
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
import { BLUEPRINT_FILE_MISSING_MESSAGE } from "@/messages/blueprint";
import {
  PART_IN_ACTIVE_SETS_ERROR_MESSAGE,
  PART_NOT_DELETED_MESSAGE,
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

// The Artículo of a Referencia and its tratamiento, which a tag states
const WITH_TAG_PART = { with: { part: { with: { coating: true } } } } as const;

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
            for (const linked of [clientId, ...prices.map((price) => price.clientId)]) {
              await assertNotDeletedLinks({ client: linked }, tx);
            }
            const [newPart] = await tx.insert(dbTablePart).values(partData).returning();
            await tx
              .insert(dbTablePartReference)
              .values({ clientDescription, clientId, partId: newPart.id, reference });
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
              message: BLUEPRINT_FILE_MISSING_MESSAGE(blueprintWithoutFile.id),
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
              message: PART_NOT_DELETED_MESSAGE(input.id),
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
      // Null only for a Línea with a Referencia, whose text replaces it
      let reference: string | null;
      let partReference;
      // A Línea del Albarán added by hand belongs to no Pedido de venta, so the tag is printed without it
      const sellOrders: Array<TTagSellOrder> = [];
      let tagName: string;
      let clientName: string;

      if (input.deliveryNoteLineId !== undefined) {
        // One statement, so an Albarán deleted meanwhile leaves no tag half read
        const deliveryNoteLine = await ctx.db.query.dbTableDeliveryNoteLine.findFirst({
          where: { id: input.deliveryNoteLineId },
          with: {
            deliveryNote: { with: { client: true } },
            partReference: WITH_TAG_PART,
            sellOrderLine: { with: { sellOrder: true } },
          },
        });
        if (!deliveryNoteLine) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: TAG_DELIVERY_NOTE_LINE_NOT_FOUND_MESSAGE,
          });
        }

        const { sellOrderLine } = deliveryNoteLine;
        if (sellOrderLine) {
          sellOrders.push(getTagSellOrder(sellOrderLine.sellOrder, sellOrderLine.requestedDeliveryDate, Infinity));
        }

        clientName = deliveryNoteLine.deliveryNote.client.name;
        reference = deliveryNoteLine.description;
        partReference = deliveryNoteLine.partReference;
        tagName = getPartTagName(PartTagSource.DeliveryNoteLine, deliveryNoteLine.id, input.printId);
      } else {
        const sellOrderLines = await Promise.all(
          input.sellOrderLines.map(async ({ id }) =>
            ctx.db.query.dbTableSellOrderLine.findFirst({
              where: { id },
              with: { partReference: WITH_TAG_PART, sellOrder: { with: { client: true } } },
            }),
          ),
        );
        if (sellOrderLines.some((sellOrderLine) => sellOrderLine === undefined)) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: TAG_SELL_ORDER_LINE_NOT_FOUND_MESSAGE,
          });
        }
        const definedSellOrderLines = sellOrderLines.filter((sellOrderLine) => sellOrderLine !== undefined);

        // One tag can only hold a single part, a line without one is printed on its own
        const partIds = new Set(definedSellOrderLines.map((sellOrderLine) => sellOrderLine.partReference?.partId));
        if (partIds.size !== 1 || (partIds.has(undefined) && definedSellOrderLines.length > 1)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: TAG_MIXED_PARTS_ERROR_MESSAGE,
          });
        }

        const sellOrderIds = new Set(definedSellOrderLines.map((sellOrderLine) => sellOrderLine.sellOrderId));
        for (const { partQuantity, sellOrders: units } of input.tagGroups) {
          if (units.some(({ id }) => !sellOrderIds.has(id))) {
            throw new TRPCError({ code: "BAD_REQUEST", message: TAG_UNKNOWN_SELL_ORDER_ERROR_MESSAGE });
          }
          if (units.reduce((total, { quantity }) => total + quantity, 0) !== partQuantity) {
            throw new TRPCError({ code: "BAD_REQUEST", message: TAG_SPLIT_MISMATCH_ERROR_MESSAGE });
          }
        }
        // A box is sent to a single Cliente
        const clientIds = new Set(definedSellOrderLines.map((sellOrderLine) => sellOrderLine.sellOrder.clientId));
        if (clientIds.size !== 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: TAG_MIXED_CLIENTS_ERROR_MESSAGE,
          });
        }

        for (const [index, sellOrderLine] of definedSellOrderLines.entries()) {
          sellOrders.push({
            ...getTagSellOrder(
              sellOrderLine.sellOrder,
              sellOrderLine.requestedDeliveryDate,
              input.sellOrderLines[index].quantity,
              sellOrderLine.partReference?.reference,
            ),
            sellOrderId: sellOrderLine.sellOrderId,
          });
        }

        const [sellOrderLine] = definedSellOrderLines;
        clientName = sellOrderLine.sellOrder.client.name;
        reference = sellOrderLine.description;
        partReference = sellOrderLine.partReference;
        tagName = getPartTagName(PartTagSource.SellOrderLine, sellOrderLine.id, input.printId);
      }

      const renderStartedAt = Date.now();
      const steps: Array<Record<string, unknown>> = [];
      await printTrace.run(steps, async () =>
        printTagPart({
          clientName,
          coatingName: partReference?.part.coating?.name,
          partDescription: partReference?.part.description,
          reference: partReference?.reference ?? reference,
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
