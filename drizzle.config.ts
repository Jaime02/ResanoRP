import { defineConfig } from "drizzle-kit";

import { MIGRATIONS_FOLDER } from "./src/db/migrate";

if (process.env.DATABASE_URL === undefined) {
  throw new Error("Environment variable DATABASE_URL is not set");
}

export default defineConfig({
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
  dialect: "postgresql",
  out: MIGRATIONS_FOLDER,
  schema: "./src/db/schema.ts",
});
