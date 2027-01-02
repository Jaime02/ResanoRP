# ResanoRP

Always check @package.json for dependencies and available scripts

Always try to follow the existing code style and patterns. If you are unsure about a pattern, check other files in the project for examples.

Avoid adding ts-ignore or similar lines, ask for permission when you think it's necessary.

Use Bash always, even on Windows. Use PowerShell only when necessary. Use `bunx` to run scripts that require a Node.js environment.

Do not run the tests unless explicitly required.

Every time you change app behavior, labels or UI, update or add the tests that cover it in the same change, even if the user does not mention tests. Check `src/tests/` for tests, workflows and mock data that reference what you changed.

Before every commit, and after every change to app code, grep `src/tests/` for the test ids, labels, formatters and components the diff touches, and read each assertion that uses them. Check it against the code as it will be committed: an expected value must come from the same function or constant the app renders on that screen (e.g. a formatter used only in a PDF does not apply to the on-screen table). Do not commit while an assertion and the app disagree.

When writing tests:

- Drive them through the user UI. Do not send custom HTTP or tRPC requests (`page.request`), force clicks or use similar hacks to reach states the UI cannot reach.
- Put repeated UI actions in reusable workflows in `src/tests/workflows/`, and reuse the existing ones before writing new ones.
- Keep tests as compact as possible without reducing coverage: merge related scenarios into `test.step`s of one test and share setup instead of repeating it.
- Tests must not repeat hardcoded values from the app code. Import the shared constant or message, or assert on a stable hook (e.g. a `data-*` attribute) instead of the implementation detail.

Do not duplicate hardcoded values (colors, class names, labels, test ids, magic numbers) in app code. Define them once as a constant or message and reuse it.

Test ids are constants in `src/lib/test-ids.ts`, named after the id (`"button-submit"` is `BUTTON_SUBMIT_TEST_ID`), and ids built from data are `get<Name>TestId(...)` functions there. The app and the tests import them and never type an id literal. Column ids (`testId={cell.column.id}`) and row ids come from the data and are exempt, and `data-*` attribute names stay as written. Prefer a role plus a `src/messages` label when an element has a visible label, but a test id is always fine. Use `data-*` only to assert state or a value (`toHaveAttribute`), never to find an element.

Do not add comments to describe your changes. The code should be self-explanatory.
Comments are only allowed when they are necessary to explain why a change was made, not what the change does.

Instead of running `tsc --noEmit` use `bun run lint`. Do not run linting or formatting unless required and don't run it on the entire project unless you have to. Use `bun run lint src/...` or `bun run lint src/... --fix` to fix issues in a specific file. Oxlint is type-aware and will catch more issues than eslint. Use `bun run format` to format code.

Do not use Python scripts or similar to do simple edits.

## Gotchas

- E2E tests run against a Docker image that bakes in `src/`. After changing anything under `src/` except `src/tests/`, run `bun run test:restart` before Playwright, otherwise the old build is tested. Test-only edits don't need it.
- `@tanstack/db` is patched (`patches/`, `patchedDependencies`). Bumping its version silently drops the patch from `bun.lock`. Recreate it with `bun patch`, delete the old patch file and its stale `patchedDependencies` entry.
  - `@tanstack/db`: `getServerSnapshot` in `live-query-observer-client.*` needs `&& this.collection`. Without it every e2e test failed with React error #423 under full SSR, which the app uses again. Do not drop it.
  - `@tanstack/db`: the `index.*` files export `withPublicationContext` from `scheduler.*`. `src/collections/base.ts` commits the tables of a PowerSync checkpoint inside it, so the live queries run once per checkpoint (see `docs/powersync-migration.md` §11). The patch file changes without touching `bun.lock`, so a running dev stack needs a rebuild to get it.
  - `@tanstack/db`: the `accentContains` operator, the accent insensitive text filter of `src/queries/`. `src/db/functions/table-subset.ts` translates it to SQL and must keep the same rows (see `docs/powersync-migration.md` §13).
- The PowerSync client is `@powersync/standalone-client`, pinned to an exact alpha version, which pins `@powersync/shared-internals` in turn. Its `standalone` API is internal and may change on a bump, so check `src/lib/powersync.ts` and `src/collections/base.ts` against a new version before bumping.
- The server renders every route, but only a route whose loader calls `preloadLiveQueries` or `preloadTableQueries` arrives with its rows. A page must render the same on the server and in the browser, so it must not read the clock while rendering (use `useNow`, or `ssr: "data-only"` on the route). See `docs/ssr.md`.
- Until PowerSync has brought a table, each query's rows come from Postgres (`loadTableSubset`, see `docs/powersync-migration.md` §13). Its access rules must stay in step with `docker/powersync/sync-config.yaml`: a table or column the sync config keeps from a client needs the same rule in `src/db/functions/table-subset.ts`.
- Sync is PowerSync, see `docs/powersync-migration.md` (load the `powersync` skill for sync work). A new table needs a stream named after it in `docker/powersync/sync-config.yaml`, or its collection fails with `Stream "<table>" was not resolved`. Writes go through tRPC and must call `awaitSynced()`.
- A tRPC mutation does all its writes inside `ctx.db.transaction` and declares the tables it writes with `.meta({ writes: [dbTable…] })`, or the audit checks of every e2e test fail (README, "Audit checks").
- Production keeps its data across deploys, so a change to `src/db/schema.ts` needs a migration (`bun run db:generate`, see `docs/production-deploy.md` §8). The test and dev resets build their database from the migrations too, so generate it before `bun run test:restart` or `dev:seed`.
- A new file the production compose mounts or `start.cmd` reads must also be listed in `entries` of `src/scripts/bundle-production.ts`, or it is missing from `production.zip`.
- `oxc-transform-react` looks unused but is loaded dynamically by the React Compiler (`viteReact({ compiler: true })`). Do not remove it or flag it as unused.

