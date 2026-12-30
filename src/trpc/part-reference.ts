import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { assertNotDeletedLinks } from "@/db/functions/deleted";
import { PART_REFERENCE_CONSTRAINT, dbTablePartReference } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import {
  PART_REFERENCE_NOT_DELETED_MESSAGE,
  PART_REFERENCE_NOT_FOUND_MESSAGE,
  PART_REFERENCE_TAKEN_MESSAGE,
} from "@/messages/part";
import { requiredIdObjectSchema } from "@/schemas";
import { createPartReferenceSchema, updatePartReferenceSchema } from "@/schemas/part-reference";
import { router, adminProcedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: PART_REFERENCE_CONSTRAINT,
    errorMessage: PART_REFERENCE_TAKEN_MESSAGE,
  },
];

export default router({
  create: adminProcedure
    .meta({ writes: [dbTablePartReference] })
    .input(createPartReferenceSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await assertNotDeletedLinks({ client: input.clientId, part: input.partId }, tx);
          const [newPartReference] = await tx.insert(dbTablePartReference).values(input).returning();
          return { item: newPartReference };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  update: adminProcedure
    .meta({ writes: [dbTablePartReference] })
    .input(updatePartReferenceSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const previousPartReference = (
            await tx.select().from(dbTablePartReference).where(eq(dbTablePartReference.id, input.id))
          ).at(0);
          await assertNotDeletedLinks({ client: input.clientId }, tx, { client: previousPartReference?.clientId });
          const updatedPartReference = (
            await tx
              .update(dbTablePartReference)
              .set(input)
              .where(and(eq(dbTablePartReference.id, input.id), isNull(dbTablePartReference.deletedAt)))
              .returning()
          ).at(0);
          if (!updatedPartReference) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PART_REFERENCE_NOT_FOUND_MESSAGE(input.id),
            });
          }
          return { item: updatedPartReference };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTablePartReference] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedPartReference = (
            await tx
              .update(dbTablePartReference)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTablePartReference.id, input.id), isNull(dbTablePartReference.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedPartReference) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PART_REFERENCE_NOT_FOUND_MESSAGE(input.id),
            });
          }
          return { item: deletedPartReference };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTablePartReference] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredPartReference = (
            await tx
              .update(dbTablePartReference)
              .set({ deletedAt: null })
              .where(and(eq(dbTablePartReference.id, input.id), isNotNull(dbTablePartReference.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredPartReference) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PART_REFERENCE_NOT_DELETED_MESSAGE(input.id),
            });
          }
          return { item: restoredPartReference };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
});
