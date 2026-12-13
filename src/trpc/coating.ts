import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull } from "drizzle-orm";

import { COATING_NAME_CONSTRAINT, dbTableCoating, dbTablePart, dbTableProductionOrder } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { COATING_NAME_TAKEN_MESSAGE } from "@/messages/coating";
import { createModelWithNameSchema, requiredIdObjectSchema, updateModelWithNameSchema } from "@/schemas";
import { router, adminProcedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: COATING_NAME_CONSTRAINT,
    errorMessage: COATING_NAME_TAKEN_MESSAGE,
  },
];

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableCoating] })
    .input(createModelWithNameSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const newCoating = (await tx.insert(dbTableCoating).values(input).returning()).at(0);
          if (!newCoating) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Error al crear el Tratamiento",
            });
          }
          return { item: newCoating };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  update: adminProcedure
    .meta({ writes: [dbTableCoating] })
    .input(updateModelWithNameSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const updatedCoating = (
            await tx.update(dbTableCoating).set(input).where(eq(dbTableCoating.id, input.id)).returning()
          ).at(0);
          if (!updatedCoating) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Tratamiento con ID ${input.id} no encontrado`,
            });
          }
          return { item: updatedCoating };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableCoating, dbTablePart, dbTableProductionOrder] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedCoating = (
            await tx
              .update(dbTableCoating)
              .set({ deletedAt: new Date() })
              .where(eq(dbTableCoating.id, input.id))
              .returning()
          ).at(0);
          if (!deletedCoating) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Tratamiento con ID ${input.id} no encontrado`,
            });
          }
          await tx.update(dbTablePart).set({ coatingId: null }).where(eq(dbTablePart.coatingId, input.id));
          return { item: deletedCoating };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTableCoating] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredCoating = (
            await tx
              .update(dbTableCoating)
              .set({ deletedAt: null })
              .where(and(eq(dbTableCoating.id, input.id), isNotNull(dbTableCoating.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredCoating) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Tratamiento con ID ${input.id} no encontrado o no eliminado`,
            });
          }
          return { item: restoredCoating };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
});
