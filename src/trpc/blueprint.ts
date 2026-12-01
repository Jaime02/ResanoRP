import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { getBlueprintById } from "@/db/functions/blueprint";
import { dbTableBlueprint } from "@/db/schema";
import { archiveBlueprintFiles, getBlueprintPath } from "@/files/blueprint";
import { removeOnRollback, renameFile, saveUpload } from "@/files/functions";
import { handleMutationError } from "@/lib/handlers";
import { BLUEPRINT_FILE_NAME_TAKEN_MESSAGE } from "@/messages/blueprint";
import { requiredIdObjectSchema } from "@/schemas";
import { updateBlueprintSchema, createBlueprintFormDataSchema } from "@/schemas/blueprint";
import { router } from "@/trpc";
import { adminProcedure } from "@/trpc";

// Writing or renaming over the file of another Plano would replace it
async function assertBlueprintFileNameIsFree({ partId, fileName }: { partId: number; fileName: string }) {
  if ((await getBlueprintPath({ checkIfFileExists: true, fileName, logErrors: false, partId })) !== null) {
    throw new TRPCError({
      code: "CONFLICT",
      message: BLUEPRINT_FILE_NAME_TAKEN_MESSAGE(fileName),
    });
  }
}

export async function createBlueprint(
  tx: TDatabase,
  input: { blueprint: File; fileName: string; partId: number },
  createdPaths: Array<string>,
) {
  const filePath = await getBlueprintPath({
    createFoldersIfNotExist: true,
    fileName: input.fileName,
    partId: input.partId,
  });
  if (filePath == null) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `Error al obtener la ruta del archivo para el Plano ${input.fileName}`,
    });
  }

  const newBlueprint = (
    await tx
      .insert(dbTableBlueprint)
      .values({ createdAt: new Date(), fileName: input.fileName, partId: input.partId })
      .returning()
  ).at(0);

  if (!newBlueprint) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Error al crear el Plano en la base de datos",
    });
  }

  createdPaths.push(filePath);
  await saveUpload({
    fileUpload: input.blueprint,
    location: filePath,
  });
  return newBlueprint;
}

export default router({
  create: adminProcedure
    .meta({ writes: [dbTableBlueprint] })
    .input(createBlueprintFormDataSchema)
    .mutation(async ({ ctx, input }) =>
      removeOnRollback(async (createdPaths) =>
        ctx.db.transaction(async (tx) => {
          try {
            await assertBlueprintFileNameIsFree(input);
            const newBlueprint = await createBlueprint(tx, input, createdPaths);
            return { item: newBlueprint };
          } catch (error) {
            handleMutationError({ error });
          }
        }),
      ),
    ),
  update: adminProcedure
    .meta({ writes: [dbTableBlueprint] })
    .input(updateBlueprintSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const blueprint = await getBlueprintById(input.id, tx);
          if (!blueprint) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `No se encontró el Plano con ID ${input.id}`,
            });
          }

          const filePath = await getBlueprintPath({
            ...blueprint,
            checkIfFileExists: true,
          });
          if (filePath === null) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `No se encontró la ruta del archivo para el Plano con ID ${input.id}`,
            });
          }
          await assertBlueprintFileNameIsFree({ fileName: input.fileName, partId: blueprint.partId });

          const updatedBlueprint = (
            await tx
              .update(dbTableBlueprint)
              .set({ fileName: input.fileName })
              .where(eq(dbTableBlueprint.id, input.id))
              .returning()
          ).at(0);

          if (!updatedBlueprint) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `No se pudo editar el Plano con ID ${input.id}`,
            });
          }
          // Last, as a rollback could not give the file its name back
          await renameFile({
            filePath,
            newFileName: `${input.fileName}.pdf`,
          });
          return { item: updatedBlueprint };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
  delete: adminProcedure
    .meta({ writes: [dbTableBlueprint] })
    .input(requiredIdObjectSchema)
    .mutation(async ({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        try {
          const deletedBlueprint = (
            await tx.delete(dbTableBlueprint).where(eq(dbTableBlueprint.id, input.id)).returning()
          ).at(0);
          if (!deletedBlueprint) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `Plano con ID ${input.id} no encontrado`,
            });
          }
          if ((await archiveBlueprintFiles([deletedBlueprint])) !== undefined) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `No se encontró la ruta del archivo para el Plano con ID ${input.id}`,
            });
          }
          return { item: deletedBlueprint };
        } catch (error) {
          handleMutationError({ error });
        }
      }),
    ),
});
