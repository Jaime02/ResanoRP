import { expect, test } from "@playwright/test";
import { getTableName, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";

import db from "@/db";
import { migrateDatabase, MIGRATIONS_FOLDER } from "@/db/migrate";
import { dbTableCoating } from "@/db/schema";

async function queryDatabase(url: string, query: SQL) {
  const client = drizzle(url);
  try {
    return (await client.execute<Record<string, unknown>>(query)).rows;
  } finally {
    await client.$client.end();
  }
}

const hasCoatingTable = async (url: string) =>
  (await queryDatabase(url, sql`SELECT to_regclass(${getTableName(dbTableCoating)}) IS NOT NULL AS "exists"`))[0]
    .exists;

test("the production migrations build an empty database and refuse one from before them", async () => {
  // Databases of their own, as the tests share theirs with the app
  const urls = ["empty", "unmigrated"].map((name) => {
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/production_migrate_${name}_${Date.now()}`;
    return url;
  });
  const [emptyUrl, unmigratedUrl] = urls.map((url) => url.href);
  for (const url of urls) await db.execute(sql.raw(`CREATE DATABASE "${url.pathname.slice(1)}"`));
  try {
    await test.step("an empty database gets every migration, and a migrated one is left as it is", async () => {
      await migrateDatabase(emptyUrl, MIGRATIONS_FOLDER);
      expect(await hasCoatingTable(emptyUrl)).toBe(true);
      await migrateDatabase(emptyUrl, MIGRATIONS_FOLDER);
    });

    await test.step("a database with tables but no record of migrations is refused untouched", async () => {
      // A table the migrations do not create, so without the refusal they would all apply
      await queryDatabase(unmigratedUrl, sql`CREATE TABLE "legacy" ("id" integer)`);
      await expect(migrateDatabase(unmigratedUrl, MIGRATIONS_FOLDER)).rejects.toThrow();
      expect(await hasCoatingTable(unmigratedUrl)).toBe(false);
    });
  } finally {
    for (const url of urls)
      await db.execute(sql.raw(`DROP DATABASE IF EXISTS "${url.pathname.slice(1)}" WITH (FORCE)`));
  }
});
