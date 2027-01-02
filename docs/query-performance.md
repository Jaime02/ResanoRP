# Query and load performance

What was made faster, why it works, how it was checked and what was tried and dropped. The migration itself and the
first benchmark are in `docs/powersync-migration.md` (§10 and §11); this file is about the live queries and the page
loads built on them. Dates are 2026-11-13 to 2026-11-14, apart from §9 (2026-12-07) and §10 (2026-12-11 to 2026-12-12).

## 1. Where the time goes

A page load on the PowerSync branches has three costs, in this order of size for the slowest pages:

1. **Live query graphs.** TanStack DB (1.0.0-rc.1.7) compiles each live query into an incremental dataflow (D2). Every
   `join` hashes **all the rows of both sides**, and every `groupBy` aggregates all the rows of its input, whatever the
   `where`, `orderBy` and `limit` that come after keep. The cost of a query is the number of rows that enter its joins,
   not the number that come out. It is paid on the first run, and again each time a table changes.
2. **Download and parsing.** The service sends about 60,000 operations per second (CPU bound, compression makes no
   difference) and the vendored client parses them while it receives. Lite downloads every table a page reads, in full.
3. **React.**

On production orders, with every table already in memory, the live queries alone took ~1.1 s of a 2.5 s load. Only 48 of
the 2,761 production orders are shown, so almost all of that work was joining rows that the status filter then threw
away.

The rule behind every change below: **discard rows before the joins that do not need them, and do not join a table
nothing reads.**

## 2. Production orders: filter by status before the joins (powersync, powersync-lite)

`src/queries/production-order.ts`, `buildFilteredProductionOrders`.

**Before.** Every production order was joined to its sell order line, sell order, part, treatment totals and machine
count, and only then did the status `where` keep the pending and in-production ones (about 50 of 2,761).

**After.** For the statuses that only depend on the production order itself, a candidate subquery discards the rest
first, and the main query inner-joins to it:

- `productionOrderStatusCandidates` gives, for `Deleted`, `InProduction` and `Pending`, a predicate that needs only the
  production order, the quantity produced (`part_production`) and the machines assigned to it. The full status
  predicates still run afterwards, so the candidates only have to be a superset.
- `hasProducedEnough` was split out of `isProducedProductionOrder`, and `isUnproducedCandidate` is "not deleted and not
  produced enough". An unproduced order can be pending or in production, so nothing is lost.
- `statusCandidates` is `ownProductionOrders` (the `partId` and `quantity` filters, which reach the collection before any
  join) joined to `producedQuantities` and left-joined to `assignedMachineCounts`, filtered by the OR of the predicates
  and projected to `{ id }`. `buildFilteredProductionOrders` then does
  `innerJoin({ statusCandidate: candidates }, ...)`, so the sell order lines, sell orders, parts and treatment totals are
  joined for ~50 rows, not 2,761.
- If any selected status has no candidate predicate (completed, in treatment and so on, which keep most rows),
  `statusCandidates` returns `undefined` and the query is exactly what it was before.
- `producedQuantities(q)` and `assignedMachineCounts(q)` were extracted so the candidates and the main query share them.

Why it works: the expensive joins now receive ~50 keys. The cheap part, one `groupBy` over `part_production` and one over
`machine`, still sees every row, but those tables are small next to the four joined ones.

Things that look equivalent and are not:

- **Reading the candidates once** (`q.from({ productionOrder: candidates })` selecting the whole row) was 2.4× slower
  on Lite: the dataflow then carries every column through the candidate stage. Only `{ id }` is projected, and the main
  query reads the collection itself.
- **Narrowing the candidate's columns further** gained nothing.
- **Alias collisions.** `assignedMachineCounts` uses the alias `statusMachine`, never `machine`, which the
  `assignedMachines` include of the table uses. A shared alias leaks the filter into the include and hides the assigned
  machines of the rows.

## 3. Sell orders: join only what is read (all branches)

