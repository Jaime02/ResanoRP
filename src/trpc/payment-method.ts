import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { PAYMENT_METHOD_NAME_CONSTRAINT, dbTableClient, dbTablePaymentMethod } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import {
  PAYMENT_METHOD_NAME_TAKEN_MESSAGE,
  PAYMENT_METHOD_NOT_DELETED_MESSAGE,
  PAYMENT_METHOD_NOT_FOUND_MESSAGE,
} from "@/messages/payment-method";
import { requiredIdObjectSchema } from "@/schemas";
import { createPaymentMethodSchema, updatePaymentMethodSchema } from "@/schemas/payment-method";
import { router, adminProcedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: PAYMENT_METHOD_NAME_CONSTRAINT,
    errorMessage: PAYMENT_METHOD_NAME_TAKEN_MESSAGE,
  },
];

export default router({
  create: adminProcedure
    .meta({ writes: [dbTablePaymentMethod] })
    .input(createPaymentMethodSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const [newPaymentMethod] = await tx.insert(dbTablePaymentMethod).values(input).returning();
          return { item: newPaymentMethod };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  update: adminProcedure
    .meta({ writes: [dbTablePaymentMethod] })
    .input(updatePaymentMethodSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const updatedPaymentMethod = (
            await tx
              .update(dbTablePaymentMethod)
              .set(input)
              .where(and(eq(dbTablePaymentMethod.id, input.id), isNull(dbTablePaymentMethod.deletedAt)))
              .returning()
          ).at(0);
          if (!updatedPaymentMethod) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PAYMENT_METHOD_NOT_FOUND_MESSAGE(input.id),
            });
          }
          return { item: updatedPaymentMethod };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableClient, dbTablePaymentMethod] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedPaymentMethod = (
            await tx
              .update(dbTablePaymentMethod)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTablePaymentMethod.id, input.id), isNull(dbTablePaymentMethod.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedPaymentMethod) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PAYMENT_METHOD_NOT_FOUND_MESSAGE(input.id),
            });
          }
          await tx
            .update(dbTableClient)
            .set({ defaultPaymentMethodId: null })
            .where(eq(dbTableClient.defaultPaymentMethodId, input.id));
          return { item: deletedPaymentMethod };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTablePaymentMethod] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredPaymentMethod = (
            await tx
              .update(dbTablePaymentMethod)
              .set({ deletedAt: null })
              .where(and(eq(dbTablePaymentMethod.id, input.id), isNotNull(dbTablePaymentMethod.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredPaymentMethod) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PAYMENT_METHOD_NOT_DELETED_MESSAGE(input.id),
            });
          }
          return { item: restoredPaymentMethod };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
});
