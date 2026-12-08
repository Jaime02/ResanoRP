import { TRPCError } from "@trpc/server";
import type { SQL } from "drizzle-orm";
import { eq, sql } from "drizzle-orm";

import type { TDatabase } from "@/db";
import { dbTableMaterial, dbTableMaterialLot, dbTableMaterialLotMovement, dbTableRawMaterial } from "@/db/schema";
import { formatInactiveMaterialMessage } from "@/lib/formatters";
import { MATERIAL_NOT_FOUND_MESSAGE } from "@/messages/material";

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

// Locked, so the Material or its Materia prima cannot be deleted while it is being used, like adding stock to it
export async function assertMaterialIsActive(materialId: number, tx: TDatabase) {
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
