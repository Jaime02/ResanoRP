import type { TDatabase } from "@/db";
import db from "@/db";
import type { BaseBlueprint } from "@/types/blueprint";

export async function getBlueprintById(id: number, dbConnection: TDatabase = db): Promise<BaseBlueprint | undefined> {
  return dbConnection.query.dbTableBlueprint.findFirst({ where: { id } });
}
