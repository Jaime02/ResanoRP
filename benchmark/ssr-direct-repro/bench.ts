// Server-render read path, two ways, over the same live queries (see README.md)
//   A  "postgres": what ResanoRP does today. Each query asks Postgres for the rows it needs (a subset), TanStack DB
//      runs the live query over them.
//   B  "powersync": what powersync-js PR 1256 does. A request-scoped PowerSyncClient syncs the streams from scratch,
//      and TanStack DB runs the live query over the whole tables.
// Usage: bun bench.ts [runs=7] [scenario filter]
import "core-js/actual/map/get-or-insert-computed.js";
import { createHmac } from "node:crypto";

import { BasicIndex, DbClient, collectionOptions, count, eq, lte, sum } from "@tanstack/db";
import type { InitialQueryBuilder } from "@tanstack/db";
import { PowerSyncClient, powerSyncCollectionOptions } from "@tanstack/powersync-direct-db-collection";
import pg from "pg";

const POWERSYNC_ENDPOINT = "http://127.0.0.1:58071";
const POWERSYNC_KEY = "ZGVtby1vbmx5LWxvY2FsLXBvd2Vyc3luYy1zc3ItcHJvb2Y";
const PRELOAD_TIMEOUT_MS = Number(process.env.PRELOAD_TIMEOUT_MS ?? 30_000);
const pool = new pg.Pool({ connectionString: "postgres://postgres:demo@127.0.0.1:55471/app" });

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function token() {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "HS256", kid: "bench", typ: "JWT" })}.${encode({ aud: "powersync", exp: now + 3600, iat: now, sub: "bench" })}`;
  return `${unsigned}.${createHmac("sha256", Buffer.from(POWERSYNC_KEY, "base64url")).update(unsigned).digest("base64url")}`;
}

type TRow = { id: string } & Record<string, string | number>;
type TSource = (table: string, subset: { where: string; params?: Array<unknown> }) => ReturnType<typeof collectionOptions>;

// A: the rows of the subset the query needs, from Postgres, as ResanoRP's loadTableSubset answers them
function postgresSource(): TSource {
  return (table, { where, params = [] }) =>
    collectionOptions({
      id: `${table} ${where}`,
      getKey: (row: TRow) => row.id,
      syncMode: "eager",
      autoIndex: "eager",
      defaultIndexType: BasicIndex,
      sync: {
        rowUpdateMode: "full",
        sync: ({ begin, write, commit, markReady }) => {
          void pool.query(`SELECT *, id::text AS id FROM "${table}" WHERE ${where}`, params).then(({ rows }) => {
            begin();
            for (const row of rows) write({ type: "update", value: row as TRow });
            commit();
            markReady();
          });
        },
      },
    } as never);
}

// B: the whole table, from a PowerSync client of this one render
function powerSyncSource(): TSource {
  const client = new PowerSyncClient({ endpoint: POWERSYNC_ENDPOINT, getToken: token });
  return (table) =>
    collectionOptions(
      {
        ...powerSyncCollectionOptions<TRow>({ id: table, table, client, parse: (row) => row as TRow, streams: [{ name: table }] }),
        autoIndex: "eager",
        defaultIndexType: BasicIndex,
      } as never,
    );
}

type TScenario = { name: string; queries: (source: TSource) => Array<{ queryKey: Array<unknown>; query: (q: InitialQueryBuilder) => unknown }> };
const scenarios: Array<TScenario> = [
  {
    // Small table: the cost of a request-scoped client, nothing else
    name: "small: first 10 of 140 clients",
    queries: (source) => {
      const clients = source("client", { where: "TRUE" });
      return [{ queryKey: ["clients"], query: (q) => q.from({ client: clients }).orderBy(({ client }) => client.name).limit(10) }];
    },
  },
  {
    // The shape of the parts list: the first 10 parts, each with its lines. B downloads 3,647 + 26,868 + 4,149 rows
    name: "page: first 10 of 3,647 parts with their lines and references",
    queries: (source) => {
      const parts = source("part", { where: "id <= 10" });
      const lines = source("delivery_note_line", { where: `"partId" <= 10` });
      const references = source("part_reference", { where: `"partId" <= 10` });
      return [
        {
          queryKey: ["parts"],
          query: (q) =>
            q
              .from({ part: parts })
              .where(({ part }) => lte(part.id, 10))
              .leftJoin({ line: lines }, ({ part, line }) => eq(part.id, line.partId))
              .groupBy(({ part }) => [part.id, part.description])
              .select(({ part, line }) => ({ id: part.id, description: part.description, lines: count(line?.id), quantity: sum(line?.quantity) })),
        },
        {
          queryKey: ["references"],
          query: (q) => q.from({ reference: references }).where(({ reference }) => lte(reference.partId, 10)),
        },
      ];
    },
  },
];

async function render(scenario: TScenario, makeSource: () => TSource) {
  const db = new DbClient({ runtime: "server" });
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(scenario.queries(makeSource()).map(async (query) => db.preloadLiveQuery(query as never))),
      new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timeout ${PRELOAD_TIMEOUT_MS} ms`)), PRELOAD_TIMEOUT_MS))),
    ]);
    const state = db.dehydrate({ shouldDehydrateCollection: () => false });
    const rows = (state.liveQueries ?? []).reduce((total, query) => total + (query.snapshot?.rows.length ?? 0), 0);
    return { ms: performance.now() - started, rows, bytes: JSON.stringify(state).length };
  } finally {
    clearTimeout(timer);
    await db.cleanup();
  }
}

const [runsArgument = "7", filter = ""] = process.argv.slice(2);
const median = (values: Array<number>) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const paths = [
  { name: "A postgres", makeSource: postgresSource },
  { name: "B powersync", makeSource: powerSyncSource },
];
for (const scenario of scenarios.filter(({ name }) => name.includes(filter))) {
  const samples = new Map(paths.map(({ name }) => [name, [] as Array<Awaited<ReturnType<typeof render>> | Error>]));
  // Run 0 is a warm-up. The paths take turns, in alternating order
  for (let run = 0; run <= Number(runsArgument); run++) {
    for (const path of run % 2 === 0 ? paths : [...paths].reverse()) {
      const sample = await render(scenario, path.makeSource).catch((error: Error) => error);
      if (run > 0) samples.get(path.name)!.push(sample);
    }
  }
  console.log(`\n${scenario.name}`);
  for (const [name, results] of samples) {
    const ok = results.filter((result): result is Awaited<ReturnType<typeof render>> => !(result instanceof Error));
    const failed = results.length - ok.length;
    console.log(
      name.padEnd(12),
      ok.length === 0 ? "all failed" : `median ${Math.round(median(ok.map(({ ms }) => ms)))} ms  min ${Math.round(Math.min(...ok.map(({ ms }) => ms)))} ms  rows ${ok[0]!.rows}  dehydrated ${ok[0]!.bytes} B`,
      failed > 0 ? `failed ${failed}/${results.length}: ${(results.find((r) => r instanceof Error) as Error).message}` : "",
    );
  }
}
await pool.end();
process.exit(0);
