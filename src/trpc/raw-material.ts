import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull } from "drizzle-orm";

import { hasMaterialStock } from "@/db/functions/material";
import { RAW_MATERIAL_NAME_CONSTRAINT, dbTableMaterial, dbTableRawMaterial } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { RAW_MATERIAL_NAME_TAKEN_MESSAGE, RAW_MATERIAL_NOT_DELETED_STOCK_MESSAGE } from "@/messages/material";
import { requiredIdObjectSchema } from "@/schemas";
import { createRawMaterialSchema, updateRawMaterialSchema } from "@/schemas/raw-material";
import { router, adminProcedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: RAW_MATERIAL_NAME_CONSTRAINT,
    errorMessage: RAW_MATERIAL_NAME_TAKEN_MESSAGE,
  },
];

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableRawMaterial] })
    .input(createRawMaterialSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const newRawMaterial = (await tx.insert(dbTableRawMaterial).values(input).returning()).at(0);
          if (!newRawMaterial) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Error al crear la Materia Prima",
            });
          }

          return { item: newRawMaterial };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  update: adminProcedure
    .meta({ writes: [dbTableRawMaterial] })
    .input(updateRawMaterialSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const updatedRawMaterial = (
            await tx.update(dbTableRawMaterial).set(input).where(eq(dbTableRawMaterial.id, input.id)).returning()
          ).at(0);
          if (!updatedRawMaterial) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Materia Prima con ID ${input.id} no encontrada`,
            });
          }
          return { item: updatedRawMaterial };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableRawMaterial] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedRawMaterial = (
            await tx
              .update(dbTableRawMaterial)
              .set({ deletedAt: new Date() })
              .where(eq(dbTableRawMaterial.id, input.id))
              .returning()
          ).at(0);
          if (!deletedRawMaterial) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Materia Prima con ID ${input.id} no encontrada`,
            });
          }
          // Checked after the update, which locks the Materia prima against stock being added meanwhile
          if (await hasMaterialStock(eq(dbTableMaterial.rawMaterialId, input.id), tx)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: RAW_MATERIAL_NOT_DELETED_STOCK_MESSAGE });
          }
          return { item: deletedRawMaterial };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTableRawMaterial] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredRawMaterial = (
            await tx
              .update(dbTableRawMaterial)
              .set({ deletedAt: null })
              .where(and(eq(dbTableRawMaterial.id, input.id), isNotNull(dbTableRawMaterial.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredRawMaterial) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Materia Prima con ID ${input.id} no encontrada o no eliminada`,
            });
          }
          return { item: restoredRawMaterial };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
});
