import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";

import { assertMaterialIsActive, hasMaterialStock } from "@/db/functions/material";
import { MATERIAL_COMBINATION_CONSTRAINT, MATERIAL_WITHOUT_SHAPE_CONSTRAINT, dbTableMaterial } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import {
  MATERIAL_COMBINATION_TAKEN_MESSAGE,
  MATERIAL_NOT_DELETED_MESSAGE,
  MATERIAL_NOT_DELETED_STOCK_MESSAGE,
  MATERIAL_NOT_FOUND_MESSAGE,
} from "@/messages/material";
import { requiredIdObjectSchema } from "@/schemas";
import { createMaterialSchema } from "@/schemas/material";
import { router, adminProcedure } from "@/trpc";

const uniqueConstraints = [MATERIAL_COMBINATION_CONSTRAINT, MATERIAL_WITHOUT_SHAPE_CONSTRAINT].map(
  (constraintName) => ({ constraintName, errorMessage: MATERIAL_COMBINATION_TAKEN_MESSAGE }),
);

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableMaterial] })
    .input(createMaterialSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // Restoring a deleted Material with the same combination avoids storing duplicates. The width is compared as a
          // number, so "10" also matches a Material stored as "10.0"
          const deletedMaterial = (
            await tx
              .select({ id: dbTableMaterial.id })
              .from(dbTableMaterial)
              .where(
                and(
                  eq(dbTableMaterial.rawMaterialId, input.rawMaterialId),
                  input.shapeId === null ? isNull(dbTableMaterial.shapeId) : eq(dbTableMaterial.shapeId, input.shapeId),
                  eq(dbTableMaterial.width, input.width),
                  isNotNull(dbTableMaterial.deletedAt),
                ),
              )
              .orderBy(desc(dbTableMaterial.deletedAt))
              .limit(1)
          ).at(0);
          if (deletedMaterial) {
            const [restoredMaterial] = await tx
              .update(dbTableMaterial)
              .set({ deletedAt: null })
              .where(eq(dbTableMaterial.id, deletedMaterial.id))
              .returning();
            // A Material of a deleted Materia prima would be inactive, so it is neither created nor restored
            await assertMaterialIsActive(restoredMaterial.id, tx);
            return { item: restoredMaterial };
          }

          const [newMaterial] = await tx.insert(dbTableMaterial).values(input).returning();
          await assertMaterialIsActive(newMaterial.id, tx);

          return { item: newMaterial };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableMaterial] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedMaterial = (
            await tx
              .update(dbTableMaterial)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTableMaterial.id, input.id), isNull(dbTableMaterial.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedMaterial) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: MATERIAL_NOT_FOUND_MESSAGE(input.id),
            });
          }
          // Checked after the update, which locks the Material against stock being added meanwhile
          if (await hasMaterialStock(eq(dbTableMaterial.id, input.id), tx)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: MATERIAL_NOT_DELETED_STOCK_MESSAGE });
          }
          return { item: deletedMaterial };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTableMaterial] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredMaterial = (
            await tx
              .update(dbTableMaterial)
              .set({ deletedAt: null })
              .where(and(eq(dbTableMaterial.id, input.id), isNotNull(dbTableMaterial.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredMaterial) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: MATERIAL_NOT_DELETED_MESSAGE(input.id),
            });
          }
          await assertMaterialIsActive(restoredMaterial.id, tx);
          return { item: restoredMaterial };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
});
