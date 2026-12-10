import { eq } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { dbTableUser } from "@/db/schema";

// The PC that sent a request, named when it is in Usuarios
export async function getCaller(ip: string | undefined, dbConnection: TDatabase = db) {
  const user =
    ip === undefined
      ? undefined
      : (await dbConnection.select({ name: dbTableUser.name }).from(dbTableUser).where(eq(dbTableUser.ip, ip))).at(0);
  return { ip, userName: user?.name };
}
