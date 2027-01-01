# Oracle plan: ResanoRP business logic

Laws approved by Jaime Resano (GitHub Jaime02), 2026-12-13, all 12 tasks. An open question stays a
stated limit in its oracle file until decided.

## Rules for every task

- Read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md` in full first.
- Write only new files under `src/tests/oracles/`. Do not edit production, other oracles or config: the working tree
  has uncommitted work. A red law is reported (rule broken, smallest history, share of histories), not fixed.
- The model states the rule below, never the code's algorithm. Every law gets a calibration and constructed histories
  for each edge listed. Never weaken, skip or call a gap equivalent.
- Typecheck each oracle file. Run only through `bunx oracle-gaps --package . --source <a.ts,b.ts>` (comma list, in the
  background, log at its own path).
- Database tasks call the real tRPC router (`appRouter.createCaller`) on a real Postgres with the real migrations
  (triggers included). No stand-in database.

## T0 Database harness (main session, before any database task)

A throwaway `postgres:16` container, never the dev, test or production stack. Migrations applied once to a template;
each test process clones its own database from it, so parallel gap-check mutants do not collide. One helper gives an
admin caller, a non-admin caller and a reset. Done when one mutation and one trigger run under `oracle-gaps`.

## T1 Money (`lib/prices.ts`), pure

1. For every unit price (any decimals, either sign) and integer quantity, the line total is the exact product rounded
   to cents, halves away from zero. _"multiplying them as floating point numbers lands just below the halves"_
2. For every set of lines, VAT is rounded once per rate on that rate's summed base, and the total is the sum of bases
   and VATs. _"The VAT is rounded once for each rate"_
3. For every Albarán line, its price is its own if it has one, else the Línea's, else none; an Albarán is unpriced
   exactly when one of its lines has none. An own price of "0" is a price.

4. For anything the price and quantity fields hold while being typed, the line total does not throw, and there is none
   until both are numbers. (2026-12-21)
5. For every amount of cents, its text reads back to the same cents, with a sign only when negative, and its shown
   form is the same amount in the Spanish format. Two prices are the same exactly when their values are equal. (2026-12-21)

Edges: 1.005, -1.005, -0.005, huge quantities, 0 % and 100 % VAT, rates that cancel to a zero base, empty list.

## T2 Accounting export (`files/accounting-export.ts`), pure

1. For every Factura, every record of one kind has the same width whatever the Cliente's text. _"every field is fixed
   width"_
2. For every Factura, debits equal credits, and each VAT record matches its rate's base and VAT.
3. For every amount the guard accepts, every amount field holds it in full. _"A longer amount would shift every field"_
4. For every text, the file is ISO-8859-1 with unknown characters replaced, keeping law 1.

Edges: quotes, commas, CR/LF, emoji, decomposed accents, over-long names, 6+ digit ids, negative amounts, 100 % VAT,
no lines, ±9999999999 cents, dates around midnight Europe/Madrid, receipt on and off.

## T3 Factura lifecycle (`trpc/invoice.ts`, `db/functions/invoice.ts`), database

1. For every sequence of creations and deletions, Factura numbers are consecutive; only the last, unsent and
   unaccounted one can be deleted, and its Albaranes become invoiceable again.
2. For every creation, it takes exactly the Cliente's uninvoiced Albaranes dated within the range (whole Madrid days),
   refuses unpriced ones, and no Albarán is ever on two Facturas. Due date = creation + the payment method's days.
3. For every change to what a Factura states (its Albaranes, their lines, quantities, prices, the Línea's price), it
   is no longer accounted nor sent; a change to nothing it states leaves both. A date change clears only sent.
4. For every non-admin, a change to an accounted Factura's Albaranes is refused and nothing changes.
5. For every export, exactly the unaccounted Facturas are marked and written, or nothing is (missing account, unpriced
   line, amount too large).

Edges: same price typed "1.5"/"1.500", own-price line vs Línea price change, deleting the last Albarán of a Factura,
empty Albarán, range ends at 23:59 and DST days, two exports or creations at once.

## T4 Albarán numbering and dates (`db/functions/delivery-note.ts`, `lib/delivery-note.ts`), database

1. For every sequence of creations, gap fillings and deletions, numbers are unique and the gaps offered by
   `getDeliveryNoteGaps` are exactly the numbers the server accepts to fill. A new Albarán without a number takes the
   one after the highest. (2026-12-21)
2. For every accepted new date, it is not before the previous Albarán's day nor after the next one's, and not in the
   future, and a date with neither fault is accepted. An unchanged day is never re-checked. (2026-12-21)
3. Laws 1 and 2 hold for two calls at once. (2026-12-21)
4. For every list of Albaranes, last imported number and given today, no gap offers a date after today. (2026-12-21)

Edges: no Albaranes, `lastImportedDeliveryNoteId` null/below/above all, deleting the last, same-day neighbours,
out-of-order migrated dates, midnight UTC vs Madrid.

## T5 Albaranes against Pedidos (`trpc/delivery-note*.ts`), database

1. The two approved laws of `sell-order-line-pending.oracle.test.ts`, now through the real mutations (closes its
   stated limit about server step order).
2. For every accepted staged delivery, each Línea belongs to the Albarán's Cliente; with "split Pedidos" no Albarán
   holds two Pedidos; a refused request writes nothing.
3. For every new line, VAT is the configured one at that time and never changes later; its description is the
   Referencia's client description, else the Línea's.
4. For every non-admin, a hand-set price is refused.
5. For every delivery, the server reads no Pedido, Referencia or delivered quantity other than those of the staged
   Líneas (2026-12-31, the delivered quantities 2027-01-01).

Edges: staged lines all 0, some 0, same Línea twice in one request, deleted Línea or Pedido staged, returns, deleting
a whole Albarán with several lines of one Línea, two deliveries at once.

## T6 Statuses (`lib/production-order.ts`, `lib/sell-order-line.ts`, `queries/*.ts`), pure and database

The status rules are written three times: the pure function, the server's, and the live-query filters.

1. For every Orden de producción, exactly one status filter includes it, and it is the status the function and the
   server give.
2. For every Orden, status follows: deleted (own, Línea, Pedido, in that order); else not produced → in production or
   pending; else in treatment, pending treatment or completed.
3. For every Línea, the status is the one of its most urgent live Órdenes; 0 pending completes it. For every Pedido,
   it is completed when it has Líneas not deleted and none has parts pending, else pending.
4. For every sequence of productions, shipments and receptions (insert, update, delete), the stored totals equal the
   sums of their rows and `needsTreatment` equals "its Artículo has a coating".

Edges: quantity null, over-production, produced 0 while active, treatment added or removed after shipping, more sent
than produced, deleted coating, every combination of the three deletions.

## T7 Machines and queue (`trpc/machine*.ts`), database

1. For every sequence, a Máquina's active Orden is in its queue; a Máquina runs at most one.
2. For every stop, the produced quantity is recorded exactly once; a finished Orden leaves every queue where it is
   not running.
3. For every deletion (Orden, Línea, Pedido, Máquina), nothing deleted stays queued or active.
4. For every enqueue, only pending or in-production Órdenes are accepted, and the newest goes last.
5. For every stop of an idle Máquina, the call is refused. A deleted Máquina is not live. (2026-12-21)
6. For every move in a queue, the others keep their order. (2026-12-21)

Edges: produced null/0/negative, stop twice, next = the just-finished Orden, same Orden on two Máquinas, deleted
Máquina, restore after delete, start and remove at once.

## T8 Material lot stock (`trpc/material-lot.ts`), database

1. For every sequence of receipts, takes, returns and edits, remaining stock is never negative.
2. For every Lote with a movement that moved stock, its unit cannot change; with any movement it cannot be deleted.
3. For every inactive Material, no stock is added; taking is still allowed.
4. For every new Orden, each in-stock Colada of its active Materiales is recorded once with quantity 0; only such a
   record can be removed.
5. Laws 1 to 4 hold for two calls at once, and a unit change at once with a movement leaves one of the two outcomes.
   (2026-12-21)
6. For every certificate file, it holds the bytes sent, is removed with its Lote and is untouched by any other request.
   (2026-12-20)

Edges: quantity 0 with and without Orden, take exactly all, take from empty, edit received below taken, deleted Orden,
certificate replaced or rolled back.

## T9 Treatment (`trpc/treatment.ts`), database

1. For every shipment, received never exceeds sent, over any sequence of receptions and deletions.
2. For every shipment with a reception, it cannot be deleted.
3. For every send, the Artículo has a coating and nothing deleted is sent; a batch is all or nothing.

Edges: receive exactly the rest, two receptions at once, duplicate id in a batch, coating removed with parts out.

## T10 Artículos and catalogues (`trpc/part*.ts`, `coating.ts`, `material*.ts`), database

1. For every sequence of component edits, no Conjunto contains itself at any depth, and deleted Artículos cannot be
   added.
2. For every Artículo used in a live Conjunto, deletion is refused.
3. For every deleted tratamiento, no Artículo keeps it.
4. For every deleted Materia prima or Material, it cannot be newly used.

Edges: diamonds, long chains, restore order, delete then restore a Conjunto parent.

## T11 Screen rules (`lib/sell-order-line.ts`, `part-tag.ts`, `dates.ts`, `machine.ts`, `part-price-estimator.ts`), pure

1. For every total, FIFO split sums to it, fills each line up to its pending, the last takes the rest.
2. Grouping keeps every staged line once, never mixes returns with deliveries, orders groups by earliest date.
3. For every tag set, units are conserved and Pedidos are served in order. _"the last Pedido takes the units beyond"_
4. For every date and now, urgency is due, this week, next week or later by Madrid days, weeks from Monday.
5. For every machine and part width, compatible iff within its bounds; no numeric width rules out none.
6. For every estimate with the inputs the schema accepts, it is finite, and base = material + production + others.
7. The tag `work` ratio of src/lib/part-tag.ts is a promised value. (2026-12-21)

Edges: DST changes, Sunday/Monday, year end, width "", "12,5", shape names with accents, waste 99 and negative.

## T12 Access (`trpc/index.ts`, `db/functions/table-subset.ts`, `sync-config.yaml`), database

1. For every mutation the UI shows only to the Administrador, a non-admin call is refused and writes nothing.
2. For every subset request, the rows are exactly what the collection's own filter keeps, or null. _"An extra row is
   as wrong as a missing one"_
3. For every non-admin, neither Postgres nor the sync config hands over what the other keeps back.

Edges: nulls, numeric text ('1.5' vs '1.50'), accents in ilike, microsecond timestamps, ties with limit and cursor,
more than 100 keys, the audit log, printer secret columns.

## Order

T0, then T1, T2, T11 together. Then database tasks in batches of three: T6, T3, T5; T7, T8, T4; T9, T10, T12. After
each task: the main session reviews it with `oracles-review`, and adds its sources to the gap check line in CLAUDE.md.

## Already found

Checked on 2026-12-14 by calling the real code, the database ones on a throwaway database.

Fixed:

- Export: an emoji in a Cliente's legal name, or a line break in the address, no longer changes any record's width or
  count.
- Width "": no longer reads as 0, it rules out no machine.
- T3 (2026-12-15): an Albarán without lines is not invoiced, and the create Factura dialog does not list it.
- Estimator (2026-12-15): from 100 % of unexpected on, the preview shows no price instead of Infinity or a negative one.
- Tags (2026-12-15): a Pedido without client reference is not named by its number on the tag. A box with only such
  Pedidos shows the plain quantity, and a mixed box lists the named ones and the total.

Decided to keep (2026-12-15; T8 is now a law of the material lot oracle):

- T8: a Lote can hold more than it was received with: returning 5 to a Lote of 10 with nothing taken leaves 15.
- T9: more parts than produced can be sent to treatment (src/tests/e2e/treatment.test.ts, "more parts than the pending
  ones can be sent"). The screen lists only produced parts, so an Orden with nothing produced can not be picked there.

## Left out

PDF and label layout, printer drivers, file storage (blueprints, order files), UI components, the audit log. The e2e
tests cover parts of these.

## TODO

- [x] Cap the maximum length of every field (decided by Jaime Resano, 2026-12-14). Decimal texts are capped at
      `MAX_DECIMAL_LENGTH` (15) in `src/schemas/index.ts`, and `estimator-finite-combined` passes. Free-text fields are
      not capped.
- [ ] Open items from the review of 2026-12-14, moved here from the review ledger on 2026-12-15. Each finding's
      ledger status is in brackets only where it differs.

Decided by Jaime Resano, 2026-12-21. The oracle change is still to do unless it says done:

- [x] M5: own `centsToDecimal`, `formatCents` and `isSamePrice`. Already owned by the money oracle (checked 2026-12-21).
- [x] M11: pin everything the accounting program reads. Done 2026-12-21: law `accounting-export-content` (record order,
      flags, accounts, concept, number, dates, the receipt's due date). It replaces the decision of 2026-12-16 that left
      them out. No bug found; `accounting-export.ts` has 0 gaps.
- [x] M12, R5: the while-typed law (T1) and the tag `work` ratio (T11) are approved laws. In the plan since 2026-12-21.
- [x] I8: the export lists Facturas by ascending number, and a Factura lists its Albaranes by ascending number. Done
      2026-12-21. The Albarán order is a law of the creation law (read through `getInvoiceForDocument`, which the printed
      Factura uses). The export order was already a law but no history could break it: Postgres reads the table in disk
      order, which is by number until a row is rewritten, so the mutant without `orderBy` passed or failed by luck. The
      driver now puts the Facturas on disk in reverse before each export, and both mutants are caught. The probe found
      no bug. Open: the order of `getDeliveryNotesToInvoice` only shows in the ids an unpriced refusal names, which no
      law promises (mutants M119, M120). The two citations to fix were not found, the ones present point at the right
      query.
- [x] N2: pure law on `getDeliveryNoteGaps` with a given today (`delivery-note-gaps-today-oracle.test.ts`, 2026-12-21). No
      bug found. Two gaps stay in `lib/delivery-note.ts`: `<` to `<=` of the clamp gives the same instant, and `&&` to
      `||` of `hasDay` loops forever (a known limit of the gap check).
- [x] N7: `restartDeliveryNoteIdSequence` is left out (stated limit in the numbering oracle, 2026-12-16).
- [x] N8: keep the three laws beyond T4. Added to T4 in the plan (2026-12-21).
- [x] S6: speed-only code has no cost law. Its mutants stay stated limits (e.g. `trpc/treatment.ts` line 39).
- [x] Q5: the two hidden limits are modelled (2026-12-21). Machine queue: law `machine-queue-order` (a move, a start or a
      stop's next goes first, the others keep their order; each request has its own instant). Material lot: a take and a
      unit change at once, the change held at each statement of the take. No bug found.
- [x] Q7: keep the laws beyond T7 and T8. Added to T7 and T8 in the plan (2026-12-21).
- [x] C10: the admin session cookie is in scope and judged by `admin-session-oracle.test.ts` (2026-12-16).
- [x] C11: a subset window comes in the requested order, ties by id, so a cursor page never repeats or skips a row.
      Done 2026-12-21. Red on the unchanged code: a cursor request returned the rows equal to the cursor in disk order
      ([2,1,3] for ids 1..3 after an update of row 1). Fixed in `table-subset.ts` by ordering the cursor's current rows
      too. The gap check passes (187 tests). The NULLS FIRST/LAST of the order is covered
      since 2026-12-22 by histories with null order keys; 49 gaps left in the file.

Decided, but the oracle change is not recorded. Check the oracle matches the decision:

- [x] M9: `""` is not a price. `lib/prices.ts` has 0 gaps in the gap check of 2026-12-21, so the mutant of that branch is caught.
- [x] N1: an imported Albarán dated in the future blocks new Albaranes until an admin changes it. Now a law of
      `delivery-note-unchanged-future-day`, with a constructed history (2026-12-21).
- [x] S10: the Pedido status follows its pending lines. T6.3 and the authority text of the status oracle updated (2026-12-21).
- [x] Q6: the unit may change when only uses of 0 are recorded. Now in the statement of
      `material-lot-fixed-by-movements`, with a state and a step (2026-12-21).
- [x] C4: a reception of exactly the rest is accepted. No mutant of the comparison survives (2026-12-19).
- [x] C5: an Artículo used only by deleted Conjuntos can be deleted. New law `catalogue-unused-part-deleted` (2026-12-21).
- [x] R12: the width "12,5" reads as no number. In the statement and authority of `machine-compatibility-no-number` (2026-12-21).

Partly done:

- [x] M10: a rate whose lines all have no price keeps its row, at 0 (decided 2026-12-21). State and history in `money-vat`; `lib/prices.ts` has 0 gaps.
- [x] I6: a send of a Factura with an unpriced line is refused as BAD_REQUEST and changes nothing (decided 2026-12-21). Law `invoice-sent-unaccounted`, history "sending a Factura that lost a price", with a calibration. The guard's mutants are killed. Left in `trpc/invoice.ts`: the refusal messages (compared by code only), `?.` of line 162, `writes` of line 155, and the NOT_FOUND of a send of a Factura that is not there (no history sends a missing id).
- [x] Q2: certificate removal on Lote deletion is a law of the material lot oracle (2026-12-20).
- [x] C8: `part-oracle.test.ts` (2026-12-22) holds laws approved by Jaime Resano that day: a valid creation saves
      what was sent, an edit saves what was sent, a request for an Artículo not there is NOT_FOUND (a deleted one is not
      there, now fixed), a refused creation leaves nothing, deleted Materiales are refused on creation, writes are
      declared, and a missing tratamiento is named (now fixed). Approved 2026-12-23: every refusal's code and message,
      the Plano files on creation and deletion, the copy without filters and with deleted Artículos, and the file name
      of a printed tag. `part.ts` with `db/functions/coating.ts` went to 56 gaps (2026-12-23): 2 mutants that stop the
      module loading, the `coatingId !== null` guard of `printTag` (only saves a query) and 53 timeouts. The gap check
      cuts a mutant at 10 s, which these database oracles often need more than; a hand sample of them is rejected with
      no limit. Still open for certain: the timing log of `printTag` has no law, and no oracle reads its `writes`
      declaration (`audit-router.test.ts` does).
- [x] `relations-oracle.test.ts` never registered `catalogue-returned-part`, and every law after the second ran with
      another law's owned files (fixed 2026-12-23). The gap check over `trpc/coating.ts`, `part-component.ts`,
      `part-material.ts` and `part-price-estimator.ts` then has many gaps (create and update of a Tratamiento and the
      removal of a Material from an Artículo have no law). Laws approved 2026-12-23, in
      `catalogue-requests-oracle.test.ts`: an accepted request saves what was sent, a refusal has its code and message.
      `relations-oracle.test.ts` (was `catalogue-oracle`) is named to sort after the faster files: a mutant has 10 s across its files, in name order.

Decided by Jaime Resano, 2026-12-23: an edit or a deletion of a deleted record is refused as not there, for every model.
Law `deleted-record-refused` (`deleted-record-oracle.test.ts`); 21 requests accepted it before, now fixed.

The access law (T12) also covers values Postgres cannot store: `loadTableSubset` threw on them, now fixed (2026-12-23).
`production-totals-oracle` now expects the refusal of a second deletion of a Tratamiento.

Gaps left after 2026-12-23 (`part.ts` judged with a 120 s mutant limit set by hand, the rest with the real 10 s):
`coating.ts` and `part-material.ts` 0; `part-component.ts` 1 (the advisory lock, the at-once history rejects it);
`part-price-estimator.ts` 1 (`columns`, only reads more); `table-subset.ts` 13, of them 10 `refuse` calls reported
`unreached` (false: removing each by hand fails the oracle), an unknown table, a database error (both outside the law),
and `||` of the unknown table check. `part.ts`: tag timing logs, schema setup errors and `printTag`'s empty `writes`. The
returned row of a creation and the restore of a deleted Artículo had no law, and now have one: laws `part-creation-returns` and
`part-restore-accepted`, approved 2026-12-24.

Approved by Jaime Resano, 2026-12-24, and done: every accepted stop or start of a Máquina answers with a value
(`machine-answers-accepted`), every printed tag logs one line (`part-tag-log`), a receipt that fails at commit leaves
nothing (`material-lot-failed-save`), a certificate that cannot be removed is logged and does not stop the deletion
(`material-lot-certificate-removal`), and a database error of a subset request is thrown (`access-database-error-thrown`).

Gap check of 2026-12-24 over `table-subset.ts`, `trpc/part.ts`, `part-component.ts`, `part-price-estimator.ts`,
`machine.ts`, `treatment.ts`, `material-lot.ts` and `schemas/treatment.ts`, with `MUTANT_LIMIT_MS` of
`oracle-gaps/plan.mjs` raised to 120 s by hand (at its 10 s these database oracles report about 1000 timeouts). It
replaces the figures of 2026-12-23 and Q10 below. 20 gaps are left, every other file at 0:

- `table-subset.ts`, 11: 10 `return refuse(...)` reported `unreached` (no test can detect that mutant, as `refuse` always throws; not calling it is caught. TanStack/oracles#468) and
  the unknown table guard (left out, decided 2026-12-16).
- `trpc/part.ts`, 2, and `schemas/treatment.ts`, 3: a mutant that stops the schema from loading is a `setup-error`.
  Report to the framework.
- `trpc/machine.ts`, 1: the guard of the next Orden only saves a query.
- `trpc/treatment.ts`, 3: the `where` of the Órdenes read of `send` only saves rows (S6).

The other files of the gap check line in CLAUDE.md were not checked that day: all of them together are 5415 mutants.
The first 50 already showed gaps in `db/functions/configuration.ts` and `db/functions/delivery-note-line.ts`.

Approved by Jaime Resano, 2026-12-24: a deleted record cannot be newly linked (law `deleted-record-not-linked`,
`deleted-record-oracle.test.ts`). 20 links accepted it before, now refused by `src/db/functions/deleted.ts`; a record
that already had the link can still be saved. A Factura of a deleted Cliente is refused too, and so is anything added to a
deleted Artículo itself: price, stock, Plano, Característica, Material (both decided the same day).

Approved by Jaime Resano, 2026-12-25: the two laws of the Tratamiento requests (an accepted request saves what was sent,
returns the row and declares its tables; a refused one names its reason and changes nothing) hold for every other request.
Cliente, Transporte, Forma de pago, Materia prima, Material and Referencia: `maintenance-requests-oracle.test.ts`. To do:
Albarán, Factura, Pedido, Línea, Orden and the Máquina queue. Found by it: two Materiales without Forma, of the same
Materia prima and width, were both accepted, as the unique index takes each empty Forma as different. Refused since
2026-12-25 (decided by Jaime Resano) by a second index, part of the baseline migration.
Gap check of those six routers: from 105 gaps to 0, after the driver recorded every failure, the histories told deleted
rows apart, and the guards after an insert that returns its row were removed.

Pedido and Línea: `sales-requests-oracle.test.ts`. Found by it, and decided by Jaime Resano on 2026-12-25: a Línea of a
deleted Pedido could be edited, deleted and restored, and is now refused. Still to decide: a replaced or deleted file is
kept under a name with its second, so two in the same second keep only one.

Gap check of 2026-12-24 over every file of the gap line not measured before: 1500 gaps of 5207 mutants (590 unreached,
414 not-distinguished, 288 setup-error, 279 of them in `db/schema.ts`), and 1428 mutants in code no oracle claims. Many
are requests no law covers: Cliente, Transporte, Forma de pago, Materia prima, Material, Referencia.

Work not done in app code:

- [x] Q9: the guard of `removeFinishedProductionOrderFromQueues` is live (its mutants are killed). The dead one was the `length === 0` return of `removeProductionOrdersFromMachines`: drizzle writes `inArray([])` as `1 = 0`, so it only skipped two no-op queries. Removed 2026-12-21.
- [x] R10: a mutant of the tag loop in `src/lib/part-tag.ts` hangs. The real loop ends on NaN (`unallocated` becomes NaN and `unallocated > 0` is false), so no guard is added. A mutant that loops forever synchronously is a known CLI limitation.
- [x] Q10: `trpc/machine.ts`, from 123 gaps to 4 (2026-12-22). Still open: the 4. `machine-oracle.test.ts` holds the laws approved by
      Jaime Resano on 2026-12-21, and on 2026-12-22: an edit or a deletion of a deleted Máquina is refused as NOT_FOUND
      (it was accepted, now fixed), a notes edit saves exactly those notes, and an accepted request returns the row it
      wrote. Left: `return {}` of stop and start (M138, M172), which no law sees, the guard of the next Orden (M134), which
      only saves a query, and `return false` of `startQueuedProductionOrder` (M11, see Q8).

Treatment (2026-12-19, laws approved by Jaime Resano): the oracle now judges that a valid request is taken, that a
refusal names its reason, that a request declares the tables it writes, and that a request outside the schema is a bad
request, and (decided 2026-12-20) that receiving one shipment does not wait for a lock held on another. Its gaps went
from about 190 to 6:

- [ ] `trpc/treatment.ts` line 39: removing the `where` of the Órdenes read of `send` gives the same answers and only
      reads more rows. No law sees it.
- [ ] `schemas/treatment.ts` lines 23, 28, 31: a mutant that stops the schema from loading is a `setup-error`. Report
      to the framework.

Material lot (2026-12-20, laws approved by Jaime Resano): the oracle now judges that a valid request is taken and does
what it was asked, that a refusal names its reason (a row that is not there is named as such, not as unused), that a
request declares the tables it writes, that a receipt or edit of a quantity of zero or less and a use of 0 without an
Orden are bad requests, and that a certificate file holds the bytes sent, is removed with its Lote, and is untouched by
any other request, and (decided 2026-12-20) that a deletion returns the Lote it deleted. Its gaps went from about 123
to 17 (baseline passes, nothing nondeterministic). No law can see them:

- [x] `!newMaterialLot`, `!updatedMaterialLot` and `!newMovement`, with their refusals: deleted 2026-12-21. The row is
      inserted, locked or returned a line before, so no history reaches them.
- [x] `saveCertificate` returns its path (line 70) for `removeOnRollback`, and nothing after the save can fail.
- [x] `delete` removes the file of a Lote that has a certificate (lines 162-166): `hasCertificate` → true, `force` and
      the log of a failed removal change nothing a request can see.

The gap check keeps an evidence store between runs, and a run with a different `--source` list reads stale evidence:
files that pass show as unreached and tests as nondeterministic. Run it with `--no-store`.

Framework:

- [x] Q8: no longer a gap in `trpc/machine.ts` (2026-12-24), nothing to report.

Export (2026-12-21, decided by Jaime Resano): the file matches the old program's `ignore/FACTURAS.txt`, which credits the
output VAT account for every rate, one that charges no VAT included (amount 0). `files/accounting-export.ts` no longer
filters those rates; the content law, the amounts and latin1 models and the e2e test follow. Gap check: 0 gaps. A VAT record that
charges none is written with the rate `2100`, as the old program did (decided 2026-12-22, checked against the whole
file: it was the only difference).

Approved by Jaime Resano, 2026-12-29: a Cliente saved while its default Transporte or Forma de pago is deleted never ends
up holding it (law `deleted-record-not-held-at-once`, it failed before the Cliente row was locked), a Pedido file that
fails as it is written leaves nothing behind (`sales-failed-upload`), and the Artículo router loads with its requests
(`part-router-loads`).

- [ ] Pending: no oracle claims `src/files/sell-order.ts` (the folder of a Cliente and the path of a Pedido file).