`src/queries/sell-order.ts`, `buildFilteredSellOrders` and `sellOrderSelectProjection`.

**Before.** Every sell order was left-joined to its pending line counts (a `groupBy` over all sell order lines) and its
client, even with no filter that reads either.

**After.**

- `readsJoinedTables(filters)` is true when a status or a client name filter is present. When it is false the query is the
  collection plus its own filters (`id`, `receptionDate`, `partId`), with no join at all. This is the default view.
- A client name filter inner-joins the Clientes that match it (`matchingClients`) before anything else, so only their sell
  orders go through the other joins. Alone, it joins nothing more.
- With statuses, the joins are the same as before, in the same order: pending lines first, then the client whose deletion
  the status reads. The order matters: the first variant joined the client first and made the status views slower.
- Sorting by client name used to order by the client joined for the filters, which forces that join for every sell
  order. The sort now left-joins its own `sortClient`, and when a filter also reads joined tables, the filtered query is
  wrapped as a subquery (`q.from({ sellOrder: filtered.select(...) })`) so the sort only joins the clients of the rows
  that survived.
- The status filter's client alias stays `statusClient`, apart from the `client` include of the projection, for the same
  alias-leak reason as above.

## 4. Parts: one candidate row per part (powersync-lite, 2026-11-15)

`src/queries/part.ts`, `referencedPartIds` and `buildFilteredParts`.

**Before.** With a reference or client filter, every part was left-joined to all its references and their clients, and
the result was made `distinct()` again after the includes of the projection, since a part with several matching
references came out once per reference. A left join plus `isNull(partReference.deletedAt)` keeps no part without a
reference (`isNull(undefined)` is false), so it was an inner join already.

**After.** `referencedPartIds` filters the references and their clients on their own and projects a distinct
`{ partId }`, and the parts inner-join to it. A part now enters the projection once, so only the material join (which
still fans out) needs the final `distinct()`. The aliases are `referenceCandidate` and `referenceCandidateClient`, apart
from the `partReference` of the includes.

Same rows in the 11 states of the `part` suite of `query-bench`. Query CPU (Lite, medians of 5): reference 551 → 249 ms,
reference + material 454 → 199 ms, client 271 → 113 ms, client + reference 238 → 104 ms; the default view (92 ms) and the
description and material filters are unchanged. Not measured: page loads with the benchmark, and master, where the
subquery becomes its own subset request (see §5).

The other table hooks (invoices, pending delivery notes, part production history, pending prices, pending sell order
lines, clients, machines) take 1–60 ms on the same data and were left as they are.

## 5. Results

### Query CPU (Lite, every table already in memory, one process, medians)

| State                            | Before  | After  |
| -------------------------------- | ------- | ------ |
| production orders, default view  | ~920 ms | 330 ms |
| production orders, in production | 890 ms  | 187 ms |
| production orders, client name   | 1235 ms | 420 ms |
| sell orders, default view        | 179 ms  | 54 ms  |
| sell orders, part filter         | 554 ms  | 127 ms |

### Page loads (benchmark, ms until the tables show data that stays unchanged for 1.5 s)

Old and new builds of every branch ran side by side in one run, then the images were swapped between the stacks and the
two runs averaged, since the same build ran ~8% slower on the second stack. Each cell is the median of 5 loads. Row
counts matched on every target. Data: `benchmark/results/21-final-query-fixes.txt` and
`22-final-query-fixes-stacks-swapped.txt`.

| Page, mode                           | master (old → new) | powersync-lite (old → new) |
| ------------------------------------ | ------------------ | -------------------------- |
| production orders, cold              | 2479 → 2442        | 2141 → 1598 (0.75)         |
| production orders, warm              | 2621 → 2609        | 2174 → 1581 (0.73)         |
| production orders, in-app navigation | 2137 → 2146        | 1068 → 488 (0.46)          |
| sell orders, cold                    | 821 → 668 (0.81)   | 1414 → 1270 (0.90)         |
| sell orders, warm                    | 840 → 672 (0.80)   | 1376 → 1205 (0.88)         |
| sell orders, in-app navigation       | 946 → 505 (0.53)   | 1265 → 1137 (0.90)         |
| whole navigation session             | 5646 → 5250        | 4401 → 3728                |

