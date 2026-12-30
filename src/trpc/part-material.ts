import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";

import { assertNotDeletedLinks } from "@/db/functions/deleted";
import { assertMaterialIsActive } from "@/db/functions/material";
import { getPartById } from "@/db/functions/part";
import { PART_MATERIAL_CONSTRAINT, dbTablePartMaterial } from "@/db/schema";
import { handleMutationError } from "@/lib/handlers";
import {
  PART_MATERIAL_DUPLICATED_ERROR_MESSAGE,
  PART_MATERIAL_NOT_USED_MESSAGE,
  PART_MISSING_MESSAGE,
} from "@/messages/part";
import { partMaterialSchema } from "@/schemas/part-material";
import { router, adminProcedure } from "@/trpc";

const uniqueConstraints = [
  {
    constraintName: PART_MATERIAL_CONSTRAINT,
    errorMessage: PART_MATERIAL_DUPLICATED_ERROR_MESSAGE,
  },
];

export default router({
  addMaterialToPart: adminProcedure
    .meta({ writes: [dbTablePartMaterial] })
    .input(partMaterialSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          await assertNotDeletedLinks({ part: input.partId }, tx);
          await assertMaterialIsActive(input.materialId, tx);
          const newPartMaterial = (await tx.insert(dbTablePartMaterial).values(input).returning()).at(0);
          return { item: newPartMaterial };
        } catch (error) {
          handleMutationError({ error, uniqueConstraints });
        }
      }),
    ),
  deleteMaterialFromPart: adminProcedure
    .meta({ writes: [dbTablePartMaterial] })
    .input(partMaterialSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedPartMaterial = (
            await tx
              .delete(dbTablePartMaterial)
              .where(
                and(eq(dbTablePartMaterial.partId, input.partId), eq(dbTablePartMaterial.materialId, input.materialId)),
              )
              .returning()
          ).at(0);
          const updatedPart = await getPartById(input.partId, tx);
          if (!updatedPart) {
            throw new TRPCError({ code: "NOT_FOUND", message: PART_MISSING_MESSAGE(input.partId) });
          }
          if (!deletedPartMaterial) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: PART_MATERIAL_NOT_USED_MESSAGE(updatedPart.description, input.materialId),
            });
          }
          return { item: deletedPartMaterial };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
