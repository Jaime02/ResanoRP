import { migrateDatabase, PRODUCTION_MIGRATIONS_FOLDER } from "@/db/migrate";

// Built into migrate.js by prepare-production, and run from the production folder
if (process.env.DATABASE_URL === undefined) throw new Error("DATABASE_URL is missing in .env");
await migrateDatabase(process.env.DATABASE_URL, PRODUCTION_MIGRATIONS_FOLDER);
