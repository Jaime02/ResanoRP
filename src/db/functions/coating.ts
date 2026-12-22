import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { dbTableCoating } from "@/db/schema";
import { COATING_NOT_FOUND_MESSAGE, DELETED_COATING_NOT_ASSIGNABLE_MESSAGE } from "@/messages/coating";

export function getCoatingById(coatingId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableCoating.findFirst({
    where: { id: coatingId },
  });
}

// Locked, so the Tratamiento cannot be deleted while an Artículo is being given it
export async function lockCoating(coatingId: number, tx: TDatabase) {
  const coating = (
    await tx
      .select({ name: dbTableCoating.name, deletedAt: dbTableCoating.deletedAt })
      .from(dbTableCoating)
      .where(eq(dbTableCoating.id, coatingId))
      .for("share")
  ).at(0);
  if (!coating) {
    throw new TRPCError({ code: "NOT_FOUND", message: COATING_NOT_FOUND_MESSAGE(coatingId) });
  }
  return coating;
}

export function assertCoatingIsNotDeleted(coating: { name: string; deletedAt: Date | null }) {
  if (coating.deletedAt) {
    throw new TRPCError({ code: "BAD_REQUEST", message: DELETED_COATING_NOT_ASSIGNABLE_MESSAGE(coating.name) });
  }
}
