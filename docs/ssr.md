# Server rendering

The server renders every route (full SSR; `src/start.ts` sets no `defaultSsr`). A page arrives with its rows only if its
route loader preloads them. Every other page arrives with its loading states and loads its rows in the browser, from
PowerSync. The measurements and the reasoning behind this are in `docs/powersync-migration.md` §13.

## What arrives with rows

The parts, sell orders and delivery notes lists, invoicing, the delivery notes table of the create delivery note page and,
with a `clientId` in its URL, its pending lines (with the Órdenes de producción their status is computed from) and Cliente,
the part, delivery note and sell order pages, the machine of the user mode (the root loader reads its id from the user mode cookie)
and, on the production panel, that machine's active Orden de producción and queue (read through the machine, whose row
the root loader is still preloading). Each loader calls `preloadLiveQueries` with a builder that the hook of the
component builds its query from too: `partTableQueries`, `sellOrderTableQueries`, `deliveryNoteTableQueries`,
`invoiceTableQueries`, `partFormQuery`, `deliveryNoteByIdQuery`, `sellOrderByIdQuery`, `pendingSellOrderLinesQuery`,
`clientByIdQuery`, `machineByIdQuery`, `machineActiveProductionOrderQuery` and `machineProductionOrderQueueQuery`
(`src/queries/`). The sell order page does not preload the production statuses of its lines.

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

A `LoadingOverlay` renders nothing until hydration, as the root's overlay covers the page until then and a second one
would stack on it. The PDF viewer renders only in the browser (`ClientOnly`): pdf.js reads `document` as soon as it
loads.

## Tests

Nothing checks the HTML of a server render. The e2e tests run against full SSR, so a hydration error fails them.
`src/tests/e2e/table-subset-db.test.ts` covers the subset loading and its access rules.
