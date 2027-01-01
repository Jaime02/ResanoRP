# Server rendering

The server renders every route (full SSR; `src/start.ts` sets no `defaultSsr`). A page arrives with its rows only if its
route loader preloads them. Every other page arrives with its loading states and loads its rows in the browser, from
PowerSync. The measurements and the reasoning behind this are in `docs/powersync-migration.md` §13.

## What arrives with rows

The parts, sell orders and delivery notes lists, invoicing, the delivery notes table of the create delivery note page and,
with a `clientId` in its URL, its pending lines (with the Órdenes de producción their status is computed from) and Cliente,
the part, delivery note and sell order pages, the machine of the user mode (the root loader reads its id from the user mode cookie)
and, on the production panel, that machine's active Orden de producción and queue (read through the machine, whose row
the root loader is still preloading), and the production history, of that machine or of every one, with every machine
for its Máquina filter (`preloadPartProductionHistory`). With a filter on its Orden de producción columns, that function first preloads those
Órdenes de producción (through `preloadLiveQueryRows`) and then builds the history from their ids, sorted, as its hook
does. The machine page preloads its machine. The
pending prices of the price calculator and the table of the shown tab of the maintenance page arrive with rows too, and
so does the production orders list (`productionOrderTableQueries` through `loadLiveQueryRows`; until PowerSync
has its tables it cannot delete, `docs/query-performance.md` §10).
Each loader calls `preloadLiveQueries`, or `preloadTableQueries` for a list with a count (below), with a builder that the hook of the component builds its query from too:
`partTableQueries`, `sellOrderTableQueries`, `deliveryNoteTableQueries`, `invoiceTableQueries`, `partFormQuery`,
`deliveryNoteByIdQuery`, `sellOrderByIdQuery`, `pendingSellOrderLinesQuery`, `clientByIdQuery`, `machineByIdQuery`,
`machineActiveProductionOrderQuery`, `machineProductionOrderQueueQuery`, `machinesQuery`, `pendingPartPricesQuery`, and the maintenance tables' `clientsQuery`, `deliveryMethodsQuery`,
`paymentMethodsQuery`, `coatingsQuery`, `materialsQuery`, `rawMaterialsQuery` and `printersQuery` (sorted by
`DEFAULT_NAME_SORTING` as their tables are) (`src/queries/`). The sell order page preloads the production
statuses of its lines after the sell order, from the ids of its lines (`preloadSellOrder`): without them its lines
arrived with no status until the browser loaded it after hydrating (`docs/query-performance.md` §10).

A loader whose queries read nearly whole tables costs more than it saves. The server loads those tables from Postgres
and runs them through TanStack DB on every request. The production orders list and treatment took about 1.5 s of CPU
per render, against 163 ms for the same queries over tables already in memory, while Postgres answered in about
200 ms. The server process also serves the JavaScript, so meanwhile every other request waits (a 3 ms file took 1.4 s),
and sending the page first and streaming the rows later cannot make it hydrate sooner. Their rows showed 24–34%
sooner, but the page responded at 1.3–1.6 s instead of 0.27 s (`benchmark/README.md`, runs 56–57). Both got their
loader once columns kept by triggers let Postgres return only the rows they show (`docs/query-performance.md` §10).
The production orders list now takes about 0.1 s of CPU per warm render. Treatment loads its pending production
orders, the shipments still out (`treatmentPendingProductionOrdersQuery`, `treatmentBatchesQuery`) and the history of
the server's day (`preloadTreatmentHistory`, below), and no longer waits for PowerSync.