The other eight pages stayed within the noise (0.96–1.05), as expected: their queries did not change. The delivery
notes and treatment queries were profiled too and have no query CPU problem.

### Why master has no production orders change

Master (Electric) loads each collection **on demand**: every subquery of a live query asks the server for its own subset
of rows. The candidate subquery adds subset requests but the joined tables are still requested for all production orders,
because on-demand loading of a join loads the related rows of every key before the `where` applies. So the change saved
no download, and half of the in-app navigations to the page waited about 3 s longer on the extra requests (one variant
was bimodal, 2.5 s or 5.5 s). Master keeps its original production orders query and takes only the sell orders change.
This is deliberate and is why the two columns above differ.

## 6. How it was checked

- **Same rows.** `benchmark/tools/query-bench/` loads the benchmark database into memory, mocks the collections,
  and runs the committed query file (`old/`) against the new one for 66 states (28 production orders, 18 sell orders,
  9 delivery notes, 11 parts: filters, statuses, pagination, sorts, count and rows queries). The output must be identical
  (`$collectionId` and `$key` are ignored, as they differ per run). `ONLY=<text>`, `TABLE=` and `QUERY=` narrow it.
- **Same pages.** `benchmark/tools/compare-tables.ts` loads 26 URL states (production orders by status, part,
  client name, page 3, sell orders by client name, part pages, ...) on the old and new builds and compares the text of
  the tables. Every state is identical on every branch, with no console errors.
- **Same performance claim.** The benchmark above, interleaved and with swapped images (`benchmark/README.md`).
- **Not run:** the e2e `production-order.test.ts` that covers the status filters. It needs `bun run test:restart`, and
  should run before this is merged.

## 7. Other load gains and what did not work

Details, numbers and the benchmark setup are in `docs/powersync-migration.md` §10 and §11.

- **One graph run per checkpoint.** The live queries ran once per table a checkpoint brings, each time joining the
  tables that had arrived so far. `src/collections/base.ts` now commits all the tables of a checkpoint inside one
  TanStack DB publication (`withPublicationContext`, exported by the `@tanstack/db` patch). In an unminified build this
  made production orders 24% sooner. A `@tanstack/db` bump must recreate the patch (see `CLAUDE.md`).
- **Compaction.** The service never compacts. After five rounds of updating `sell_order_line` and `delivery_note_line`
  the store held 595,859 operations for 101,239 rows and the sell order pages took 8–9 s and sent 14–16 MB. The
  `powersync-compact` service keeps this bounded.
