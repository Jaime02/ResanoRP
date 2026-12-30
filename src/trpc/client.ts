import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { assertNotDeletedLinks } from "@/db/functions/deleted";
import { CLIENT_NAME_CONSTRAINT, dbTableClient, dbTableClientInvoiceEmail } from "@/db/schema";
import { createClientFolder } from "@/files/sell-order";
import { handleMutationError } from "@/lib/handlers";
import { CLIENT_NAME_TAKEN_MESSAGE, CLIENT_NOT_DELETED_MESSAGE, CLIENT_NOT_FOUND_MESSAGE } from "@/messages/client";
import { requiredIdObjectSchema } from "@/schemas";
import { createClientSchema, updateClientSchema } from "@/schemas/client";
import { router, adminProcedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: CLIENT_NAME_CONSTRAINT,
    errorMessage: CLIENT_NAME_TAKEN_MESSAGE,
  },
];

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableClient] })
    .input(createClientSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await assertNotDeletedLinks(
            { deliveryMethod: input.defaultDeliveryMethodId, paymentMethod: input.defaultPaymentMethodId },
            tx,
          );
          const [newClient] = await tx.insert(dbTableClient).values(input).returning();
          createClientFolder(newClient);

          return { item: newClient };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  update: adminProcedure
    .meta({ writes: [dbTableClient] })
    .input(updateClientSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // Locked, or a deletion of a default it keeps could clear it before this save writes it back
          const previousClient = (
            await tx.select().from(dbTableClient).where(eq(dbTableClient.id, input.id)).for("no key update")
          ).at(0);
          await assertNotDeletedLinks(
            { deliveryMethod: input.defaultDeliveryMethodId, paymentMethod: input.defaultPaymentMethodId },
            tx,
            {
              deliveryMethod: previousClient?.defaultDeliveryMethodId,
              paymentMethod: previousClient?.defaultPaymentMethodId,
            },
          );
          const updatedClient = (
            await tx
              .update(dbTableClient)
              .set(input)
              .where(and(eq(dbTableClient.id, input.id), isNull(dbTableClient.deletedAt)))
              .returning()
          ).at(0);
          if (!updatedClient) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: CLIENT_NOT_FOUND_MESSAGE(input.id),
            });
          }
          return { item: updatedClient };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableClient, dbTableClientInvoiceEmail] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedClient = (
            await tx
              .update(dbTableClient)
              .set({ deletedAt: new Date() })
              .where(and(eq(dbTableClient.id, input.id), isNull(dbTableClient.deletedAt)))
              .returning()
          ).at(0);
          if (!deletedClient) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: CLIENT_NOT_FOUND_MESSAGE(input.id),
            });
          }
          await tx.delete(dbTableClientInvoiceEmail).where(eq(dbTableClientInvoiceEmail.clientId, input.id));
          return { item: deletedClient };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  restore: adminProcedure
    .meta({ writes: [dbTableClient] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const restoredClient = (
            await tx
              .update(dbTableClient)
              .set({ deletedAt: null })
              .where(and(eq(dbTableClient.id, input.id), isNotNull(dbTableClient.deletedAt)))
              .returning()
          ).at(0);
          if (!restoredClient) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: CLIENT_NOT_DELETED_MESSAGE(input.id),
            });
          }
          return { item: restoredClient };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
});
