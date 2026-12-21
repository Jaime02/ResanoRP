/*
This oracle owns the numbers and the dates of the Albaranes: which gaps of the numbering are offered and accepted, and
which days a new or edited Albarán may take. It runs the real tRPC router of src/trpc/delivery-note.ts over a real
Postgres, and src/lib/delivery-note.ts over its rows.

```ts
getDeliveryNoteGaps(albaranes, lastImported) // → the numbers the server fills, each with the next Albarán's date
deliveryNote.createWithLines({ id: 3, ... }) // → takes the gap 3 with the day of the Albarán after it
deliveryNote.create({ deliveryDate, ... }) // → the next number, if the day is from the last Albarán's to today
deliveryNote.update({ id, deliveryDate }) // → a new day between the neighbours and not after today
deliveryNote.update({ id, deliveryDate, deliveryMethodId }) // → accepted whatever the day, when it keeps its day
```

A day is a day in Madrid while the server runs in UTC, so 23:30Z of 31 December is already next year, and two instants of
one UTC day can be two days of the business. The imported Albaranes, numbered up to the last imported one, are not always
in order. So a number can be missing between two Albaranes whose days are the wrong way round, and an imported Albarán
can be dated after today because someone mistyped it.

The laws. For every sequence of creations, gap fillings and deletions, numbers are unique, a new Albarán without a
number takes the one after the highest, and the gaps offered by getDeliveryNoteGaps are exactly the numbers the server
accepts to fill. For every accepted new date, it is not before the previous Albarán's day nor after the next one's, and
not in the future, and a date with neither fault is accepted. An unchanged day is never re-checked. The same holds for
two calls at once.

How the oracle knows. The model keeps the number and the instant of each Albarán, the last imported number and the
clock, and compares days in Madrid. The histories start from an import and pick rows by position. The driver calls the
router with the server's clock faked and TZ set to UTC, gives getDeliveryNoteGaps the rows both as they are and as the
query of the UI filters them, and finds the accepted numbers by trying each one up to past the highest in a transaction
that it rolls back. For two calls at once, a deferred trigger holds the first one at its commit until the second one has
finished or waits on a lock, and the outcome must be the one of either order.

Limits. The accepted numbers are tried with the date of the next Albarán, the one the UI offers. Invoiced Albaranes, the
Líneas and their quantities, the printed PDF and the number the create form shows are not observed. A refusal is not
told apart by its message. The sequence behind the id, which only inserts without a number use, is not observed: the
router passes an id to every insert, so restartDeliveryNoteIdSequence, which a gap fill calls, changes no number it
returns (decided, 2026-12-16).
*/
import { isDeepStrictEqual } from "node:util";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import * as fc from "fast-check";
import { Client } from "pg";
import { vi } from "vitest";

import { getDeliveryNoteGaps } from "@/lib/delivery-note";

// The server runs in UTC, so a day taken in the zone of the process is the wrong one
process.env.TZ = "UTC";

