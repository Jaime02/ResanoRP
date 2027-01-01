import { TRPCError } from "@trpc/server";

import { assertNotDeletedLinks } from "@/db/functions/deleted";
import { dbTablePartStock } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { createPartStockSchema } from "@/schemas/part-stock";
import { router, procedure } from "@/trpc";

export default router({
  create: procedure
    .meta({ writes: [dbTablePartStock] })
    .input(createPartStockSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await assertNotDeletedLinks({ part: input.partId }, tx);
          const newPartStock = (
            await tx
              .insert(dbTablePartStock)
              .values({ ...input, date: new Date() })
              .returning()
          ).at(0);
          if (!newPartStock) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Error al crear el registro de Inventario del Artículo",
            });
          }

          return { item: newPartStock };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
