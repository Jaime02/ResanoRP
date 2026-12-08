import { TRPCError } from "@trpc/server";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, getColumns, gte, isNull, notInArray, sql } from "drizzle-orm";
import type z from "zod";

import type { TDatabase } from "@/db";
import db from "@/db";
import {
  dbTableMaterial,
  dbTableMaterialLot,
  dbTableMaterialLotMovement,
  dbTablePartMaterial,
  dbTableRawMaterial,
} from "@/db/schema";
import { formatInactiveMaterialMessage } from "@/lib/formatters";
import { MATERIAL_NOT_FOUND_MESSAGE } from "@/messages/material";
import type { compatibleMaterialsSchema } from "@/schemas/material";

// Only valid in a query grouped by Lote that left joins its movements
export const MATERIAL_LOT_IN_STOCK_CONDITION = sql`${dbTableMaterialLot.receivedQuantity} + coalesce(sum(${dbTableMaterialLotMovement.quantity}), 0) > 0`;

export async function hasMaterialStock(materialCondition: SQL, tx: TDatabase) {
  const materialLotsInStock = await tx
    .select({ id: dbTableMaterialLot.id })
    .from(dbTableMaterialLot)
    .innerJoin(dbTableMaterial, eq(dbTableMaterial.id, dbTableMaterialLot.materialId))
    .leftJoin(dbTableMaterialLotMovement, eq(dbTableMaterialLotMovement.materialLotId, dbTableMaterialLot.id))
    .where(materialCondition)
    .groupBy(dbTableMaterialLot.id)
    .having(MATERIAL_LOT_IN_STOCK_CONDITION)
    .limit(1);
  return materialLotsInStock.length > 0;
}

// Locked, so the Material or its Materia prima cannot be deleted while stock is being added to it
export async function assertMaterialCanGainStock(materialId: number, tx: TDatabase) {
  const material = (
    await tx
      .select({ deletedAt: dbTableMaterial.deletedAt, rawMaterialDeletedAt: dbTableRawMaterial.deletedAt })
      .from(dbTableMaterial)
      .innerJoin(dbTableRawMaterial, eq(dbTableRawMaterial.id, dbTableMaterial.rawMaterialId))
      .where(eq(dbTableMaterial.id, materialId))
      .for("share")
  ).at(0);
  if (!material) {
    throw new TRPCError({ code: "NOT_FOUND", message: MATERIAL_NOT_FOUND_MESSAGE(materialId) });
  }
  const message = formatInactiveMaterialMessage({
    deletedAt: material.deletedAt,
    rawMaterial: { deletedAt: material.rawMaterialDeletedAt },
  });
  if (message !== null) {
    throw new TRPCError({ code: "BAD_REQUEST", message });
  }
}

export async function getCompatibleMaterials(
  input: z.infer<typeof compatibleMaterialsSchema>,
  dbConnection: TDatabase = db,
) {
  const baseQuery = dbConnection.select(getColumns(dbTableMaterial)).from(dbTableMaterial);
  const existingMaterialIds = dbConnection
    .select({ materialId: dbTablePartMaterial.materialId })
    .from(dbTablePartMaterial)
    .where(eq(dbTablePartMaterial.partId, input.partId));

  const whereConditions: Array<SQL> = [
    ...[input.shapeId != null ? eq(dbTableMaterial.shapeId, input.shapeId) : undefined],
    notInArray(dbTableMaterial.id, existingMaterialIds),
    isNull(dbTableMaterial.deletedAt),
  ].filter((v): v is SQL => !!v);

  if (input.width !== null) {
    whereConditions.push(gte(sql`CAST(${dbTableMaterial.width} AS REAL)`, parseFloat(input.width)));
  }

  if (input.rawMaterialId != null) {
    whereConditions.push(eq(dbTableMaterial.rawMaterialId, input.rawMaterialId));
  }

  if (whereConditions.length > 0) {
    baseQuery.where(and(...whereConditions));
  }

  return baseQuery.orderBy(asc(sql`CAST(${dbTableMaterial.width} AS REAL)`));
}
