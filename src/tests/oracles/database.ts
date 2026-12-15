/*
The real database for the oracles: a throwaway Postgres container with the real migrations, triggers included. Every
test process gets its own database, cloned from a migrated template, so parallel gap-check runs do not collide.
`docker rm -f resanorp-oracles-db` removes it all.
*/
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Client } from "pg";
import { afterAll } from "vitest";

import { MIGRATIONS_FOLDER, migrateDatabase } from "@/db/migrate";

const CONTAINER = "resanorp-oracles-db";
const PORT = 54329;
const getUrl = (database: string) => `postgres://postgres@127.0.0.1:${PORT}/${database}`;

const docker = (...args: Array<string>) => {
  try {
    execFileSync("docker", args, { stdio: "ignore" });
  } catch {
    // Already created or already running, which the connection below confirms
  }
};

async function connect(): Promise<Client> {
  for (let attempt = 0; ; attempt++) {
    const client = new Client({ connectionString: getUrl("postgres") });
    try {
      await client.connect();
      return client;
    } catch (error) {
      if (attempt === 0) {
        docker("start", CONTAINER);
        docker(
          ...["run", "-d", "--name", CONTAINER, "-p", `127.0.0.1:${PORT}:5432`],
          ...["-e", "POSTGRES_HOST_AUTH_METHOD=trust", "--tmpfs", "/var/lib/postgresql/data", "postgres:16"],
          ...["-c", "fsync=off", "-c", "max_connections=500"],
        );
      }
      if (attempt === 100) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}

const migrations = fs
  .readdirSync(MIGRATIONS_FOLDER)
  .sort()
  .map((name) => fs.readFileSync(path.join(MIGRATIONS_FOLDER, name, "migration.sql"), "utf8"));
const template = `template_${createHash("sha256").update(migrations.join()).digest("hex").slice(0, 12)}`;
// shortcut: a process killed by the gap check leaves its database behind in memory, remove the container if it grows
const database = `oracle_${randomUUID().replaceAll("-", "")}`;

const admin = await connect();
// One process builds the template, and the others wait for it
await admin.query("SELECT pg_advisory_lock(1)");
const { rowCount } = await admin.query("SELECT FROM pg_database WHERE datname = $1 AND datistemplate", [template]);
if (rowCount === 0) {
  await admin.query(`DROP DATABASE IF EXISTS ${template}`);
  await admin.query(`CREATE DATABASE ${template}`);
  await migrateDatabase(getUrl(template), MIGRATIONS_FOLDER);
  await admin.query(`ALTER DATABASE ${template} IS_TEMPLATE true`);
}
await admin.query(`CREATE DATABASE ${database} TEMPLATE ${template}`);
await admin.query("SELECT pg_advisory_unlock(1)");
await admin.end();

const files = fs.mkdtempSync(path.join(os.tmpdir(), "resanorp-oracle-"));
process.env.DATABASE_URL = getUrl(database);
process.env.VITE_ENV_NAME = "oracle";
for (const name of [
  "LOGS_PATH",
  "BLUEPRINT_ROOT_PATH",
  "DELIVERY_NOTE_ROOT_PATH",
  "INVOICE_ROOT_PATH",
  "MATERIAL_CERTIFICATE_ROOT_PATH",
  "SELL_ORDER_ROOT_PATH",
  "TAGS_ROOT_PATH",
]) {
  process.env[name] = path.join(files, name);
}

// Imported after the environment is set, which both read when they load
const { default: db, cleanDatabase } = await import("@/db");
const { appRouter } = await import("@/trpc/app-router");

export { db };

export const getCaller = (isAdmin: boolean) => appRouter.createCaller({ cookie: null, db, ip: undefined, isAdmin });

export const resetDatabase = async () => cleanDatabase(db);

afterAll(async () => {
  await db.$client.end();
  const client = await connect();
  await client.query(`DROP DATABASE ${database} WITH (FORCE)`);
  await client.end();
  fs.rmSync(files, { force: true, recursive: true });
});
