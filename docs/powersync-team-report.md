# Self-hosted PowerSync + standalone client + TanStack DB: what we did, what we'd like to improve

## App

- An internal ERP for a small manufacturing workshop: sell orders, delivery notes, production orders, parts, invoices. A few users on a LAN, desktop browsers.
- Postgres with 35 tables and about 100k rows (sell order lines, delivery note lines and production orders are the big ones). Ids are integers; three link tables have composite keys.
- Moved from ElectricSQL to PowerSync in Nov 2026.

## Setup

- **Service**: `powersync-service` 1.28.1, self-hosted, unified mode, Postgres source and Postgres storage (a separate database on the same server). Development and tests run the Docker image. Production runs on Windows Server without Docker: the same version installed from npm (`@powersync/service-image`), run by Node under our own supervisor. Replicates as a dedicated `REPLICATION` role, publication `FOR ALL TABLES`, `max_slot_wal_keep_size=10GB`.
- **Sync config**: edition 3, **one stream per table, no `auto_subscribe`**: `SELECT *, CAST(id AS TEXT) AS id FROM <table>` (4 tables build their text id from other columns). One table leaves out a column. Only `audit_log` has parameters: the months it subscribes to, and `auth.parameter('role') = 'admin'`.
- **Auth**: no user login. The app server signs one HS256 JWT (1 h) with a shared `sub`, so every browser is the same PowerSync user and syncs every row, except `audit_log`, which only an admin session's token (`role: admin`) gets.
- **Client**: `@powersync/standalone-client@0.1.3` (in memory, online only, one client per tab), with our own TanStack DB collection adapter (`@tanstack/db` 1.0.0-rc.1.7) for integer keys. A collection leases its table's stream while a live query uses it, so the client opens one HTTP stream with the union of the leased streams and restarts it when that set changes.
- **Reads, Postgres first**: collections run in TanStack DB's on-demand mode. Until PowerSync has brought a table, each query's subset (filter, order, limit) comes from Postgres, through our own server function that compiles it to SQL. It refuses a filter Postgres would not answer with exactly the same rows, or more than 20,000 rows, and that query then waits for PowerSync. When the table's stream is synced, it replaces those rows and every later subset is answered from memory. A row Postgres returned that PowerSync did not bring is removed only after a requested checkpoint confirms the sync is newer than the Postgres read. The server function has to repeat the sync config's access rules by hand (`audit_log`, the printer password).
- **Server rendering**: the server renders every route. Nine routes preload their live queries from Postgres in the loader and arrive with their rows. The production orders table and the treatment page wait for PowerSync instead, as their joins would read whole tables from Postgres.
- **Writes**: not through the upload queue. Optimistic mutation → tRPC → Drizzle transaction → Postgres, then `confirmWrites()` (a **checkpoint request** and a wait until it is applied), so TanStack replaces optimistic rows with synced ones in one render.
- **Compaction**: the service never compacts on its own. Development and tests run `compact` every 10 minutes in a sidecar; production runs it after the nightly backup, at startup and after a data import.
- We tried `@powersync/web` + `@tanstack/powersync-db-collection` (SQLite in OPFS) first. Every first load took ~17 s while it filled SQLite, and the e2e suite ran 2.5× slower. Standalone removed that.

## What the queries do

- All reads are TanStack DB live queries: joins across 3 to 8 tables, `groupBy` aggregates (quantity produced, pending lines per order, machines per production order), filters, sorting and pagination.
- A page reads 7 to 19 tables, and every page reads `sell_order` and `sell_order_line` (measured 2026-11-13).
- The heaviest page is production orders: about 2,800 orders joined to sell order lines, sell orders, parts, part production, treatment shipments/receptions and machines, of which about 50 are shown. We filter candidates before the joins, and the count and the rows share one filtered live query collection. Query CPU of the default view: 920 → 330 ms on the benchmark data, then 399 → 222 ms on a newer copy of the shop's data.

## Measurements (production builds, 101,239 rows, localhost)

