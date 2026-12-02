import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull } from "drizzle-orm";

import { CLIENT_NAME_CONSTRAINT, dbTableClient, dbTableClientInvoiceEmail } from "@/db/schema";
import { createClientFolder } from "@/files/sell-order";
import { handleMutationError } from "@/lib/handlers";
import { CLIENT_NAME_TAKEN_MESSAGE } from "@/messages/client";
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
          const newClient = (await tx.insert(dbTableClient).values(input).returning()).at(0);
          if (!newClient) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Error al crear el Cliente",
            });
          }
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
          const updatedClient = (
            await tx.update(dbTableClient).set(input).where(eq(dbTableClient.id, input.id)).returning()
          ).at(0);
          if (!updatedClient) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Cliente con ID ${input.id} no encontrado`,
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
              .where(eq(dbTableClient.id, input.id))
              .returning()
          ).at(0);
          if (!deletedClient) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Cliente con ID ${input.id} no encontrado`,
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
              message: `Cliente con ID ${input.id} no encontrado o no eliminado`,
            });
          }
          return { item: restoredClient };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
});
