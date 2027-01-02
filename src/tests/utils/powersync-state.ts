import fs from "node:fs";

import type { TestInfo } from "@playwright/test";
import { Client } from "pg";

// The storage database of docker/powersync/service.yaml, on the same server as the one of the app
const POWERSYNC_STORAGE_DATABASE = "powersync_storage";
const TIMEOUT_MS = 5_000;
const WRITE_CHECKPOINTS_COUNT = 10;

// A page waits for PowerSync to reach the position (`lsns`) of the checkpoint it requested. A `last_checkpoint_lsn` past
// it means PowerSync got there and did not tell the page. With one before it, a `walInsertLsn` ahead of `walFlushLsn`
// means Postgres has not flushed the message that moves PowerSync on, so it was never sent. If they are equal, compare
// `sent_lsn`: Postgres did not send it, or PowerSync did not process it
const POWERSYNC_STATE_QUERY = `
  SELECT
    clock_timestamp() AS "readAt",
    pg_current_wal_insert_lsn() AS "walInsertLsn",
    pg_current_wal_lsn() AS "walLsn",
    pg_current_wal_flush_lsn() AS "walFlushLsn",
    (SELECT jsonb_agg(r) FROM (
      SELECT application_name, state, sent_lsn, write_lsn, flush_lsn FROM pg_stat_replication
    ) r) AS "replication",
    (SELECT jsonb_agg(s) FROM (
      SELECT id, state, last_checkpoint, last_checkpoint_lsn, last_checkpoint_ts FROM powersync.sync_rules
    ) s) AS "syncRules",
    (SELECT jsonb_agg(w) FROM (
      SELECT * FROM powersync.write_checkpoints
      ORDER BY checkpoint_requested_at DESC NULLS LAST LIMIT ${WRITE_CHECKPOINTS_COUNT}
    ) w) AS "writeCheckpoints"
`;

async function readPowerSyncState(): Promise<unknown> {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = POWERSYNC_STORAGE_DATABASE;
  const client = new Client({
    connectionString: url.href,
    connectionTimeoutMillis: TIMEOUT_MS,
    query_timeout: TIMEOUT_MS,
  });
  try {
    await client.connect();
    return (await client.query(POWERSYNC_STATE_QUERY)).rows[0];
  } finally {
    await client.end();
  }
}

// Saved with the results of the test, which CI uploads when it fails
export async function savePowerSyncState(testInfo: TestInfo) {
  // Failing here would hide the checks that run after the test
  const state = await readPowerSyncState().catch((error: unknown) => ({ error: String(error) }));
  fs.writeFileSync(testInfo.outputPath("powersync-state.json"), JSON.stringify(state, null, 2));
}