- **Rejected:** compression (the service already compresses by `Accept-Encoding`); leasing a page's streams when the router
  is created (first loads got slower); an early sync request replayed from the document (3% on reloads, 110 lines tied to
  the client's request format); optimising row conversion (2–3% of a load).
- **Proof of concept, merged 2026-11-27 with access rules and server rendering of the parts list** (branch
  `poc/progressive-collections`, then `progressive-collections`; `docs/powersync-migration.md` §13): collections in on-demand mode answered
  first from Postgres by a server function, and replaced by the PowerSync stream when it lands. Cold detail pages went
  from 1.4–2.0 s to 270–370 ms, the same as master (whose speed comes from on-demand subsets, not from server rendering),
  and the in-app navigation session from 4.7 s to 4.2 s. It made production orders (+27%) and treatment (+22%) cold loads
  slower, sent 2–4 MB more per load, and needs a SQL compiler for the subsets, validation, and an e2e run before it is
  real code.

## 8. Writing queries that stay fast

- A `where` after a join does not make the join cheaper. Put every filter on the collection's own columns before the first
  join, and filter by a cheap subset (a candidate `{ id }` subquery) before joining the expensive tables.
- Do not join a table only to use it in a branch that may not run. Build the joins from the filters that are present.
- A `groupBy` subquery aggregates its whole input. Keep its input small (a `where` inside it) and share one definition
  between the places that need it.
- Project only what the next stage reads. Carrying whole rows through a subquery costs more than re-reading the
  collection.
- Subquery and include aliases must be unique in a query: a repeated alias leaks `where` clauses between them.
- On a changed query, run `query-bench` for equal rows and the benchmark for time. In-process timings do not show
  download effects, and the benchmark does not show which query is slow: profile with `tools/profile-nav.ts` first.
- A change can help the PowerSync branches and hurt master, because on-demand loading turns every subquery into a request.
  Measure each branch.
- A pre-filter is only as cheap as its input. A candidate subquery over every row costs the same whatever the other
  filters keep, so give it the narrowing filters too (§9).
- Start a filter subquery from the rows it returns and join the matches to them, not the other way round (§9).
- The count and the rows of a table each run the whole filter. One live query collection that both read runs it once
  (§9).
- Before calling a variant faster, run an unchanged copy of the current query beside it: the same query varies by 10–20%
  between runs.
- A first load from Postgres only reads fewer rows if the filter is on the collection's own columns. A filter that needs
  a sum or a join runs in JavaScript over every row. When such a filter decides what a page shows, store the value in a
  column (§10).
- Before building one, count what the own-column filter keeps on real data. "Produced more than sent" alone kept 2,092
  orders that are never sent, so the part's coating had to be stored on the order too (§10).
- On a server, or before any table has loaded, an inner join loads the joined table whole. Use a left join where the
  query allows it, and run joins that only some filters read only when those filters are set (§10).
- A loader must also preload the queries a component builds from the preloaded rows (`preloadSellOrder`,
  `preloadPartProductionHistory`). Otherwise the page arrives incomplete and fills in only after hydrating (§10).
- A control repeated on every row that runs its own query (a combobox) sends one Postgres request per row until
  PowerSync has the table, and runs one more live query per row after that. Query only once it opens (§10).

## 9. Production orders: the Referencia search and one filter for the count and the rows (2026-12-07)

`src/queries/production-order.ts`. Query CPU in Bun over the `prisma` stack database (2,907 production orders, 4,193
references, 22,839 sell order lines, 2,867 part productions), every table in memory, medians of 15 interleaved runs, an
unchanged copy of the current query as a control. Every variant returned the same count and the same rows as the query
it replaced, in every state.

### The Referencia filter: what the popover shows

An order of a Pedido shows the Referencia of its Línea, any other order every Referencia of its Artículo.
`referencedProductionOrderIds` returns the ids of the orders that show a matching one: the matching references joined
to the orders of their Artículo, left-joined to the order's Línea, keeping a row when the order has no Línea or the
Línea has that reference, then `distinct()` (an Artículo can have several matching references). The old filter
inner-joined the Línea, so an order without one never matched.

Tried and dropped: an outer query that left-joins the Línea, a subquery of matching references and one of their
Artículos, and ORs them in a `where`. Same rows, 4–10 times slower with the statuses cleared (~50 → 350–540 ms): left
joins carry every order to the `where`, while the inner join discards them at once.

### The filters reach the status candidates

The status candidates of §2 ran over every order (~90 ms), and the count and the rows each ran them, whatever the
Referencia kept. `ownProductionOrders` now applies the Referencia filter too, so the candidates only compute the
statuses of the matching orders. When there are candidates, the main query starts from the collection joined to them
and does not apply those filters again: running the Referencia subquery in both made a one-character search 50%
slower.

| Search, default statuses | Before | After |
| ------------------------ | ------ | ----- |
| 3 characters             | 301    | 67    |
| full Referencia          | 272    | 59    |
| no match                 | 283    | 56    |
| "1" (1,985 orders match) | 342    | 418   |

The statuses cleared are unchanged. A character that matches most orders is slower: its candidates are almost every
order, after the Referencia subquery. The Cliente, Pedido and Artículo filters could reach the candidates the same way,
not tried.

### Start from the orders

`referencedProductionOrderIds` started from the references and joined their orders. Starting from the orders and
inner-joining the matching references (a subquery projecting `{ id, partId }`) is never slower and up to twice as fast
for a letter ("E": 200 → 113 ms, "A": 255 → 170 ms, default statuses). A digit gains 3–9% only: "1" matches 2,731
references and 1,985 orders, and that many rows cost the same in any order.

### One filter for the count and the rows

`filteredProductionOrders(filters)` is a collection definition (`collectionOptions`) whose config is a live query
collection (`liveQueryCollectionOptions`) of `{ id, producedQuantity }` of the filtered orders. Its id is built from
the filters, so the count and the rows query, built in the same render, get the same instance from the `DbClient` and
the filter runs once. The count reads it directly; the rows query joins the collection to it, sorts, pages and
projects.

| State                     | Before | After |
| ------------------------- | ------ | ----- |
| default view              | 399    | 222   |
| statuses cleared          | 462    | 375   |
| Completado                | 1391   | 742   |
| Completado, page 3        | 1251   | 684   |
| default + "1"             | 431    | 238   |
| statuses cleared + "1"    | 367    | 279   |
| Materia prima             | 169    | 108   |
| Cliente name "a"          | 422    | 314   |
| default + full Referencia | 59     | 51    |

What it needs, each found by a failure:

- **Bound sources.** The app's collections are definitions that only a `DbClient` turns into collections. A live query
  collection built from them throws "Collection descriptor ... requires a DbClient": its query goes through
  `prepareLiveQueryValue(query, dbClient)`, with the `dbClient` the definition's factory receives.
- **The same id twice.** `liveQueryCollectionOptions` makes up its own id (`live-query-3`) unless given the
  definition's, and the `DbClient` refuses a mismatch.
- **`gcTime: 1`**, as the hooks' own live queries. A live query collection keeps its graph 5 s by default, and every
  filter typed would keep one running. The `DbClient` keeps every collection it made, so a filter used again gets the
  cleaned-up instance back, which restarts with its rows (checked).
- **`distinct()` only where a join fans out** (Albarán and Materia prima), as before. `getKey` is the order id, so any
  other duplicate would be an error; the remaining joins are one row per order (the machine queue's primary key is
  machine and order).
- Rows that tie on every sort key (same width and shape) can come back in another order than before. The order between
  them was arbitrary already.

Not checked: the e2e suite, a page load in the browser, and a server render with a `partId` or `quantity` filter (the
only case the table queries on the server, since `usePowerSynced` is false there).

### The other tables

Count and rows queries alone, then together (ms, same data):

| Table, state             | Count | Rows | Both |
| ------------------------ | ----- | ---- | ---- |
| parts, default           | 24    | 90   | 100  |
| parts, Referencia "A"    | 65    | 150  | 206  |
| sell orders, default     | 33    | 25   | 63   |
| sell orders, Pendiente   | 136   | 153  | 279  |
| sell orders, Cliente "a" | 95    | 195  | 265  |
| delivery notes, default  | 45    | 55   | 89   |
| invoices, default        | 10    | 48   | 60   |

The shared filter can save at most the count's share: worth it for sell orders with a status or a Cliente and parts
with a Referencia, not for the default views. These four tables are preloaded on the server (`docs/ssr.md`), where a
live query collection source has not been tried: the preload's `DbClient` makes it, and the browser must then match the
query to the preloaded result. `referencedPartIds` (§4) starts from the references, like the old production order
filter, and might gain from starting from the parts; not measured.

### Benchmark setup

`benchmark/tools/query-bench/setup.ts` mocks `isPowerSynced`, `untilPowerSynced` and `usePowerSynced`, without which
the production orders hook returns no query. To measure variants, copy the query file next to it, change the copy and
import both; `captureQueries` hands over the live queries a table hook builds.

## 10. Production orders with rows from the server (2026-12-11 to 2026-12-12)

The goal was the production orders list arriving with its rows, as the other lists do. Its first loader was dropped
after runs 56–57: a server render spent about 1.5 s of CPU in TanStack DB, and the app process serves the JavaScript
too, so every other request waited meanwhile (`docs/ssr.md`).

### Where the server time went

Not in the number of requests: loading each table whole, in one request, took as long as the 25 subset requests. The
time went in rows. A cold server loaded about 34,500 rows (`production_order` and `part` twice each, and every
`part_production`) to show 10 of the 48 unproduced Órdenes de producción out of 2,761. There were three causes:

1. **The status needs a sum.** Every status reads the produced quantity, a `groupBy` over `part_production`, which
   Postgres cannot answer as a subset. So every production and every order was loaded, and the status was worked out
   in JavaScript.
2. **An inner join on empty collections loads the joined table whole.** For an inner join TanStack DB makes the main
   collection the active side only if it holds fewer rows than the joined one when the query compiles
   (`getActiveSource`). On the server both are empty, so it takes the joined side: it loads `part` whole, then looks up
   the Órdenes de producción of every one of them. A left join always keeps the main side active.
3. **Joins that only some statuses read ran for all of them.** The Artículo, its Tratamientos and the sent and
   received quantities matter only for Completado, En tratamiento and Pendiente de tratamiento.

### What worked

- **A stored total: `production_order.totalProducedQuantity`.** A trigger on `part_production` keeps it up to date
  (migration `20261211232417_production_order_total_produced_quantity`). The status candidates (Pendiente, En
  producción, Eliminado) are now conditions on the order's own columns. `loadTableSubset` translates them, including a
  comparison of two integer columns (`src/db/functions/table-subset.ts`; Postgres and TanStack DB both give null when
  either side is null). So Postgres returns only the unproduced orders. Rows loaded: 34.5k → 13.2k.
- **Join only what the filter reads.** The inner join with the Artículo and the sent and received sums now run only
  when the status filter has Completado, En tratamiento or Pendiente de tratamiento (`TREATMENT_STATUSES`). The other
  status joins are left joins, so the order stays the active side. Rows loaded: 13.2k → 6,783 in 25 requests. A warm
  server render went from 702 ms wall and 953 ms CPU to 95 ms and 109 ms.
- **The browser gains too.** `query-bench` gave the same rows in all 28 production order states. Times with every
  table in memory, before → after, in ms:

  | State                    | Before | After |
  | ------------------------ | ------ | ----- |
  | default page             | 165    | 62    |
  | no filters               | 171    | 123   |
  | Completado               | 400    | 326   |
  | En tratamiento           | 231    | 191   |
  | Pendiente de tratamiento | 260    | 174   |
  | Pedido eliminado         | 302    | 115   |
  | every status             | 428    | 343   |

- **The loader is back, without streaming** (`src/routes/production-order/index.tsx`). It calls `loadLiveQueryRows`,
  which returns the rows of `productionOrderTableQueries` by name. Unlike `preloadLiveQueries`, the browser does not
  run those queries from Postgres meanwhile, as that read whole tables. The table shows the server's rows until
  PowerSync has brought its tables and both the count and the rows queries are ready. Waiting for just one of the two
  queries made the skeleton flash when PowerSync arrived. Meanwhile every action works except "Eliminar": assigning
  inserts into a collection that need not be loaded, and unassigning and restoring call tRPC, but a delete needs the row
  in the production order collection, which only PowerSync fills.
- **A virtualized table now renders on the server** (`src/components/table/virtualized-rows.tsx`). It used to render
  0 rows there, for two reasons:
  - react-virtual measures the viewport, and a server has none. `initialRect` (1080 px) gives the server render and the
    first browser render the same rows.
  - On hydration the rows mount with their tbody, and React sets the tbody's ref only after the rows' layout effects
    run. So the virtualizer found no scroll element and showed no rows until something else rendered the table again.
    An effect now renders once more when the scroll element is missing.
- **Result.** Runs 58–59 (`benchmark/README.md`), plus a first-rows probe that loaded each stack 5 times cold and then
  swapped the stacks. The rows show at 249 ms instead of 1,668 ms. The "Asignar" buttons appear at 1,830 ms instead of
  1,668 ms, because hydration waits for the server's rows (hydrated at 470 instead of 286 ms) and PowerSync starts
  after it. Each load sends 312 KB more. Kept.
- **The actions with the server's rows.** In runs 58–59 the table was read-only until PowerSync. It now shows the
  "Asignar" buttons with the server's rows, and only "Eliminar" waits. Runs 60–61, against the read-only build, both
  with every loader: a cold load is done at 548 ms instead of 1,839 ms (warm 429 instead of 1,768), as nothing on
  screen changes when PowerSync arrives. The cost: each row's machine combobox queries the machines with its own
  filters, closed or not, and before PowerSync every one of those queries goes to Postgres. That is about 20 requests at
  hydration, 206 KB more per load, and hydration 67 ms later. Navigation came out 54 ms slower too, though it runs the
  same code in both builds.
- **The machine combobox loads on open** (`src/components/combobox/machine.tsx`). It queries the machines only once it
  opens, or when it shows a chosen machine (the Máquina filters). The shared `Combobox` reports `onOpenChange` for it.
  Runs 62–63: a cold load is done at 519 ms instead of 550 (warm 396 instead of 413), with 121 KB less sent. Navigating
  to the page takes 1,340 ms instead of 1,488, as the closed comboboxes no longer run their queries in memory either.

### The same lesson on the sell order page (2026-12-12)

Its loader preloaded the sell order but not the production statuses of its lines. So the server's page showed each line
without its status, and the browser loaded the statuses after hydrating, in about 25 small requests. `preloadSellOrder`
(`src/queries/sell-order.ts`) now preloads the sell order, then builds the status query from the ids of its lines,
exactly as the table does, and preloads that too. Runs 60–61: done at 84 ms cold instead of 415 ms (warm 66 instead of
294), with the same hydration time and bytes.

### What did not work

- **Sync stream priorities.** A page already subscribes only to its own tables. The client also marks a stream synced
  only when a checkpoint is complete, so a priority cannot bring one table sooner.
- **Fewer requests.** Loading each table whole took the same time as the subset requests. Only the row count matters.
- **A left join for the sort's Artículo.** It saved about 30 ms of the server render, but made the broad browser views
  up to 40% slower (no filters: 147 → 240 ms in memory), so it stays an inner join. Because of it, the server still
  loads `part` whole (3,647 rows) and the 2,761 orders it looks up.
- **Always left-joining the Artículo for the statuses.** The treatment statuses got 15–20% slower in memory, so the
  join only runs for them.
- **Running the count and the rows queries one after the other on the server.** No gain.
- **Streaming the rows** (runs 56–57). The CPU blocks the same process that serves the JavaScript, so the page did not
  hydrate sooner.

### Traps of the stored total

- The trigger is `ENABLE ALWAYS`. The test seed, the environment reset, the RAIO import and `benchmark/anonymize.sql`
  write in replica mode (`session_replication_role = replica`), which skips ordinary triggers.
- PowerSync does not send an added column for rows that are not updated (default replica identity), so the migration
  updates every row, including those whose total stays at 0.
- The column is not called `producedQuantity`. `machine.stopProductionOrder` receives a `producedQuantity` (the
  quantity of that stop), and the audit check matches each input key to a column of a written row. A mutation that
  writes `part_production` also declares `production_order` in `.meta({ writes })`, because the trigger writes it.
- `reset-env` builds the database from the migrations, not with `drizzle-kit push`: push only knows `schema.ts`, which
  has no triggers.
- The other readers of the produced quantity still add up `part_production`: the produced quantity hook, the status
  fields, the detail page, machine and part. They were not moved. Treatment reads the stored totals (below).

### Measuring a table that turns editable

The benchmark's "data ms" restarts whenever the table's text changes. A read-only table gains the "Asignar" text when
PowerSync arrives, so its "data ms" is the PowerSync time (1,909 ms with the loader against 1,768 ms without, in the
pair average) and does not show the earlier rows. The first-rows probe recorded the first frame that showed rows and
no skeleton, and the first frame that showed "Asignar".

### Treatment: two more stored totals and a coated flag (2026-12-12)

Before, both treatment queries waited until PowerSync had brought ten tables. Pendiente took every production order of
a coated part and added up its `part_production` and `treatment_shipment` rows. En tratamiento took every shipment ever
sent, with its receptions, and kept the ones not fully received. Postgres could not answer either: the coated parts
(281) and the shipments are more keys than a browser lookup may use (`MAX_LOOKUP_KEYS`, 100).

Migration `20261212114537_treatment_totals` adds three columns, each kept by a trigger like `totalProducedQuantity`:

- `production_order.totalSentQuantity`, the sum of its shipments.
- `treatment_shipment.totalReceivedQuantity`, the sum of its receptions.
- `production_order.needsTreatment`, whether its part has a coating. It is set when an order is inserted or changes its
  part, and rewritten for every order of a part that gains or loses its coating (`part.update`, `coating.delete`).

The totals alone were not enough. "Produced more than sent" also kept 2,092 orders of parts without a coating, which are
never sent, and the coating is a column of another table. Without the flag, only the server could have answered
Pendiente, as it has no key cap. That was rejected: it would show the server's rows until PowerSync arrived, run a
second query in the browser, and leave in-app navigation waiting.

Now Pendiente filters on `needsTreatment`, `totalProducedQuantity > totalSentQuantity` and `deletedAt`, and En
tratamiento on `totalReceivedQuantity < quantity`. Postgres answers both directly: 0 orders and 3 shipments in the
benchmark's data. Neither waits for PowerSync, and the route loader preloads both, and the history of the day (`preloadTreatmentHistory`: its
receptions, then the shipments sent or received that day). The history defaults to the server's day (`docs/ssr.md`). En tratamiento now lists only the
shipments with parts out, so a partly received batch no longer shows its received shipments until the rest comes back.

