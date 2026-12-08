import { assertMaterialIsActive } from "@/db/functions/material";
import { dbTablePartPriceEstimator } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import { updatePartPriceEstimatorSchema } from "@/schemas/part-price-estimator";
import { router, adminProcedure } from "@/trpc";

export default router({
  update: adminProcedure
    .meta({ writes: [dbTablePartPriceEstimator] })
    .input(updatePartPriceEstimatorSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          // The saved Material stays when it becomes inactive, so only a newly picked one must be active
          if (input.materialId !== null) {
            const partPriceEstimator = await tx.query.dbTablePartPriceEstimator.findFirst({
              columns: { materialId: true },
              where: { partId: input.partId },
            });
            if (input.materialId !== partPriceEstimator?.materialId) {
              await assertMaterialIsActive(input.materialId, tx);
            }
          }
          const newPartPriceEstimator = (
            await tx
              .insert(dbTablePartPriceEstimator)
              .values(input)
              .onConflictDoUpdate({
                set: input,
                target: dbTablePartPriceEstimator.partId,
              })
              .returning()
          ).at(0);

          return { item: newPartPriceEstimator };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