const { db, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { appRouter } = await import("@/trpc/app-router");

// Sorted. Both changes of the clocks, and midnights where the day in UTC and in Madrid differ
const INSTANTS = [
  "2026-03-28T12:00:00+01:00",
  "2026-03-28T23:30:00+01:00",
  "2026-03-29T00:30:00+01:00",
  "2026-03-29T23:30:00+02:00",
  "2026-03-30T00:30:00+02:00",
  "2026-10-25T00:30:00+02:00",
  "2026-10-25T23:59:59.999+01:00",
  "2026-10-26T00:30:00+01:00",
  "2026-12-31T12:00:00Z",
  "2026-12-31T23:30:00Z",
];
const LAST = INSTANTS.length - 1;
const MAX_IMPORTED = 5;
const QUANTITY = 1_000_000;

// Instants are positions in INSTANTS. "at: null" is no date: the next Albarán's one in a gap, else now
type TAction =
  | { kind: "create"; at: number | null }
  | { kind: "fill"; which: number; offered: boolean; at: number | null }
  | { kind: "delete"; note: number }
  | { kind: "update"; note: number; at: number | null }
  | { kind: "wait" };

interface THistory {
  clock: number;
  lastImported: number | null;
  // The imported Albaranes by number: the position is the number minus one, and null is a number that is missing
  imported: Array<number | null>;
  steps: Array<TAction>;
  // Two calls at once, the first one held before its commit
  last: [TAction, TAction] | null;
}

// The imported Albaranes: in order and past, past in any order, or of any day, mistyped ones included
type TImports = "ordered" | "any order" | "any day";

type TWrite =
  | { kind: "create"; id?: number; at: number | null }
  | { kind: "delete"; id: number }
  | { kind: "update"; id: number; at: number };

// ---- The model ----

interface TState {
  lastImported: number | null;
  now: number;
  notes: Map<number, number>;
}

const madridFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" });
const DAYS = INSTANTS.map((instant) => madridFormat.format(new Date(instant)));
const toDay = (date: Date) => madridFormat.format(date);

const idsOf = (state: TState) => [...state.notes.keys()].sort((a, b) => a - b);
const previousOf = (state: TState, id: number) =>
  idsOf(state)
    .filter((each) => each < id)
    .at(-1);
const nextOf = (state: TState, id: number) => idsOf(state).find((each) => each > id);
const dayOfNote = (state: TState, id: number) => DAYS[state.notes.get(id)!];

// The numbers missing after the last imported Albarán, or after the lowest one, up to the highest one
function missingOf(state: TState) {
  const ids = idsOf(state);
  const first = state.lastImported ?? ids.at(0) ?? 0;
  const highest = ids.at(-1) ?? 0;
  return Array.from({ length: highest }, (_, index) => index + 1).filter((id) => id > first && !state.notes.has(id));
}

// The gaps are the missing numbers that some day fits: from the one of the Albarán before to the one of the Albarán
// after, and not after today
function gapsOf(state: TState) {
  const hasDay = (id: number) => {
    const previous = previousOf(state, id);
    const next = dayOfNote(state, nextOf(state, id)!);
    return (
      previous === undefined || (dayOfNote(state, previous) <= next && dayOfNote(state, previous) <= DAYS[state.now])
    );
  };
  return missingOf(state).filter(hasDay);
}

function isInOrder(state: TState, id: number, day: string) {
  const previous = previousOf(state, id);
  const next = nextOf(state, id);
  return (
    (previous === undefined || day >= dayOfNote(state, previous)) &&
    (next === undefined || day <= dayOfNote(state, next))
  );
}

const isNewDateAllowed = (state: TState, id: number, at: number) =>
  DAYS[at] <= DAYS[state.now] && isInOrder(state, id, DAYS[at]);

function apply(before: TState, write: TWrite): { state: TState; outcome: string } {
  const refused = { state: before, outcome: "refused" };
  const state = { ...before, notes: new Map(before.notes) };
  switch (write.kind) {
    case "create": {
      if (write.id !== undefined && !gapsOf(before).includes(write.id)) return refused;
      const id = write.id ?? Math.max(0, ...before.notes.keys()) + 1;
      const next = nextOf(before, id);
      const at = write.at ?? (next === undefined ? before.now : before.notes.get(next)!);
      if (!isNewDateAllowed(before, id, at)) return refused;
      state.notes.set(id, at);
      return { state, outcome: `ok ${id}` };
    }
    case "delete":
      if (!state.notes.delete(write.id)) return refused;
      return { state, outcome: `ok ${write.id}` };
    case "update":
      if (!before.notes.has(write.id)) return refused;
      // An unchanged day is never re-checked
      if (DAYS[write.at] !== dayOfNote(before, write.id) && !isNewDateAllowed(before, write.id, write.at)) {
        return refused;
      }
      state.notes.set(write.id, write.at);
      return { state, outcome: `ok ${write.id}` };
  }
}

function snapshot(state: TState, outcomes: Array<string>) {
  const offered = gapsOf(state).map((id) => [id, dayOfNote(state, nextOf(state, id)!)]);
  return {
    outcomes,
    notes: idsOf(state).map((id) => [id, dayOfNote(state, id)]),
    offered,
    // The server accepts exactly what is offered
    accepted: offered,
  };
}
type TSnapshot = ReturnType<typeof snapshot>;
type TField = keyof TSnapshot;

const pick = <TItem>(items: Array<TItem>, position: number): TItem | undefined => items[position % items.length];

// The positions of an action made into the rows they name, or undefined when there is no such write
function toWrite(state: TState, action: TAction): TWrite | undefined {
  // The last Albarán first, whose number the next creation takes again
  const noteAt = (position: number) => pick(idsOf(state).reverse(), position);
  switch (action.kind) {
    case "create":
      return action;
    case "fill": {
      const gaps = gapsOf(state);
      const id = action.offered && gaps.length > 0 ? pick(gaps, action.which)! : action.which + 1;
      return { kind: "create", id, at: action.at };
    }
    case "delete": {
      const id = noteAt(action.note);
      return id === undefined ? undefined : { kind: "delete", id };
    }
    case "update": {
      const id = noteAt(action.note);
      return id === undefined ? undefined : { kind: "update", id, at: action.at ?? state.notes.get(id)! };
    }
    case "wait":
      return undefined;
  }
}

function initialState(history: THistory, imports: TImports): TState {
  const count = history.lastImported ?? 0;
  const numbered = history.imported
    .slice(0, count)
    .flatMap((at, index) => (at === null ? [] : [{ id: index + 1, at }]));
  const past = numbered.map(({ at }) => (imports === "any day" ? at : at % (history.clock + 1)));
  if (imports === "ordered") past.sort((a, b) => a - b);
  return {
    lastImported: history.lastImported,
    now: history.clock,
    notes: new Map(numbered.map(({ id }, index) => [id, past[index]])),
  };
}

interface TStep {
  writes: Array<TWrite>;
  before: TState;
  after: TState;
  outcomes: Array<string>;
  // Every observation the laws allow, the first one the one of running the calls in order
  allowed: Array<TSnapshot>;
}

function runInOrder(state: TState, writes: Array<TWrite>, order: Array<number>) {
  const outcomes: Array<string> = [];
  let current = state;
  for (const index of order) {
    const result = apply(current, writes[index]);
    outcomes[index] = result.outcome;
    current = result.state;
  }
  return { state: current, outcomes };
}

// The first step is the import itself
function model(history: THistory, imports: TImports): Array<TStep> {
  let state = initialState(history, imports);
  const steps: Array<Array<TAction>> = [
    [],
    ...history.steps.map((action) => [action]),
    ...(history.last ? [history.last] : []),
  ];
  return steps.map((actions) => {
    if (actions.some((action) => action.kind === "wait")) state = { ...state, now: Math.min(state.now + 1, LAST) };
    const before = state;
    const writes = actions.flatMap((action) => toWrite(before, action) ?? []);
    const inOrder = runInOrder(
      before,
      writes,
      writes.map((_, index) => index),
    );
    state = inOrder.state;
    const allowed = [snapshot(inOrder.state, inOrder.outcomes)];
    if (writes.length === 2) {
      const reversed = runInOrder(before, writes, [1, 0]);
      allowed.push(snapshot(reversed.state, reversed.outcomes));
    }
    return { writes, before, after: inOrder.state, outcomes: inOrder.outcomes, allowed };
  });
}

// ---- The driver ----

const dateOf = (at: number) => new Date(INSTANTS[at]);
const stagedSellOrderLines = [{ id: 1, quantity: 1 }];

// A trigger that runs at commit holds the first transaction that wrote an Albarán once it is armed
await db.execute("CREATE SCHEMA gate");
await db.execute("CREATE SEQUENCE gate.turn");
await db.execute("SELECT setval('gate.turn', 2)");
await db.execute(`CREATE FUNCTION gate.hold() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF nextval('gate.turn') = 1 THEN PERFORM pg_advisory_xact_lock(7, 7); END IF;
    RETURN NULL;
  END $$`);
await db.execute(`CREATE CONSTRAINT TRIGGER gate_hold AFTER INSERT OR UPDATE OR DELETE ON delivery_note
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gate.hold()`);

async function atOnce(first: () => Promise<string>, second: () => Promise<string>) {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock(7, 7)");
    await client.query("SELECT setval('gate.turn', 1, false)");
    const waitFor = async (call: Promise<string>, waiting: number) => {
      const settled: Array<true> = [];
      void call.then(() => settled.push(true));
      for (let attempt = 0; settled.length === 0; attempt++) {
        const { rows } = await client.query<{ count: number }>(
          "SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        if (rows[0].count >= waiting) return true;
        if (attempt === 2000) throw new Error("the calls neither finished nor waited on a lock");
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return false;
    };
    const firstCall = first();
    const isHeld = await waitFor(firstCall, 1);
    if (!isHeld) await client.query("SELECT setval('gate.turn', 2)");
    const secondCall = second();
    await waitFor(secondCall, isHeld ? 2 : 1);
    await client.query("SELECT pg_advisory_unlock(7, 7)");
    return await Promise.all([firstCall, secondCall]);
  } finally {
    await client.query("SELECT setval('gate.turn', 2)");
    await client.end();
  }
}

async function seed({ lastImported, notes }: TState) {
  await resetDatabase();
  await db
    .insert(schema.dbTableConfiguration)
    .values({ legalName: "Empresa", vatPercentage: 21, lastImportedDeliveryNoteId: lastImported });
  await db.insert(schema.dbTableClient).values({
    name: "Cliente",
    legalName: "Cliente",
    address: "Calle",
    city: "Pamplona",
    postalCode: "31001",
    taxId: "A0",
  });
  await db.insert(schema.dbTableSellOrder).values({ clientId: 1, receptionDate: dateOf(0) });
  await db.insert(schema.dbTableSellOrderLine).values({
    sellOrderId: 1,
    description: "pieza",
    partPrice: "1",
    quantity: QUANTITY,
    pendingQuantity: QUANTITY,
  });
  for (const [id, at] of notes) {
    await db
      .insert(schema.dbTableDeliveryNote)
      .values({ id, clientId: 1, createdAt: dateOf(0), deliveryDate: dateOf(at) });
  }
}

const callerOf = (database: Parameters<typeof appRouter.createCaller>[0]) =>
  appRouter.createCaller(database).deliveryNote;
type TCaller = ReturnType<typeof callerOf>;

async function call(caller: TCaller, write: TWrite) {
  switch (write.kind) {
    case "create":
      return write.at === null
        ? caller.createWithLines({ clientId: 1, id: write.id, deliveryMethodId: null, stagedSellOrderLines })
        : caller.create({ clientId: 1, id: write.id, deliveryMethodId: null, deliveryDate: dateOf(write.at) });
    case "delete":
      return caller.delete({ id: write.id });
    case "update":
      return caller.update({ id: write.id, deliveryMethodId: null, deliveryDate: dateOf(write.at) });
  }
}

const isRefusal = (error: unknown) =>
  error instanceof TRPCError && (error.code === "BAD_REQUEST" || error.code === "NOT_FOUND");

async function outcomeOf(write: TWrite) {
  try {
    const result = await call(callerOf({ cookie: null, db, ip: undefined, isAdmin: true }), write);
    return `ok ${result.item.id}`;
  } catch (error) {
    if (isRefusal(error)) return "refused";
    return `crashed: ${String(error)}`;
  }
}

const readNotes = () => db.query.dbTableDeliveryNote.findMany({ orderBy: { id: "desc" } });

const ROLLBACK = new Error("rolled back");

// The numbers the server takes when asked for them, each with the date of the Albarán after it, as the UI asks. Of the
// numbers in use only the highest is tried, to keep the runs short
async function readAccepted(notes: Awaited<ReturnType<typeof readNotes>>) {
  const accepted: Array<[number, string]> = [];
  const highest = notes.at(0)?.id ?? 0;
  for (let id = 1; id <= highest + 1; id++) {
    if (id !== highest && notes.some((note) => note.id === id)) continue;
    const next = notes.filter((note) => note.id > id).at(-1);
    try {
      await db.transaction(async (tx) => {
        const { item } = await callerOf({ cookie: null, db: tx, ip: undefined, isAdmin: true }).create({
          clientId: 1,
          id,
          deliveryMethodId: null,
          deliveryDate: next?.deliveryDate ?? new Date(),
        });
        accepted.push([item.id, toDay(item.deliveryDate)]);
        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK && !isRefusal(error)) {
        accepted.push([id, `crashed: ${String(error)}`]);
      }
    }
  }
  return accepted;
}

async function read(
  outcomes: Array<string>,
  lastImported: number | null,
  probe: (notes: Awaited<ReturnType<typeof readNotes>>) => Promise<unknown>,
) {
  const notes = await readNotes();
  const gaps = (rows: typeof notes) => {
    try {
      return getDeliveryNoteGaps(rows, lastImported, new Date()).map(({ id, nextDeliveryDate }) => [
        id,
        toDay(nextDeliveryDate),
      ]);
    } catch (error) {
      return `crashed: ${String(error)}`;
    }
  };
  const all = gaps(notes);
  // The queries of the UI bring the ones after the last imported Albarán, and the highest one up to it
  const imported = (id: number) => lastImported !== null && id <= lastImported;
  const previousId = Math.max(...notes.map((note) => note.id).filter(imported));
  const queried = gaps(notes.filter((note) => !imported(note.id) || note.id === previousId));
  return {
    outcomes,
    notes: [...notes].reverse().map((note) => [note.id, toDay(note.deliveryDate)]),
    offered: isDeepStrictEqual(all, queried) ? all : { all, queried },
    accepted: await probe(notes),
  };
}

const driverOf =
  (imports: TImports, probes: boolean) =>
  async (history: THistory, observe: (checkpoint: string, value: unknown) => void) => {
    vi.useFakeTimers({ toFake: ["Date"], now: dateOf(history.clock) });
    try {
      const steps = model(history, imports);
      await seed(steps[0].before);
      let probed: { state: string; accepted: unknown } | undefined;
      const probe = async (notes: Awaited<ReturnType<typeof readNotes>>) => {
        if (!probes) return null;
        const state = JSON.stringify([notes, Date.now()]);
        if (probed?.state !== state) probed = { state, accepted: await readAccepted(notes) };
        return probed.accepted;
      };
      for (const [index, { writes, before }] of steps.entries()) {
        vi.setSystemTime(dateOf(before.now));
        const calls = writes.map((write) => async () => outcomeOf(write));
        const outcomes =
          calls.length === 2 ? await atOnce(calls[0], calls[1]) : calls.length === 1 ? [await calls[0]()] : [];
        observe(
          index === 0 ? "after the import" : `after step ${index} (${writes.map(({ kind }) => kind).join(" + ")})`,
          await read(outcomes, history.lastImported, probe),
        );
      }
    } finally {
      vi.useRealTimers();
    }
  };

// ---- The check ----

const check =
  (law: string, fields: Array<TField>) =>
  (_history: THistory, observations: ReadonlyArray<Observation>, expected: Array<TStep>) => {
    const only = (value: TSnapshot) => Object.fromEntries(fields.map((field) => [field, value[field]]));
    for (const [index, { checkpoint, value }] of observations.entries()) {
      const observed = only(value as TSnapshot);
      const allowed = expected[index].allowed.map(only);
      if (allowed.some((each) => isDeepStrictEqual(each, observed))) continue;
      const field = fields.find((key) => !isDeepStrictEqual(observed[key], allowed[0][key]))!;
      const message = `${field} ${JSON.stringify(observed[field])}, expected ${JSON.stringify(allowed[0][field])}`;
      return differs(checkpoint, law, observed, allowed[0], message) ?? violation(checkpoint, message, law);
    }
    return differs("end of the history", law, observations.length, expected.length) ?? pass;
  };

// ---- The histories ----

const at = fc.nat({ max: LAST });
const position = fc.nat({ max: 5 });

const ACTIONS = {
  create: fc.record({ kind: fc.constant("create" as const), at: fc.option(at, { nil: null, freq: 3 }) }),
  fill: fc.record({
    kind: fc.constant("fill" as const),
    which: fc.nat({ max: 8 }),
    offered: fc.boolean(),
    at: fc.option(at, { nil: null, freq: 2 }),
  }),
  delete: fc.record({ kind: fc.constant("delete" as const), note: position }),
  update: fc.record({ kind: fc.constant("update" as const), note: position, at: fc.option(at, { nil: null }) }),
  wait: fc.record({ kind: fc.constant("wait" as const) }),
};

const actionOf = (weights: Partial<Record<TAction["kind"], number>>) =>
  fc.oneof(
    ...Object.entries(weights).map(([kind, weight]) => ({
      arbitrary: ACTIONS[kind as TAction["kind"]] as fc.Arbitrary<TAction>,
      weight,
    })),
  );

const historiesOf = (
  weights: Partial<Record<TAction["kind"], number>>,
  last: fc.Arbitrary<[TAction, TAction] | null> = fc.constant(null),
  maxLength = 10,
): fc.Arbitrary<THistory> =>
  fc.record({
    clock: at,
    lastImported: fc.option(fc.integer({ min: 1, max: MAX_IMPORTED }), { nil: null, freq: 2 }),
    imported: fc.array(fc.option(at, { nil: null, freq: 3 }), { maxLength: MAX_IMPORTED, size: "max" }),
    steps: fc.array(actionOf(weights), { maxLength, size: "max" }),
    last,
  });

// ---- The constructed histories ----

const next: TAction = { kind: "create", at: null };
const on = (date: number): TAction => ({ kind: "create", at: date });
const fill = (date: number | null = null, which = 0): TAction => ({ kind: "fill", which, offered: true, at: date });
const ask = (id: number): TAction => ({ kind: "fill", which: id - 1, offered: false, at: null });
// 0 is the highest Albarán, 1 the one before it
const drop = (note = 0): TAction => ({ kind: "delete", note });
const redate = (note: number, date: number | null): TAction => ({ kind: "update", note, at: date });
const wait: TAction = { kind: "wait" };

const imported = (
  lastImported: number | null,
  dates: Array<number | null>,
  clock: number,
  ...steps: Array<TAction>
): THistory => ({ clock, lastImported, imported: dates, steps, last: null });
const pair = (before: THistory, first: TAction, second: TAction): THistory => ({ ...before, last: [first, second] });

// Each history runs the real database, so the budget is in line with the other database oracles
const BUDGET = { runs: 8, bases: 1, fixedSeeds: [20261212] };

const AUTHORITY = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T4): the law above.";

const oracle = ({
  id,
  law,
  statement,
  authority,
  limits = "See the limits of the file.",
  imports,
  fields,
  histories,
  tag,
  calibration,
}: {
  id: string;
  law: string;
  statement: string;
  authority: string;
  limits?: string;
  imports: TImports;
  fields: Array<TField>;
  histories: {
    arbitrary: fc.Arbitrary<THistory>;
    constructed: Array<{ name: string; enters: Array<string>; build: () => THistory }>;
  };
  tag: (step: TStep) => Array<string>;
  calibration: [string, string, (observed: TSnapshot) => void];
}) => {
  const driver = driverOf(imports, fields.includes("accepted"));
  const [name, constructed, change] = calibration;
  return {
    id,
    law: { statement, authority: `${AUTHORITY} ${authority}`, limits },
    histories: {
      ...BUDGET,
      ...histories,
      states: [...new Set(histories.constructed.flatMap(({ enters }) => enters))],
    },
    model: (history: THistory) => model(history, imports),
    reached: (_history: THistory, _trace: ReadonlyArray<Observation>, expected: Array<TStep>) =>
      new Set(expected.flatMap(tag)),
    driver,
    check: check(law, fields),
    calibrations: [
      {
        name,
        law,
        history: { constructed },
        // A wrong answer: what the driver observed, changed on the way to the check
        driver: async (history: THistory, observe: (checkpoint: string, value: unknown) => void) =>
          driver(history, (checkpoint, value) => {
            const observed = structuredClone(value as TSnapshot);
            change(observed);
            observe(checkpoint, observed);
          }),
      },
    ],
  };
};

// ---- Gaps ----

const succeeded = (step: TStep) => step.outcomes.at(0)?.startsWith("ok") === true;
const writeOf = (step: TStep) => step.writes.at(0);

const EMPTY = "no Albaranes";
const NONE_IMPORTED = "a gap with no Albarán imported";
const BELOW_ALL = "a gap between the last imported number and the lowest Albarán";
const ABOVE_ALL = "the last imported number above every Albarán";
const LAST_DELETED = "the last Albarán deleted and its number taken again";
const FILLED = "a gap filled";
const NOT_A_GAP = "a number that is not a gap refused";
const SAME_DAY_REVERSED = "a number missing between two Albaranes of one day, the one before dated later";

const reversedInOneDay = (state: TState, id: number) => {
  const previous = previousOf(state, id);
  const next = nextOf(state, id);
  return (
    previous !== undefined &&
    next !== undefined &&
    dayOfNote(state, previous) === dayOfNote(state, next) &&
    state.notes.get(previous)! > state.notes.get(next)!
  );
};

const gapStates = (step: TStep) => {
  const states: Array<string> = [];
  const { before, after } = step;
  const ids = idsOf(after);
  const gaps = gapsOf(after);
  if (ids.length === 0) states.push(EMPTY);
  if (after.lastImported === null && gaps.length > 0) states.push(NONE_IMPORTED);
  if (after.lastImported !== null && ids.length > 0) {
    if (gaps.some((id) => id < ids[0])) states.push(BELOW_ALL);
    if (ids.at(-1)! < after.lastImported) states.push(ABOVE_ALL);
  }
  const write = writeOf(step);
  if (write?.kind === "delete" && write.id === idsOf(before).at(-1)) states.push(LAST_DELETED);
  if (write?.kind === "create" && write.id !== undefined) {
    if (succeeded(step)) states.push(FILLED);
    else if (!gapsOf(before).includes(write.id)) states.push(NOT_A_GAP);
  }
  if (missingOf(after).some((id) => reversedInOneDay(after, id))) states.push(SAME_DAY_REVERSED);
  return states;
};

const gapHistories = [
  {
    name: "no Albaranes, then gaps of the app",
    enters: [EMPTY, NONE_IMPORTED, FILLED, NOT_A_GAP, LAST_DELETED],
    build: () => imported(null, [], 4, next, on(4), next, drop(1), ask(1), ask(9), fill(), drop(), next, drop()),
  },
  {
    name: "imported ones deleted",
    enters: [ABOVE_ALL, FILLED],
    build: () => imported(3, [0, null, 0], 4, ask(2), drop(), next, next, next, next, drop(1), fill()),
  },
  {
    name: "a gap below every Albarán",
    enters: [BELOW_ALL, FILLED],
    build: () => imported(2, [0], 4, next, next, next, drop(3), drop(2), drop(1), ask(1), fill()),
  },
  {
    // The Albarán after the gap is the next by number, not the first one saved
    name: "a gap before Albaranes saved out of order",
    enters: [FILLED],
    build: () => imported(null, [], 4, on(2), on(2), on(2), on(4), drop(1), drop(1), fill(2, 1), fill()),
  },
  {
    name: "a gap between two Albaranes of one day",
    enters: [SAME_DAY_REVERSED],
    build: () => imported(null, [], 1, on(1), next, on(0), drop(1)),
  },
];

const gaps = oracle({
  id: "delivery-note-gaps",
  law: "offered gaps",
  statement:
    "For every sequence of creations, gap fillings and deletions, numbers are unique, a new Albarán without a number " +
    "takes the one after the highest, and the gaps offered by getDeliveryNoteGaps are exactly the numbers the server " +
    "accepts to fill.",
  authority: 'src/trpc/delivery-note.ts: "Takes the next number, or fills the gap of the given id".',
  limits: "The imported Albaranes are in the order of their dates, and none is dated after today.",
  imports: "ordered",
  fields: ["outcomes", "notes", "offered", "accepted"],
  histories: {
    arbitrary: historiesOf({ create: 4, fill: 3, delete: 3, wait: 1 }),
    constructed: gapHistories,
  },
  tag: gapStates,
  calibration: [
    "a gap not offered",
    "imported ones deleted",
    (observed) => (observed.offered = observed.offered.slice(1)),
  ],
});
oracleProperty({
  owns: [
    "src/lib/delivery-note.ts",
    "src/db/functions/delivery-note.ts#assertDeliveryNoteGap",
    "src/db/functions/delivery-note.ts#getNextDeliveryNoteId",
    "src/trpc/delivery-note.ts#insertDeliveryNote",
  ],
  ...gaps,
});

// ---- Dates ----

const BEFORE_PREVIOUS = "a day before the previous Albarán's refused";
const AFTER_NEXT = "a day after the next Albarán's refused";
const SAME_DAY = "the day of a neighbour accepted";
const FUTURE = "a day after today refused";
const LATER_TODAY = "a later instant of today accepted";
const UTC_DIFFERS = "a new date that the days in UTC would judge the other way";
const DEFAULT_IN_GAP = "a gap filled without a date";
const KEPT = "an unchanged day accepted out of order";
const OTHER_INSTANT = "a time of a neighbour's day, other than its own, accepted";
const LAST_INSTANT_OF_DAY = "the last instant of today accepted";
const BLOCKED = "a new Albarán refused behind an imported one dated after today";
const LAST_OF_DAY = INSTANTS.indexOf("2026-10-25T23:59:59.999+01:00");

const utcDay = (at: number) => new Date(INSTANTS[at]).toISOString().slice(0, 10);

const dateStates = (step: TStep) => {
  const write = writeOf(step);
  if (!write || write.kind === "delete") return [];
  const { before } = step;
  const id = write.id ?? Math.max(0, ...before.notes.keys()) + 1;
  const previous = previousOf(before, id);
  const following = nextOf(before, id);
  const states: Array<string> = [];
  if (write.kind === "create" && write.at === null && write.id !== undefined && succeeded(step)) {
    states.push(DEFAULT_IN_GAP);
  }
  if (write.kind === "update" && DAYS[write.at] === dayOfNote(before, id)) {
    if (!isInOrder(before, id, DAYS[write.at])) states.push(KEPT);
    return states;
  }
  if (write.at === null || (write.kind === "create" && write.id !== undefined && !gapsOf(before).includes(write.id))) {
    return states;
  }
  const day = DAYS[write.at];
  const neighbours = [previous, following].flatMap((each) => (each === undefined ? [] : [before.notes.get(each)!]));
  if (succeeded(step)) {
    if (neighbours.some((each) => DAYS[each] === day)) states.push(SAME_DAY);
    if (neighbours.some((each) => DAYS[each] === day && each !== write.at)) states.push(OTHER_INSTANT);
    if (write.at > before.now) states.push(LATER_TODAY);
    if (write.at === LAST_OF_DAY && DAYS[before.now] === day) states.push(LAST_INSTANT_OF_DAY);
  } else if (day > DAYS[before.now]) {
    states.push(FUTURE);
  } else {
    if (previous !== undefined && day < dayOfNote(before, previous)) states.push(BEFORE_PREVIOUS);
    if (following !== undefined && day > dayOfNote(before, following)) states.push(AFTER_NEXT);
  }
  const utcAccepts =
    utcDay(write.at) <= utcDay(before.now) &&
    (previous === undefined || utcDay(write.at) >= utcDay(before.notes.get(previous)!)) &&
    (following === undefined || utcDay(write.at) <= utcDay(before.notes.get(following)!));
  if (utcAccepts !== succeeded(step)) states.push(UTC_DIFFERS);
  return states;
};

const dates = oracle({
  id: "delivery-note-dates",
  law: "dates in order",
  statement:
    "For every accepted new date, it is not before the previous Albarán's day nor after the next one's, and not in " +
    "the future, and a date with neither fault is accepted. An unchanged day is never re-checked.",
  authority:
    'src/db/functions/delivery-note.ts: "Only new dates are checked, the migrated Albaranes are not always in order", ' +
    'src/messages/delivery-note.ts: "La fecha no puede ser anterior a la del Albarán".',
  limits:
    "An imported Albarán dated after today blocks new Albaranes until its day comes or an admin changes its day, " +
    "as it does today (existing behavior).",
  imports: "any order",
  fields: ["outcomes", "notes"],
  histories: {
    arbitrary: historiesOf({ create: 4, fill: 2, delete: 2, update: 5, wait: 1 }),
    constructed: [
      {
        name: "both sides of each neighbour",
        enters: [BEFORE_PREVIOUS, AFTER_NEXT, SAME_DAY, FUTURE, DEFAULT_IN_GAP, UTC_DIFFERS],
        build: () =>
          imported(null, [], 6, on(2), on(1), on(3), on(4), redate(1, 5), redate(1, 4), redate(0, 7), drop(1), fill()),
      },
      {
        name: "the ends of the days of the changes of the clocks",
        enters: [LATER_TODAY, FUTURE, UTC_DIFFERS],
        build: () => imported(null, [], 5, on(6), redate(0, 7), wait, wait, on(8), on(9), wait, wait, on(9), on(8)),
      },
      {
        name: "midnight of New Year in Madrid",
        enters: [UTC_DIFFERS],
        build: () => imported(null, [], 9, on(9), on(8), redate(0, 8), on(8)),
      },
      {
        name: "imported out of order",
        enters: [KEPT, AFTER_NEXT, BEFORE_PREVIOUS],
        build: () => imported(3, [6, 1, 3], 7, redate(1, null), redate(1, 2), redate(1, 7), on(3), on(2)),
      },
      {
        name: "two dates on one day, the second earlier",
        enters: [OTHER_INSTANT],
        build: () => imported(null, [], 1, on(1), on(0)),
      },
      {
        name: "a gap filled later on its neighbours' day",
        enters: [OTHER_INSTANT],
        build: () => imported(null, [], 1, on(0), on(0), on(0), drop(1), fill(1)),
      },
      {
        name: "an unchanged day moved to another time, out of order",
        enters: [KEPT],
        build: () => imported(2, [6, 1], 7, redate(0, 0)),
      },
      {
        name: "the last instant of today, from an earlier time",
        enters: [LAST_INSTANT_OF_DAY],
        build: () => imported(null, [], 5, on(LAST_OF_DAY)),
      },
    ],
  },
  tag: dateStates,
  calibration: [
    "a refused date accepted",
    "both sides of each neighbour",
    (observed) => (observed.outcomes = observed.outcomes.map((outcome) => (outcome === "refused" ? "ok" : outcome))),
  ],
});
oracleProperty({
  owns: [
    "src/db/functions/delivery-note.ts#assertDeliveryDateInOrder",
    "src/db/functions/delivery-note.ts#getPreviousDeliveryNote",
    "src/db/functions/delivery-note.ts#getNextDeliveryNote",
    "src/db/functions/delivery-note.ts#getDeliveryNote",
    "src/schemas/delivery-note.ts#baseDeliveryNoteSchema",
    "src/schemas/delivery-note.ts#newDeliveryDateSchema",
    "src/lib/dates.ts#startOfAppDay",
    "src/lib/dates.ts#endOfAppDay",
    "src/lib/dates.ts#isSameAppDay",
    "src/trpc/delivery-note.ts",
  ],
  ...dates,
});

// ---- Gaps between imported Albaranes that are out of order ----

const UNFILLABLE = "a gap between days the wrong way round";
const unfillable = (step: TStep) =>
  missingOf(step.after).some(
    (id) => dayOfNote(step.after, previousOf(step.after, id) ?? id) > dayOfNote(step.after, nextOf(step.after, id)!),
  )
    ? [UNFILLABLE]
    : [];

const disordered = oracle({
  id: "delivery-note-gaps-disordered",
  law: "offered gaps with imports out of order",
  statement:
    "For every import in any order of dates, and every sequence after it, the gaps offered by getDeliveryNoteGaps are " +
    "exactly the numbers the server accepts to fill.",
  authority: 'src/db/functions/delivery-note.ts: "the migrated Albaranes are not always in order".',
  imports: "any order",
  fields: ["offered", "accepted"],
  histories: {
    arbitrary: historiesOf({ create: 4, fill: 1, delete: 3 }),
    constructed: [
      { name: "imports in order", enters: [], build: () => gapHistories[1].build() },
      {
        name: "the imported Albaranes before a gap deleted",
        enters: [UNFILLABLE],
        build: () => imported(2, [5, 0], 7, on(1), on(2), drop(1), drop(1)),
      },
    ],
  },
  tag: unfillable,
  calibration: [
    "a gap not accepted",
    "imports in order",
    (observed) => (observed.accepted = observed.accepted.slice(1)),
  ],
});
oracleProperty({ owns: ["src/db/functions/delivery-note.ts#assertDeliveryNoteGap"], ...disordered });

// ---- An unchanged day after today ----

const KEPT_FUTURE = "a day after today kept";
const futureKept = oracle({
  id: "delivery-note-unchanged-future-day",
  law: "unchanged day",
  statement:
    "For every imported Albarán of any day, an update that keeps its day is accepted, and one dated after today blocks " +
    "new Albaranes until its day comes or an admin changes its day.",
  authority:
    'src/db/functions/delivery-note.ts: "Only new dates are checked". Decision by Jaime Resano (GitHub Jaime02): the ' +
    "block by an imported Albarán dated after today is the existing behavior, kept.",
  imports: "any day",
  fields: ["outcomes", "notes"],
  histories: {
    arbitrary: historiesOf({ create: 2, update: 5, delete: 1, wait: 1 }),
    constructed: [
      { name: "a past day kept", enters: [], build: () => imported(1, [0], 4, redate(0, null)) },
      {
        name: "a mistyped date in the future",
        enters: [KEPT_FUTURE],
        build: () => imported(1, [8], 4, redate(0, null)),
      },
      {
        name: "a new Albarán behind a mistyped date",
        enters: [KEPT_FUTURE, BLOCKED],
        build: () => imported(1, [8], 4, redate(0, null), on(4), next, redate(0, 4), on(4)),
      },
    ],
  },
  tag: (step) => {
    const write = writeOf(step);
    const { before } = step;
    const states: Array<string> = [];
    if (
      write?.kind === "update" &&
      DAYS[write.at] === dayOfNote(before, write.id) &&
      DAYS[write.at] > DAYS[before.now]
    ) {
      states.push(KEPT_FUTURE);
    }
    if (write?.kind === "create" && write.id === undefined && !succeeded(step)) {
      const previous = previousOf(before, Math.max(0, ...before.notes.keys()) + 1);
      if (previous !== undefined && dayOfNote(before, previous) > DAYS[before.now]) states.push(BLOCKED);
    }
    return states;
  },
  calibration: [
    "a kept day refused",
    "a past day kept",
    (observed) => (observed.outcomes = observed.outcomes.map(() => "refused")),
  ],
});
oracleProperty({ owns: ["src/schemas/delivery-note.ts#baseDeliveryNoteSchema"], ...futureKept });

// ---- Calls at once ----

const SAME_NUMBER = "two creations at once";
const SAME_GAP = "one gap asked for twice at once";
const WITH_DELETION = "a creation and a deletion at once";
const OF_DELETED = "a call for an Albarán that the other one deleted";
const CROSSING = "two neighbours moved past each other at once";
const paired = fc.oneof(ACTIONS.create, ACTIONS.fill, ACTIONS.delete, ACTIONS.update) as fc.Arbitrary<TAction>;
const atTheSameTime = oracle({
  id: "delivery-note-calls-at-once",
  law: "calls at once",
  statement:
    "For every two creations, gap fillings, deletions or date changes at once, the numbers, days and gaps are those " +
    "of one order or the other.",
  authority:
    'src/trpc/delivery-note.ts: "An Albarán created meanwhile would still see this one as the last and leave its ' +
    'number as a gap".',
  limits: "The first call is held at its commit, so other interleavings are not run.",
  imports: "ordered",
  fields: ["outcomes", "notes", "offered", "accepted"],
  histories: {
    arbitrary: historiesOf({ create: 4, fill: 1, delete: 1 }, fc.tuple(paired, paired), 4),
    constructed: [
      {
        name: "two creations",
        enters: [SAME_NUMBER],
        build: () => pair(imported(null, [], 4), on(4), next),
      },
      {
        name: "a gap asked for twice",
        enters: [SAME_GAP],
        build: () => pair(imported(null, [], 4, next, next, next, drop(1)), fill(), fill(4)),
      },
      {
        name: "a deletion before a creation",
        enters: [WITH_DELETION],
        build: () => pair(imported(null, [], 4, next, next), drop(), next),
      },
      {
        name: "a creation before a deletion",
        enters: [WITH_DELETION],
        build: () => pair(imported(null, [], 4, next, next), next, drop()),
      },
      {
        name: "deleted twice",
        enters: [OF_DELETED],
        build: () => pair(imported(null, [], 4, next), drop(), drop()),
      },
      {
        name: "an edit of a deleted one",
        enters: [OF_DELETED],
        build: () => pair(imported(null, [], 4, next), drop(), redate(0, null)),
      },
      {
        name: "neighbours crossing",
        enters: [CROSSING],
        build: () => pair(imported(null, [], 4, on(1), on(4)), redate(1, 4), redate(0, 1)),
      },
    ],
  },
  tag: (step) => {
    if (step.writes.length !== 2) return [];
    const [one, other] = step.writes;
    if (one.kind === "delete" && "id" in other && other.id === one.id) return [OF_DELETED];
    if (one.kind === "update" && other.kind === "update") {
      return one.id !== other.id && new Set(step.allowed.map((each) => JSON.stringify(each))).size > 1
        ? [CROSSING]
        : [];
    }
    if (one.kind === "create" && other.kind === "create") {
      if (one.id === undefined && other.id === undefined) return [SAME_NUMBER];
      return one.id === other.id && gapsOf(step.before).includes(one.id!) ? [SAME_GAP] : [];
    }
    return [one.kind, other.kind].includes("create") && [one.kind, other.kind].includes("delete")
      ? [WITH_DELETION]
      : [];
  },
  calibration: ["a call lost", "two creations", (observed) => (observed.notes = observed.notes.slice(1))],
});
oracleProperty({
  owns: ["src/trpc/delivery-note.ts", "src/db/functions/delivery-note.ts#assertDeliveryNoteGap"],
  ...atTheSameTime,
});