Result (runs 64–65): the data shows at 126 ms cold instead of 2,007 (warm 86 instead of 1,844), and 258 ms instead of
1,787 on navigation. The data now arrives before hydration (419 ms instead of 332), and 33 KB less is sent.

Traps, beyond those of `totalProducedQuantity`:

- The shipment trigger only fires on an insert, a delete or an update of `quantity` or `productionOrderId`. Otherwise
  the reception trigger, which updates the shipment, would rewrite the production order on every reception, and
  PowerSync would send that row again.
- The coating trigger only runs when the coating goes from none to some or back (`WHEN`), so a part edit that keeps it
  writes nothing.
- The order trigger locks its part (`FOR SHARE`) before it reads the coating
  (`20261212134350_production_order_needs_treatment_lock`). Without the lock, an order created while its part got a
  coating kept `needsTreatment` false: neither write waited for the other.
- `treatment.send`, `treatment.deleteShipment`, `part.update` and `coating.delete` declare `production_order`, and
  `treatment.receive` and `treatment.deleteReception` declare `treatment_shipment`. `treatment.sendPart` does not: its
  shipment has no production order, and CI fails on a declared table no test sees written.

### Open

- The production panel (0.65 s in runs 58–59) was not investigated.
- The production order statuses (En tratamiento, Pendiente de tratamiento) still add up the shipments and receptions.
  They could read the stored totals.
