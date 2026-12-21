# SSR read path: PowerSync Direct (PR 1256) against Postgres subsets

A self-contained repro for one question: for the rows a server render needs, is it faster to ask Postgres for the
subset the query reads (what ResanoRP does today), or to sync the streams with a request-scoped PowerSync client, as
[powersync-js PR 1256](https://github.com/powersync-ja/powersync-js/pull/1256) does ("approach 2")?

It does not need ResanoRP's source, only Docker and Bun. The data is generated.

## What it compares

Both paths run the same TanStack DB live queries through `DbClient.preloadLiveQuery`, like a route loader, and dehydrate
the result. Only where the rows come from differs:

| Path | Rows come from | Like |
| --- | --- | --- |
| A `postgres` | one `SELECT` per table with the `WHERE` the query needs (`id <= 10`, ...) | `loadTableSubset` in ResanoRP |
| B `powersync` | a new `PowerSyncClient` per render that syncs each table's stream from scratch, then waits for it | the PR's `snapshot()` |

B uses the PR's exact dependencies: `@tanstack/powersync-direct-db-collection` `1.0.0-rc.1.3` over `@tanstack/db`
`1.0.0-rc.1.8`, in eager mode (`streams: [{ name: table }]`), as the PR's demo does. The sync config has one
unparameterized `SELECT *` stream per table, as ResanoRP's `docker/powersync/sync-config.yaml` does.

Two scenarios: `small` (the first 10 of 140 clients) isolates the cost of a client per render; `page` (the first 10
of 3,647 parts, with their delivery note lines and references, 3,647 + 26,868 + 4,149 rows in the tables) has the
shape of a list page. Paths take turns per run, in alternating order, after one warm-up.

## Run

```sh
cd benchmark/ssr-direct-repro
bun install
bun run up        # Postgres 16 + PowerSync 1.28.1, seeded; ports 55471 and 58071
bun run bench     # 7 runs per scenario; bun bench.ts <runs> <scenario filter>
bun run down      # also deletes the volumes
```

`PRELOAD_TIMEOUT_MS` (default 30000) is the wait before a render gives up, `5000` in ResanoRP and in the PR's demo.

## Result (one run, Windows 11, Docker Desktop, Bun)

| Scenario | A postgres | B powersync | Rows in the page |
| --- | --- | --- | --- |
| small: 10 of 140 clients | 8 ms | 30 ms | 10 / 10 |
| page: 10 parts with lines and references | 21 ms | 1,628 ms | 29 / 29 |

The same comparison inside ResanoRP (parts list, 101,239 rows in 26 tables, its real query reading about 14 tables) was
554 ms against 7,567 ms median (5 interleaved requests; B was my port of the package's logic, see below). A small
table costs about 20 ms more with B, so the time is the download of whole tables, not the connection.

## Related

[TanStack/db PR 2595](https://github.com/TanStack/db/pull/2595) documents path A for the PowerSync Direct adapter: the
route loader reads from the backend into local-only collections with the same access rules as the Sync Streams,
preloads the live query, dehydrates only the query results (`shouldDehydrateCollection: () => false`) and hydrates the
browser with the same collection ids, query key and query definition. The hydrated result does not fill the collection,
so a row is edited only after it syncs. B is PR 1256's demo, which syncs on the server instead.

## Pending to check

- **The real package inside ResanoRP.** The app measurement used a port of the package's eager logic on the app's own
  `@powersync/standalone-client`. `1.0.0-rc.1.3` of the package depends on `@tanstack/db` `1.0.0-rc.1.8`, the app's
  version, so the versions do line up (only the latest, `rc.1.5`, needs `rc.1.10`). The app's collections are its own,
  though (schema, tRPC mutation handlers, Postgres fallback in `base.ts`), so using the package means rewriting them.
  Rerun the app measurement that way.
- **Equal results.** Both paths return the same row counts, but `bench.ts` does not compare the rows. The dehydrated
  size differs a little (1,634 against 1,584 B; 5,754 against 5,431 B), likely Postgres types against SQLite ones. Add
  an assertion that the results are equal.
- **Path A is hand-written SQL**, not `loadTableSubset`, so its translation of filters, sorting and access rules is not
  measured. It understates A by a few milliseconds.
- **Parameterized streams with on-demand `getSubscriptions`.** The PR's on-demand mode could download only the rows a
  query needs, which is the one way approach 2 may compete. Untested, as the sync config has none. Add streams such as
  `part_by_range(min, max)` and a scenario for them.
- **The timeout.** Checked: with `PRELOAD_TIMEOUT_MS=500 bun bench.ts 3 page` the process survives and B reports the
  timeout (no unhandled rejection). The crash seen in ResanoRP's port came from the port missing a catch on the wait,
  which the package has. The timer fires late, though: a successful render took 730 ms under a 500 ms limit, because
  applying the rows blocks the event loop.
- **Freshness.** Path A reads Postgres, B reads PowerSync's last checkpoint, which can lag. Neither is checked, and
  TanStack/db PR 2595 documents the same caveat for a server read that is newer than replication.
- **Run to run.** The `page` scenario took 1.6 s for B in one run and 0.7 s in another, so B's number needs several
  runs and an A/A control before it is quoted.
- **Concurrency.** Everything is serial. Each render opens a PowerSync connection and downloads tables; PowerSync's
  CPU was about 53% for one render stream in the app run. Measure N parallel renders.
- **Event loop.** `docs/ssr.md` found that a heavy loader makes every other request on the server wait. Time a static
  request while B renders.
- **Access rules.** B uses one token with no role. A per-user stream or an admin-only table (`audit_log` in the app)
  is not exercised.
- **Browser side.** Only the server read is timed, not hydration or the browser's own sync.
- **Noise.** One machine and no image swap, so there is no A/A control. The gap is far above the 8% between stacks
  seen before, but add a control (A against A) for smaller gaps.
- **Runtime.** It runs on Bun; the PR targets Node 24 with a `core-js` polyfill (`Map.getOrInsertComputed`).

## How it could be improved

- Seed size as a parameter (`rows=...`) to sweep from 1k to 100k rows and plot where B crosses A.
- Scenarios taken from the app's real loaders (treatment, production orders, sell order page) instead of one shape.
- A third path C, the PR's approach 3 (resume sync from the server's checkpoint), once it exists: the server syncs once
  per process and renders from memory, which removes the per-request download.
- A cached-client path: one long-lived `PowerSyncClient` shared by all renders, with the rows kept in memory (the
  behaviour of ResanoRP's browser Lite client). It trades the per-request cost for server memory and for access rules
  that depend on the user.
- Report p95 and max, not only the median, and write JSON so runs can be compared.
- Record the server's CPU time per render (`process.cpuUsage()`), PowerSync's CPU and the bytes it sends
  (`docker stats`), as the cost may matter more than the latency.
- Run the same scenarios through ResanoRP's app benchmark (`benchmark/benchmark-load.ts`) with the real package.
