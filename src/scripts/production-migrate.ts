import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

// Built into migrate.js by prepare-production, and run from the production folder, which holds the migrations in drizzle/
const MIGRATIONS_PATH = "drizzle";

if (process.env.DATABASE_URL === undefined) throw new Error("DATABASE_URL is missing in .env");
const db = drizzle(process.env.DATABASE_URL);

// A database from before the migrations, or a backup of one, can be at any older schema, and recording it as at the
// first migration would start the app on columns it does not have
const { rows } = await db.execute<{ isUnmigrated: boolean }>(
  sql`SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public') AND to_regclass('drizzle.__drizzle_migrations') IS NULL AS "isUnmigrated"`,
);
if (rows[0]?.isUnmigrated) {
  throw new Error("The database is from before the migrations, run refresh.cmd to rebuild it");
}
await migrate(db, { migrationsFolder: MIGRATIONS_PATH });
await db.$client.end();