The numbers come from our benchmark: [`benchmark/`](https://github.com/Jaime02/ResanoRP/tree/master/benchmark). A Playwright script drives the UI and times each page until its data stops changing. Each branch runs as a production build on its own stack, with the same database restored on every stack. The targets take turns load by load, the builds are swapped between the stacks, and every target must show the same row counts. Raw outputs are in `benchmark/results/`, and `benchmark/tools/` has the probes we used: the service alone, sync request timelines, and CPU profiles. The data is in the repo too: `benchmark/bench-anon.dump`, a real shop's database anonymized by `benchmark/anonymize.sql`. `benchmark/README.md` has the steps to rerun everything, from a clone. The SQLite attempt is the tag `bench-powersync-sqlite`.

The last run against Electric (runs 25–26) compares Electric, PowerSync with full tables only, and PowerSync with Postgres first:

|                                    | Electric (on-demand subsets) | PowerSync, full tables | PowerSync, Postgres first |
| ---------------------------------- | ---------------------------- | ---------------------- | ------------------------- |
| Cold page load, sum of 10 pages    | 8.0 s                        | 19.0 s                 | 11.2 s                    |
| In-app navigation session          | 6.1 s                        | 4.2 s                  | 2.9 s                     |
| Sent per cold page load (all data) | 2.4–15.5 MB                  | 4.4–6.9 MB             | 5.1–9.1 MB                |
| JS heap                            | 13–68 MB                     | 75–144 MB              | 77–144 MB                 |

- Navigation is faster with PowerSync, because tables stay in memory. With full tables only, a first load was 2.4× slower, because every page downloads each table it reads in full, again on each load and in each tab. Postgres first closed most of that gap, but still downloads every table in full in the background, so it sends more than either.
- Since then, each change was measured against the build before it, so the numbers below do not add up to a new total, and no run compares the current build with Electric. Cold loads: production orders 2.89 → 1.88 s and treatment 1.84 → 1.66 s (waiting for PowerSync), the delivery notes list 2.24 → 0.29 s, create delivery note 2.43 → 0.28 s, sell orders 0.74 → 0.32 s, invoicing 0.52 → 0.17 s, the parts list 0.56 → 0.26 s, the part page 0.33 → 0.11 s and the delivery note page 0.34 → 0.09 s (server rendering).
- **The service is the download bottleneck**: about 60k ops/s, its Node process at 110–130% CPU, Postgres at 18%. zstd, gzip and no compression all take the same time.
- **Compaction matters a lot**: five rounds of updating every row of the two largest tables left 595,859 ops for the same 101,239 rows. The sell order pages went from 2.3–2.7 s to 8.1–8.8 s and from 4.4–4.9 MB to 14–16 MB sent: time and bytes follow the ops, not the rows. `compact` (86 s) brought the store back to the speed of a fresh snapshot, within 6%. A fresh snapshot holds one op per row. (Measured with full tables only.)

## What we tried

| Idea                                                                                                                           | Result                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compression at the proxy                                                                                                       | Not needed: the service already compresses by `Accept-Encoding`                                                                                                                                                              |
| Subscribing to every stream at startup                                                                                         | Navigation got faster, first loads slower (1.6 → 2.9 s); rejected                                                                                                                                                            |
| Inline script that replays the page's last sync request before the JS loads                                                    | Reloads 3% faster, no effect on first visits; removed (it depended on the request format and rewrote `client_id`)                                                                                                            |
| Faster row conversion                                                                                                          | 2–3% of a load; not worth it                                                                                                                                                                                                 |
| Committing all the tables of a checkpoint in one TanStack DB transaction                                                       | 24% faster on the heaviest page; kept. Needs a patch to `@tanstack/db` (`withPublicationContext`)                                                                                                                            |
| Bringing 5 related tables into the first request                                                                               | Lines show with their final statuses 250 ms sooner (10 lines), the rows themselves ~100 ms later; no wrong UI while the second request was missing. Kept                                                                     |
| Postgres first, the PowerSync stream replaces the rows (runs 25–26)                                                            | Cold detail pages 1.5–2.1 s → 0.28–0.38 s (Electric 0.34–0.45 s), cold 10 pages 19.0 → 11.2 s (Electric 8.0 s), but production orders 44% and treatment 9% slower. Merged 2026-11-27; those two pages now wait for PowerSync |
| At most 1,000 rows per Postgres subset (run 33)                                                                                | Production orders 3.2 → 1.8 s, but sell orders +0.9 s and invoicing +1.6 s: for counts, Postgres answering the whole table beats PowerSync. Rejected                                                                         |
| A server-rendered query keeps its rows until PowerSync has the table, instead of loading them again from Postgres (runs 43–49) | 2.4–4 MB less per load, same time to data, but an edit on such a page failed: `collection.update` throws for a row the collection does not hold yet. Rejected                                                                |
| Parameterized streams (`sell_order_by_id`, `sell_order_line_by_sell_order`)                                                    | About 11 ms at the service, against about 540 ms for the two full tables (`benchmark/tools/probe-subscriptions.ts`; the two test streams are not in the repo's sync config). Not adopted                                     |

## What we already checked in your docs and code

- **Compaction**: self-hosted has to schedule `compact` itself. The docs suggest hourly runs on storage version 4 and give no cadence for version 2, the only one Postgres storage offers; Cloud compacts daily. Every 10 minutes brings a churned store back to the speed of a fresh one.
- **Writes**: tRPC followed by `confirmWrites()` is the client's documented pattern for backend writes. Holding checkpoints back until the write lands is by design.
- **Ids**: `SELECT *, CAST(id AS TEXT) AS id` follows the documented aliasing rule (the last column with a name wins).
- **Shared `sub`**: the service tracks write checkpoints per user and `client_id`, and each tab has its own client id, so confirmations don't mix.
- **By design**: the standalone client keeps no persistence, no multi-tab sharing and no offline writes.

## Questions

1. **Initial sync throughput.** About 60k ops/s per connection, CPU-bound in the service. Can we raise it: service settings, a newer version, MongoDB storage instead of Postgres, more replicas behind the proxy?
2. **Loading only the rows a query needs.** We answer each query's first rows from Postgres with our own server function, which repeats the sync config's access rules by hand, and every table still downloads in full afterwards. Is there a recommended pattern for TanStack DB, e.g. a parameterized stream per query or detail page next to the full-table streams? If a row is in two subscribed streams, is it downloaded twice, once per bucket?
3. **Priorities in the standalone client.** It accepts a per-stream `priority` and applies rows from priority checkpoints, but `waitForSync()` only resolves on a complete checkpoint (still so in 0.1.3). Is per-priority readiness planned, so the tables of the first render can show before the rest of the same request?
4. **Standalone client roadmap.** `release()` has a TODO for a TTL (still in 0.1.3), so a stream released on navigation is downloaded again on return. Is that planned? And how stable is the `standalone` API of `@powersync/shared-internals` it builds on?
5. **One checkpoint, one TanStack DB transaction.** We patch `@tanstack/db` to commit all the tables of a checkpoint together (24% faster on the heaviest page). Will an official adapter for the standalone client do this? I opened a PR to export `withPublicationContext` so it can: https://github.com/TanStack/db/pull/2440 (open as of 2026-12-09).
6. **Anything else** you would change for a small LAN app with about 100k rows that wants fast first loads.
