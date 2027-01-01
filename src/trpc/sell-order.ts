import fs from "node:fs";
import path from "node:path";

import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { AdvisoryLock, takeAdvisoryLock } from "@/db/functions/advisory-lock";
import { assertNotDeletedLinks } from "@/db/functions/deleted";
import { removeProductionOrdersFromMachines } from "@/db/functions/machine-production-order-queue";
import {
  SELL_ORDER_REFERENCE_CONSTRAINT,
  dbTableMachine,
  dbTableMachineProductionOrderQueue,
  dbTableProductionOrder,
  dbTableSellOrder,
  dbTableSellOrderLine,
} from "@/db/schema";
import { removeOnRollback, renameFile, saveUpload } from "@/files/functions";
import { createSellOrderPath, getSellOrderPath } from "@/files/sell-order";
import { handleMutationError } from "@/lib/handlers";
import {
  SELL_ORDER_FILE_PATH_NOT_FOUND_MESSAGE,
  SELL_ORDER_NOT_DELETED_MESSAGE,
  SELL_ORDER_NOT_FOUND_MESSAGE,
  SELL_ORDER_REFERENCE_TAKEN_MESSAGE,
} from "@/messages/sell-order";
import { requiredIdObjectSchema, requiredIdSchema } from "@/schemas";
import { createSellOrderFormDataSchema, updateSellOrderFormDataSchema } from "@/schemas/sell-order";
import { dateToFileName } from "@/schemas/utils";
import { adminProcedure, router } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: SELL_ORDER_REFERENCE_CONSTRAINT,
    errorMessage: SELL_ORDER_REFERENCE_TAKEN_MESSAGE,
  },
];

async function saveSellOrderFile(
  { id, clientId }: { id: number; clientId: number },
  sellOrderFile: File,
  tx: TDatabase,
  createdPaths: Array<string>,
) {
  const filePath = await createSellOrderPath({ clientId, sellOrderId: id }, tx);
  // Saved apart first, so an upload that fails leaves the current file where it is
  const uploadPath = `${filePath}.upload`;
  createdPaths.push(uploadPath);
  await saveUpload({
    fileUpload: sellOrderFile,
    location: uploadPath,
  });
  // A replaced file is kept, renamed as deleteFile does
  if (fs.existsSync(filePath)) {
    await renameFile({ filePath, newFileName: `DELETED_${dateToFileName(new Date())}.${id}.pdf` });
  }
  await renameFile({ filePath: uploadPath, newFileName: path.basename(filePath) });
}

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableSellOrder] })
    .input(createSellOrderFormDataSchema)
    .mutation(async ({ ctx, input }) =>
      removeOnRollback(async (createdPaths) =>
        ctx.db.transaction(async (tx) => {
          try {
            const { sellOrderFile, ...sellOrder } = input;
            await assertNotDeletedLinks({ paymentMethod: sellOrder.paymentMethodId, client: sellOrder.clientId }, tx);
            const [newSellOrder] = await tx
              .insert(dbTableSellOrder)
              .values({ ...sellOrder, fileUploadedAt: sellOrderFile != null ? new Date() : null })
              .returning();

            if (sellOrderFile != null) {
              await saveSellOrderFile(newSellOrder, sellOrderFile, tx, createdPaths);
            }
            return { item: newSellOrder };
          } catch (error) {
            handleMutationError({ error, uniqueConstraints });
          }
        }),
      ),
    ),
  update: adminProcedure
    .meta({ writes: [dbTableSellOrder] })
    .input(updateSellOrderFormDataSchema)
    .mutation(async ({ ctx, input }) =>
      removeOnRollback(async (createdPaths) =>
        ctx.db.transaction(async (tx) => {
          try {
            const { sellOrderFile, ...sellOrder } = input;
            const previousSellOrder = (
              await tx.select().from(dbTableSellOrder).where(eq(dbTableSellOrder.id, input.id))
            ).at(0);
            await assertNotDeletedLinks({ paymentMethod: sellOrder.paymentMethodId }, tx, {
              paymentMethod: previousSellOrder?.paymentMethodId,
            });
            const updatedSellOrder = (
              await tx
                .update(dbTableSellOrder)
                .set({ ...sellOrder, ...(sellOrderFile != null ? { fileUploadedAt: new Date() } : {}) })
                .where(and(eq(dbTableSellOrder.id, input.id), isNull(dbTableSellOrder.deletedAt)))
                .returning()
            ).at(0);
            if (!updatedSellOrder) {
              throw new TRPCError({
                code: "NOT_FOUND",
                message: SELL_ORDER_NOT_FOUND_MESSAGE(input.id),
              });
            }
            if (sellOrderFile != null) {
              await saveSellOrderFile(updatedSellOrder, sellOrderFile, tx, createdPaths);
            }
            return { item: updatedSellOrder };
          } catch (error) {
            handleMutationError({ error, uniqueConstraints });
          }
        }),
      ),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableMachine, dbTableMachineProductionOrderQueue, dbTableSellOrder] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await takeAdvisoryLock(tx, AdvisoryLock.MachineQueue);
          const deletedSellOrder = (
            await tx
              .update(dbTableSellOrder)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTableSellOrder.id, input.id), isNull(dbTableSellOrder.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedSellOrder) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: SELL_ORDER_NOT_FOUND_MESSAGE(input.id),
            });
          }
          const productionOrders = await tx
            .select({ id: dbTableProductionOrder.id })
            .from(dbTableProductionOrder)
            .innerJoin(dbTableSellOrderLine, eq(dbTableProductionOrder.sellOrderLineId, dbTableSellOrderLine.id))
            .where(eq(dbTableSellOrderLine.sellOrderId, input.id));
          await removeProductionOrdersFromMachines(
            productionOrders.map((productionOrder) => productionOrder.id),
            tx,
          );
          return { item: deletedSellOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTableSellOrder] })
    .input(requiredIdSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredSellOrder = (
            await tx
              .update(dbTableSellOrder)
              .set({ deletedAt: null })
              .where(and(eq(dbTableSellOrder.id, input), isNotNull(dbTableSellOrder.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredSellOrder) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: SELL_ORDER_NOT_DELETED_MESSAGE(input),
            });
          }
          return { item: restoredSellOrder };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  deleteFile: adminProcedure
    .meta({ writes: [dbTableSellOrder] })
    .input(requiredIdSchema)
    .mutation(async ({ ctx, input: sellOrderId }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const updatedSellOrder = (
            await tx
              .update(dbTableSellOrder)
              .set({ fileUploadedAt: null })
              .where(and(eq(dbTableSellOrder.id, sellOrderId), isNull(dbTableSellOrder.deletedAt)))
              .returning()
          ).at(0);
          if (!updatedSellOrder) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: SELL_ORDER_NOT_FOUND_MESSAGE(sellOrderId),
            });
          }
          const filePath = await getSellOrderPath({ sellOrderId }, tx);
          if (filePath === null) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: SELL_ORDER_FILE_PATH_NOT_FOUND_MESSAGE(sellOrderId),
            });
          }
          await renameFile({
            filePath,
            newFileName: `DELETED_${dateToFileName(new Date())}.${sellOrderId}.pdf`,
          });
          return { item: updatedSellOrder };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
