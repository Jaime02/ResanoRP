import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

export const MIGRATIONS_FOLDER = "./src/db/migrations";
// The folder of the production folder that prepare-production copies the migrations into, next to migrate.js
export const PRODUCTION_MIGRATIONS_FOLDER = "drizzle";
// Drizzle's default schema for the record of the applied migrations
export const MIGRATIONS_SCHEMA = "drizzle";

export async function migrateDatabase(url: string, migrationsFolder: string) {
  const db = drizzle(url);
  try {
    // A database from before the migrations, or a backup of one, can be at any older schema, and recording it as at
    // the first migration would start the app on columns it does not have
    const { rows } = await db.execute<{ isUnmigrated: boolean }>(
      sql`SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public') AND to_regclass(${`${MIGRATIONS_SCHEMA}.__drizzle_migrations`}) IS NULL AS "isUnmigrated"`,
    );
    if (rows[0]?.isUnmigrated) {
      throw new Error("The database is from before the migrations, run refresh.cmd to rebuild it");
    }
    await migrate(db, { migrationsFolder });
  } finally {
    await db.$client.end();
  }
}
