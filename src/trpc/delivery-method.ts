import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { DELIVERY_METHOD_NAME_CONSTRAINT, dbTableClient, dbTableDeliveryMethod } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import {
  DELIVERY_METHOD_NAME_TAKEN_MESSAGE,
  DELIVERY_METHOD_NOT_DELETED_MESSAGE,
  DELIVERY_METHOD_NOT_FOUND_MESSAGE,
} from "@/messages/delivery-method";
import { createModelWithNameSchema, requiredIdObjectSchema, updateModelWithNameSchema } from "@/schemas";
import { router, adminProcedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: DELIVERY_METHOD_NAME_CONSTRAINT,
    errorMessage: DELIVERY_METHOD_NAME_TAKEN_MESSAGE,
  },
];

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableDeliveryMethod] })
    .input(createModelWithNameSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const [newDeliveryMethod] = await tx.insert(dbTableDeliveryMethod).values(input).returning();
          return { item: newDeliveryMethod };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  update: adminProcedure
    .meta({ writes: [dbTableDeliveryMethod] })
    .input(updateModelWithNameSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const updatedDeliveryMethod = (
            await tx
              .update(dbTableDeliveryMethod)
              .set(input)
              .where(and(eq(dbTableDeliveryMethod.id, input.id), isNull(dbTableDeliveryMethod.deletedAt)))
              .returning()
          ).at(0);
          if (!updatedDeliveryMethod) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: DELIVERY_METHOD_NOT_FOUND_MESSAGE(input.id),
            });
          }
          return { item: updatedDeliveryMethod };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),

  delete: adminProcedure
    .meta({ writes: [dbTableClient, dbTableDeliveryMethod] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedDeliveryMethod = (
            await tx
              .update(dbTableDeliveryMethod)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTableDeliveryMethod.id, input.id), isNull(dbTableDeliveryMethod.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedDeliveryMethod) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: DELIVERY_METHOD_NOT_FOUND_MESSAGE(input.id),
            });
          }
          await tx
            .update(dbTableClient)
            .set({ defaultDeliveryMethodId: null })
            .where(eq(dbTableClient.defaultDeliveryMethodId, input.id));
          return { item: deletedDeliveryMethod };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTableDeliveryMethod] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredDeliveryMethod = (
            await tx
              .update(dbTableDeliveryMethod)
              .set({ deletedAt: null })
              .where(and(eq(dbTableDeliveryMethod.id, input.id), isNotNull(dbTableDeliveryMethod.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredDeliveryMethod) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: DELIVERY_METHOD_NOT_DELETED_MESSAGE(input.id),
            });
          }
          return { item: restoredDeliveryMethod };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
});
