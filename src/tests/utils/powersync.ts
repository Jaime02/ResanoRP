import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";

import type { Page } from "@playwright/test";
import { PowerSyncClient } from "@powersync/standalone-client";
import { getTableName } from "drizzle-orm";

import { getAuditLogStream } from "@/collections/audit-log";
import { dbTableAuditLog } from "@/db/schema";
import { POWERSYNC_PATH } from "@/lib/powersync";
import { createPowerSyncToken } from "@/lib/powersync-token";

const SYNC_TIMEOUT_MS = 30_000;

// The client uses Map.getOrInsertComputed, which the browsers and Bun have but not yet the Node of the test runner
const mapPrototype = Map.prototype as Map<unknown, unknown> & {
  getOrInsertComputed?: (key: unknown, callback: (key: unknown) => unknown) => unknown;
};
mapPrototype.getOrInsertComputed ??= function (this: Map<unknown, unknown>, key, callback) {
  if (!this.has(key)) this.set(key, callback(key));
  return this.get(key);
};

if (process.env.ENV_PATH === undefined) {
  throw new Error("Environment variable ENV_PATH is not set");
}
const caddyRootCertificate = fs.readFileSync(
  path.join(process.env.ENV_PATH, "caddy/caddy/pki/authorities/local/root.crt"),
  "utf-8",
);
// Caddy serves PowerSync with a certificate of its own authority. Bun ignores setDefaultCACertificates,
// so the requests of the client get the certificate too
tls.setDefaultCACertificates([...tls.getCACertificates("default"), caddyRootCertificate]);

// Keeps PowerSync from bringing any table to the pages loaded from now on, until the returned function is called
export async function holdSyncStream(page: Page) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**${POWERSYNC_PATH}/sync/stream`, async (route) => {
    await released;
    await route.fallback();
  });
  return release;
}

interface HoldSyncWhileParams {
  page: Page;
  send: () => Promise<void>;
  meanwhile: () => Promise<void>;
}

// The page asks for a checkpoint once the server has answered a change, and holding that request keeps the change from
// counting as synced until `meanwhile` is done
export async function holdSyncWhile({ page, send, meanwhile }: HoldSyncWhileParams) {
  const url = `**${POWERSYNC_PATH}/sync/checkpoint-request`;
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    url,
    async (route) => {
      await released;
      await route.fallback();
    },
    { times: 1 },
  );
  const request = page.waitForRequest(url);
  const sent = send();
  await request;
  await meanwhile();
  release();
  await sent;
}

// The ids of the audit log rows the PowerSync service sends to a browser with or without an admin session
export async function readSyncedAuditLogIds(baseURL: string, isAdmin: boolean, months: Array<number>) {
  const client = new PowerSyncClient({
    endpoint: `${baseURL}${POWERSYNC_PATH}`,
    getToken: async () => createPowerSyncToken(isAdmin),
    fetch: async (input, init) => {
      const request: RequestInit & { tls: { ca: string } } = { ...init, tls: { ca: caddyRootCertificate } };
      return fetch(input, request);
    },
  });
  const ids = new Set<string>();
  const unlisten = client.listen(getTableName(dbTableAuditLog), {
    onChanges: (changes) => {
      for (const [id, row] of changes) {
        if (row === null) ids.delete(id);
        else ids.add(id);
      }
    },
    onError: () => undefined,
  });
  const lease = client.acquireStreams([getAuditLogStream(months)]);
  try {
    await lease.waitForSync(AbortSignal.timeout(SYNC_TIMEOUT_MS));
  } finally {
    lease.release();
    unlisten();
  }
  return [...ids];
}