The count of those lists is not a live query on the server and in the first render. Counted through TanStack DB, it
loaded and counted the whole table on the server, and the browser then downloaded it again (sell orders 3.9 MB), on
top of what PowerSync downloads. `preloadTableQueries` (`src/lib/preload-live-queries.ts`) asks Postgres for
`select count(*)` of the count query (`countTableSubset`, which shares `loadTableSubset`'s translation of the filter
and its access rules), and hands it to the table, which shows it until PowerSync has brought the table and only then
runs its count query (`useRowCount`). In the browser no loader waits for a count: the table asks for it through a server
function when it has none for its filters, so a navigation does not wait for the server. A query over more
than one table, a functional filter or a filter Postgres cannot translate (statuses, client name, part, accents)
keeps the count as a live query. The count and the rows load at the same time, so a slow Postgres holds the page back
for one timeout, and a count that fails is left to the browser. A page or sort change reuses the count on screen, as
only the filters change it. The rows query is untouched, so a row edited or deleted before PowerSync has synced
is in the collection. Until PowerSync has brought the table the count does not follow the user's own changes or other
users', and a table over `MAX_SUBSET_ROWS` still arrives with its rows. The gaps warning still loads every delivery
note by itself, on the delivery notes and invoicing pages.

A virtualized table renders the rows of a 1080 px viewport on the server and in the first browser render, as there is
nothing to measure yet (`initialRect` in `src/components/table/virtualized-rows.tsx`).

## How a preload works

`preloadLiveQueries` (`src/lib/preload-live-queries.ts`) loads the queries in a `DbClient` of its own and hands only
their results to the one rendering the request, so no other query renders rows the browser does not have yet.

- A server render has no PowerSync (its client needs `window`). A collection on the server is ready at once and answers
  every subset from Postgres through `loadTableSubsetOnServer`, with the same access rules as `docker/powersync/sync-config.yaml`.
  It looks up as many keys as a subset may hold rows (`MAX_SUBSET_ROWS`), not the browser's `MAX_LOOKUP_KEYS`: with no
  PowerSync to wait for, a refused lookup only leaves the page without its rows.
- A subset Postgres cannot answer exactly fails the preload. The page renders without the rows and the browser loads
  them itself. A preload also gives up after 5 s. Both are logged at `info` (`liveQueriesPreloadFailed`), as they are
  not errors: the page still works.
- A fetch of a subset that the browser cuts short by leaving the page is logged at `info` too. Any other failure of a
  subset load is an `error`.
- A Date in a filter travels to the server function as `{ type: "date", value: <ISO string> }`
  (`src/lib/table-subset-fns.ts`): a Date made under the test clock is not the global `Date`, which a server function
  cannot send.

## Adding a loader to a page

1. Put the live query in a builder that returns `{ queryKey, query }` and takes a required id, and use it in the
   component's hook and in the loader. A hook that may have no id yet wraps it in `optionalLiveQuery`
   (`src/lib/preload-live-queries.ts`), which keeps its key and the query it builds. A component only picks a preloaded result up when its query has the same key and builds the same query.
2. In the route: `loader: async ({ context }) => { await preloadLiveQueries(context.dbClient, [builder()]); }`.
3. Every subset the query asks for must be one `loadTableSubset` can answer (see `docs/powersync-migration.md` §13),
   or the preload fails and the page gains nothing.

## A page must render the same on the server and in the browser

React reports a hydration error (the e2e tests fail on it) when the two differ. Their clocks and time zones can differ,
so a page must not read the current time while it renders. Use `useNow` (`src/lib/use-now.ts`), which is `null` until
hydrated, or give the route `ssr: "data-only"`, which skips rendering its component on the server. The Backoffice does
the latter, since its audit log note starts at the current month.

A default that filters rows by the day, as the treatment history does, takes the day from the server instead: the
loader asks `getServerAppDayFn` (`src/lib/app-day-fns.ts`) and the component reads it from the loader data. The server
and the browser then render the same day, and it is the day of the clock that stamps the rows, as a PC's clock can be
wrong. It is a server function, so in-app navigation, where the loader runs in the browser, gets the server's day too.
The e2e tests fix the browser's clock at `MOCK_INITIAL_DATE`, so there the default day is not the browser's.

A `LoadingOverlay` renders nothing until hydration, as the root's overlay covers the page until then and a second one
would stack on it. The PDF viewer renders only in the browser (`ClientOnly`): pdf.js reads `document` as soon as it
loads.

## Tests

Nothing checks the HTML of a server render. The e2e tests run against full SSR, so a hydration error fails them.
`src/tests/e2e/table-subset-db.test.ts` covers the subset loading and its access rules.