<!-- BEGIN @tanstack/oracles (template 4) -->

## Oracle tests

This repository tests its design with `@tanstack/oracles`. An oracle
captures the code's design as laws and enforces them against an independent
model. Work oracle first, production second.

**Who owns what.** The laws belong to the people who maintain this
repository: what the code promises, the authority for each promise, and its
limits. Propose a law, but do not adopt or change one without their
approval. The production code that the oracles own is yours. Whenever you
change it, do a good job, not a minimal or lazy one: the fast, small,
elegant version, as an optimizing compiler for the oracle would write it.
Anything that keeps every oracle passing is allowed, so a big refactor is
fine when it makes the code better; the oracle is the review. Keep it in
proportion to the task: improve the code the work touches, and when you see
a larger win elsewhere, offer it instead of turning the task into a long
optimization project.

**How the work goes.**

- **Probe first.** Before you propose anything, call the real code with
  small scripts and show what they print. Every law and every finding comes
  with a probe that can be rerun.
- **Propose the laws, then build only the approved ones.** Each law is a
  "For every …" sentence with where its promise is written: the docs, a
  test, or a maintainer's decision. A question nobody has decided is fine:
  state it as a limit.
- **Red first, like TDD, but the oracle goes red.** A bug becomes a law and
  a history that fail on the unchanged code. Then fix production at once,
  and show the run going green.
- **Never weaken or quarantine an oracle:** no skip, no `test.fails`, no
  loosened expectation, no switch that turns a check off.
- **Build the strongest model the laws need.** Compare every observable
  result they speak about. The model states the rule a user relies on,
  never the code's algorithm, even when the docs describe that algorithm.
  Give each law a calibration: a wrong answer the check must reject.
- **Run the oracles only through the gap check, never Vitest alone.** It
  prints each test file's result first, then each gap as it is judged, and
  ends with one `oracle-gaps: done` line. A run
  can take minutes: start it in the background with output to a log at a
  path of its own (never a fixed path under `/tmp`), and read the new lines
  every few seconds, acting on a failure first. Stop a
  run only by the process ID you recorded, never by name.
- **Green is not done.** A gap is a change to the owned code that no law
  notices. There are no equivalent mutants: never call one equivalent.
  Widen the histories or the check until the oracle sees it, and keep going
  until a bug or a design question turns up.
- **Report classes of bugs:** the rule broken, and the measured share of
  generated inputs that break it. Never call one minor.

**Skills.**

- To explore an area of the code (or the whole repository), find where an
  oracle would help, or propose a new one, read
  `node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full
  and follow it.
- Before you create or change an oracle, or change production code that an
  oracle owns, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
  in full and follow it.
- Before you review oracle work, read
  `node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md` in full.
- Before you act on review findings, read
  `node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in
  full.
- Lint: not available here (the oracle lint presets need typescript-eslint,
  which can not parse TypeScript 7).
- Typecheck each oracle file after you edit it (Vitest strips types without
  checking them).
- Oracle files: `src/tests/oracles/**/*oracle*.test.ts`. Gap check:
  `bunx oracle-gaps --package . --source src/db/functions/coating.ts,src/trpc/part-stock.ts,src/trpc/part-feature.ts,src/trpc/blueprint.ts,src/db/functions/configuration.ts,src/db/functions/deleted.ts,src/db/functions/delivery-note-line.ts,src/db/functions/delivery-note.ts,src/db/functions/invoice.ts,src/db/functions/machine-production-order-queue.ts,src/db/functions/machine.ts,src/db/functions/material.ts,src/db/functions/part.ts,src/db/functions/production-order.ts,src/db/functions/sell-order-line.ts,src/db/functions/table-subset.ts,src/db/schema.ts,src/files/accounting-export.ts,src/form/hooks/use-sell-order.tsx,src/lib/admin-session.ts,src/lib/dates.ts,src/lib/delivery-note.ts,src/lib/machine.ts,src/lib/part-price-estimator.ts,src/lib/part-tag.ts,src/lib/prices.ts,src/lib/production-order.ts,src/lib/sell-order-line.ts,src/queries/production-order.ts,src/queries/sell-order-line.ts,src/queries/sell-order.ts,src/schemas/delivery-note.ts,src/schemas/machine-production-order.ts,src/schemas/machine.ts,src/schemas/part.ts,src/schemas/treatment.ts,src/trpc/client.ts,src/trpc/coating.ts,src/trpc/delivery-method.ts,src/trpc/delivery-note-line.ts,src/trpc/delivery-note.ts,src/trpc/index.ts,src/trpc/invoice.ts,src/trpc/machine-production-order-queue.ts,src/trpc/machine.ts,src/trpc/material-lot.ts,src/trpc/material.ts,src/trpc/part-component.ts,src/trpc/part-material.ts,src/trpc/part-price-estimator.ts,src/trpc/part-price.ts,src/trpc/part-reference.ts,src/trpc/part.ts,src/trpc/payment-method.ts,src/trpc/production-order.ts,src/trpc/raw-material.ts,src/trpc/sell-order-line.ts,src/trpc/sell-order.ts,src/trpc/treatment.ts --seed 20261212`.

<!-- END @tanstack/oracles -->
