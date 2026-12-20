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
   `getDeliveryNoteGaps` are exactly the numbers the server accepts to fill.
2. For every accepted new date, it is not before the previous Albarán's day nor after the next one's, and not in the
   future. An unchanged day is never re-checked.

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

Edges: staged lines all 0, some 0, same Línea twice in one request, deleted Línea or Pedido staged, returns, deleting
a whole Albarán with several lines of one Línea, two deliveries at once.

## T6 Statuses (`lib/production-order.ts`, `lib/sell-order-line.ts`, `queries/*.ts`), pure and database

The status rules are written three times: the pure function, the server's, and the live-query filters.

1. For every Orden de producción, exactly one status filter includes it, and it is the status the function and the
   server give.
2. For every Orden, status follows: deleted (own, Línea, Pedido, in that order); else not produced → in production or
   pending; else in treatment, pending treatment or completed.
3. For every Línea and Pedido, the status is the one of their most urgent live Órdenes; 0 pending completes it.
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

Edges: produced null/0/negative, stop twice, next = the just-finished Orden, same Orden on two Máquinas, deleted
Máquina, restore after delete, start and remove at once.

## T8 Material lot stock (`trpc/material-lot.ts`), database

1. For every sequence of receipts, takes, returns and edits, remaining stock is never negative.
2. For every Lote with a movement that moved stock, its unit cannot change; with any movement it cannot be deleted.
3. For every inactive Material, no stock is added; taking is still allowed.
4. For every new Orden, each in-stock Colada of its active Materiales is recorded once with quantity 0; only such a
   record can be removed.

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

Needs Jaime Resano's decision (the law or its scope is undecided):

- [ ] M5: `centsToDecimal`, `formatCents` and `isSamePrice` are not owned by any oracle. Own them, or leave them out?
- [ ] M11: the VAT constant "0500", the flags, the concept, the accounts and the record order are only checked for width. Which are promised?
- [ ] M12: the while-typed law and the `work` ratio are not in the plan. Add them?
- [ ] I8: is the order of Facturas in the export, and of Albaranes in a Factura, promised? Two authority citations point at the wrong place.
- [ ] N2: the today clamp has no effect in any generated history, only a browser clock behind would. What should the law say?
- [ ] N7: `restartDeliveryNoteIdSequence` is observable only by test inserts. Is it worth an oracle?
- [ ] N8: two law sentences and the at-once law go beyond the plan. Keep them?
- [ ] S6: the speed-only branches have no cost law. Is there a rule?
- [ ] Q5: limits that hide work (at-once unit change, order after a move). Keep as limits, or model them?
- [ ] Q7: laws beyond the plan (idle stop refused, live Máquina, at-once T8, certificate). Keep them?
- [ ] C10: the admin flag from the session cookie is judged by nothing. In scope?
- [ ] C11: is the row order of a subset window promised?
- [ ] R5: the tag `work` ratio is not in the plan. Add it?

Decided, but the oracle change is not recorded. Check the oracle matches the decision:

- [ ] M9: `""` is not a price (existing code and tests). A `??` to `||` mutant survives.
- [ ] N1: an imported Albarán dated in the future blocks new Albaranes until an admin changes it (existing behavior).
- [ ] S10: the Pedido status follows its pending lines, not "most urgent live Órdenes" as T6.3 says. Update T6.3.
- [ ] Q6: the unit may change when only 0 uses are recorded (the code says yes, the law says nothing).
- [x] C4: a reception of exactly the rest is accepted. No mutant of the comparison survives (2026-12-19).
- [ ] C5: an Artículo used only by deleted Conjuntos can be deleted (it can today).
- [ ] R12: the width "12,5" reads as no number.

Partly done:

- [ ] M10: the zero row for an unpriced-only rate is open (split accents are fixed).
- [ ] I6: decide the send of an unpriced Factura (a sent Factura can be sent again, and unaccounting is allowed while accounted).
- [x] Q2: certificate removal on Lote deletion is a law of the material lot oracle (2026-12-20).
- [ ] C8: catalogue limits are out of date; `part.ts` has 240 gaps.

Work not done in app code:

- [ ] Q9: a dead early return in `removeFromQueues`. The function is now `removeFinishedProductionOrderFromQueues`, so check whether its guard is still dead.
- [x] R10: a mutant of the tag loop in `src/lib/part-tag.ts` hangs. The real loop ends on NaN (`unallocated` becomes NaN and `unallocated > 0` is false), so no guard is added. A mutant that loops forever synchronously is a known CLI limitation.
- [ ] Q10: `trpc/machine.ts` has one owner with 101 gaps. Split the ownership or add laws.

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

- [ ] `!newMaterialLot` (line 88), `!updatedMaterialLot` (131) and `!newMovement` (215), with the messages of their
      refusals and the NOT_FOUND of line 132: the row is inserted, locked or returned a line before. Delete them?
- [ ] `saveCertificate` returns its path (line 70) for `removeOnRollback`, and nothing after the save can fail.
- [ ] `delete` removes the file of a Lote that has a certificate (lines 162-166): `hasCertificate` → true, `force` and
      the log of a failed removal change nothing a request can see.

The gap check keeps an evidence store between runs, and a run with a different `--source` list reads stale evidence:
files that pass show as unreached and tests as nondeterministic. Run it with `--no-store`.

Framework:

- [ ] Q8: a `startQueuedProductionOrder` return-value mutant looks invalid. Report it to the framework.
