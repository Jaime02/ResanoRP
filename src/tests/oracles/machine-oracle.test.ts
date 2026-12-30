/*
This oracle owns the Máquina: what src/trpc/machine.ts lets a create, an edit, a deletion, a restore and the notes of an
Orden de producción write, which requests it accepts and how it refuses the others, checked on the rows after every
request to the real router, over a real Postgres.

```ts
machine.create({ name: " A ", minDiameter: null, maxDiameter: 9 }) // → a Máquina named "A", or a conflict when "a" is live
machine.update({ id, ... }) // → NOT_FOUND when the Máquina is deleted
machine.delete({ id }) // → NOT_FOUND when it is already deleted
machine.stopProductionOrder({ machineId, producedQuantity: 1 }) // → BAD_REQUEST when it runs nothing
machine.updateMachineProductionOrder({ productionOrderId, notes: " " }) // → that Orden has no notes
```

Why is editing a deleted Máquina wrong when its screen never offers it? A screen left open while another deletes it
still sends the edit, and the server is where it is refused.

A Máquina is live until it is deleted. Only live Máquinas compete for a name, which is compared trimmed and without
case.

A valid request is taken: for every create, update, delete or restore inside the schema that no refusal reason applies
to, it is accepted, it writes what was asked, and no other Máquina changes. A refusal names its reason: for every request
inside the schema that a refusal reason applies to, it is refused, with NOT_FOUND for a Máquina that is not there or not
in the state the request needs, or an Orden that is not there, a conflict for a taken name, and BAD_REQUEST for a stop
with no active Orden, a start while running, or an Orden not in the queue. Notes: for every valid edit of the notes, it
is accepted and exactly that Orden has them, blank text saved as none. Declared writes: for every request, the tables it
changes are among those its procedure declares in `meta.writes`. Outside the schema: a blank name, a diameter that is
not a positive integer, a minimum above the maximum, an id that is not a positive integer or a produced quantity that is
not an integer is refused as a bad request. Returns: for every accepted create, update, delete, restore or notes edit,
it returns the row it wrote. Answers: for every accepted stop or start, it answers with a value, as the screen only
waits for the new data after an answer.

The histories run every request with ids of rows that are not there, and put Órdenes in queues straight in the database,
as they are only the state a request meets.

Limits: what a stop or a start leaves in the queues and in production belongs to the queue oracle, and requests sent at
once are run there. The notes of a deleted Orden are not judged.
*/
import { isDeepStrictEqual } from "node:util";

import { oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import type { AnyRouter } from "@trpc/server";
import { getTableName, sql } from "drizzle-orm";
import fc from "fast-check";

import type { TProcedureMeta } from "@/trpc";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const messages = await import("@/messages/machine");
const { ASSIGN_PRODUCTION_ORDER_REQUIRES_STOP_MESSAGE, PRODUCTION_ORDER_NOT_FOUND_MESSAGE } =
  await import("@/messages/production-order");
const { appRouter } = await import("@/trpc/app-router");

const NO_SUCH_ID = 99;
const ORDER_COUNT = 3;
const DATE = new Date("2026-01-01T00:00:00Z");

type TDiameter = number | null;
interface TFields {
  name: string;
  minDiameter: TDiameter;
  maxDiameter: TDiameter;
}
// `machine` is a position, one past the last row naming a row that is not there
type TAction =
  | { kind: "create"; fields: TFields }
  | { kind: "update"; machine: number; fields: TFields }
  | { kind: "delete" | "restore"; machine: number }
  | { kind: "stop"; machine: number; produced: number | null; next: number | null }
  | { kind: "start"; machine: number; order: number }
  | { kind: "notes"; order: number; notes: string | null }
  | { kind: "queue"; machine: number; order: number };

// The action with its position made into the id it names
type TRequest =
  | Extract<TAction, { kind: "create" | "notes" }>
  | { kind: "update"; id: number; fields: TFields }
  | { kind: "delete" | "restore"; id: number }
  | { kind: "stop"; id: number; produced: number | null; next: number | null }
  | { kind: "start" | "queue"; id: number; order: number };

interface TMachine extends TFields {
  id: number;
  deleted: boolean;
  active: number | null;
}
interface TState {
  machines: Array<TMachine>;
  orders: Array<{ id: number; notes: string | null }>;
  queue: Array<[number, number]>;
}
interface TStep {
  request: TRequest;
  // The row the router returned as its item, or null when it returned none
  returned: object | null;
  // Whether the request came back with anything but undefined
  answered: boolean;
  refusal: { code: string; message: string } | null;
  state: TState;
  changed: Array<string>;
  declared: Array<string> | null;
}

// ---- The driver ----

const pickId = (rows: Array<{ id: number }>, position: number) => rows[position]?.id ?? NO_SUCH_ID;

function toRequest({ machines }: TState, action: TAction): TRequest {
  if (action.kind === "create" || action.kind === "notes") return action;
  const { machine, ...rest } = action;
  // A position below 0 is an id outside the schema
  return { ...rest, id: machine < 0 ? machine + 1 : pickId(machines, machine) };
}

async function send(request: TRequest, state: TState) {
  const { machine } = getCaller(true);
  switch (request.kind) {
    case "create":
      return machine.create(request.fields);
    case "update":
      return machine.update({ id: request.id, ...request.fields });
    case "delete":
      return machine.delete({ id: request.id });
    case "restore":
      return machine.restore({ id: request.id });
    case "stop":
      return machine.stopProductionOrder({
        machineId: request.id,
        producedQuantity: request.produced,
        nextProductionOrderId: request.next ?? undefined,
      });
    case "start":
      return machine.updateActiveProductionOrder({ machineId: request.id, productionOrderId: request.order });
    case "notes":
      return machine.updateMachineProductionOrder({ productionOrderId: request.order, notes: request.notes });
    case "queue": {
      // Only a live Máquina has a queue
      if (!state.machines.some(({ id, deleted }) => id === request.id && !deleted)) return;
      return db
        .insert(schema.dbTableMachineProductionOrderQueue)
        .values({ machineId: request.id, productionOrderId: request.order, timestamp: new Date() })
        .onConflictDoNothing();
    }
  }
}

// The fields of a returned row that the state holds, by the same names
function toSeen(row: Record<string, unknown>) {
  if ("notes" in row) return { id: row.id, notes: row.notes };
  const { id, name, minDiameter, maxDiameter, deletedAt, activeProductionOrderId } = row;
  return { id, name, minDiameter, maxDiameter, deleted: deletedAt !== null, active: activeProductionOrderId };
}

const getReturned = (value: unknown) =>
  typeof value === "object" && value !== null && "item" in value && value.item != null
    ? toSeen(value.item as Record<string, unknown>)
    : null;

async function readState(): Promise<TState> {
  const machines = await db.query.dbTableMachine.findMany({ orderBy: { id: "asc" } });
  const orders = await db.query.dbTableProductionOrder.findMany({ orderBy: { id: "asc" } });
  const queue = await db.select().from(schema.dbTableMachineProductionOrderQueue);
  return {
    machines: machines.map(({ id, name, minDiameter, maxDiameter, deletedAt, activeProductionOrderId }) => ({
      id,
      name,
      minDiameter,
      maxDiameter,
      deleted: deletedAt !== null,
      active: activeProductionOrderId,
    })),
    orders: orders.map(({ id, notes }) => ({ id, notes })),
    queue: queue.map(({ machineId, productionOrderId }) => [machineId, productionOrderId]),
  };
}

const TABLES = [
  schema.dbTableMachine,
  schema.dbTableMachineProductionOrderQueue,
  schema.dbTablePartProduction,
  schema.dbTableProductionOrder,
];

async function readRows() {
  return Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => [
        getTableName(table),
        await db
          .select()
          .from(table)
          .orderBy(sql`1, 2, 3`),
      ]),
    ),
  );
}

const PROCEDURES = {
  create: "create",
  update: "update",
  delete: "delete",
  restore: "restore",
  stop: "stopProductionOrder",
  start: "updateActiveProductionOrder",
  notes: "updateMachineProductionOrder",
  queue: null,
} satisfies Record<TRequest["kind"], string | null>;

function getDeclared({ kind }: TRequest) {
  const procedure = PROCEDURES[kind];
  if (procedure === null) return null;
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Record<string, { _def: { meta?: TProcedureMeta } }>;
  return (procedures[`machine.${procedure}`]?._def.meta?.writes ?? []).map(getTableName);
}

async function createWorld() {
  await resetDatabase();
  await db.insert(schema.dbTablePart).values({ description: "a" });
  await db
    .insert(schema.dbTableProductionOrder)
    .values(Array.from({ length: ORDER_COUNT }, () => ({ partId: 1, quantity: 9, createdAt: DATE })));
}

async function driver(actions: Array<TAction>, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld();
  let state = await readState();
  let rows = await readRows();
  for (const [index, action] of actions.entries()) {
    const request = toRequest(state, action);
    let refusal: TStep["refusal"] = null;
    let returned: TStep["returned"] = null;
    let answered = false;
    try {
      const answer: unknown = await send(request, state);
      answered = answer !== undefined;
      returned = getReturned(answer);
    } catch (error) {
      refusal =
        error instanceof TRPCError
          ? { code: error.code, message: error.message }
          : { code: "UNEXPECTED_ERROR", message: String(error) };
    }
    state = await readState();
    const rowsAfter = await readRows();
    const changed = Object.keys(rows).filter((table) => !isDeepStrictEqual(rows[table], rowsAfter[table]));
    rows = rowsAfter;
    observe(`after action ${index + 1} (${action.kind})`, {
      request,
      returned,
      answered,
      refusal,
      state,
      changed,
      declared: getDeclared(request),
    } satisfies TStep);
  }
}

// ---- The laws, each a relation between the rows before and after a request ----

const EMPTY_STATE: TState = {
  machines: [],
  orders: Array.from({ length: ORDER_COUNT }, (_, index) => ({ id: index + 1, notes: null })),
  queue: [],
};

const getSteps = (observations: ReadonlyArray<Observation>) =>
  observations.map(({ checkpoint, value }, index) => ({
    ...(value as TStep),
    checkpoint,
    before: index === 0 ? EMPTY_STATE : (observations[index - 1].value as TStep).state,
  }));
type TJudged = ReturnType<typeof getSteps>[number];

const isPositiveInteger = (value: number) => Number.isInteger(value) && value > 0;

function isOutsideSchema({ request }: TJudged) {
  if (request.kind === "queue") return false;
  if ("id" in request && !isPositiveInteger(request.id)) return true;
  switch (request.kind) {
    case "create":
    case "update": {
      const { name, minDiameter, maxDiameter } = request.fields;
      return (
        name.trim() === "" ||
        [minDiameter, maxDiameter].some((diameter) => diameter !== null && !isPositiveInteger(diameter)) ||
        (minDiameter !== null && maxDiameter !== null && minDiameter > maxDiameter)
      );
    }
    case "stop":
      return (
        (request.produced !== null && !Number.isInteger(request.produced)) ||
        (request.next !== null && !isPositiveInteger(request.next))
      );
    case "start":
    case "notes":
      return !isPositiveInteger(request.order);
    default:
      return false;
  }
}

const isNameTaken = ({ machines }: TState, name: string, but?: number) =>
  machines.some((each) => !each.deleted && each.id !== but && each.name.toLowerCase() === name.trim().toLowerCase());

const NO_MACHINE_TO_UPDATE = "an edit of a Máquina that is not there";
const DELETED_UPDATE = "an edit of a deleted Máquina";
const NO_MACHINE_TO_DELETE = "a deletion of a Máquina that is not there";
const DELETED_DELETE = "a deletion of a deleted Máquina";
const NO_MACHINE_TO_RESTORE = "a restore of a Máquina that is not there";
const LIVE_RESTORE = "a restore of a live Máquina";
const CREATE_TAKEN = "a create with a taken name";
const UPDATE_TAKEN = "an edit to a taken name";
const RESTORE_TAKEN = "a restore with a taken name";
const NO_MACHINE_TO_STOP = "a stop of a Máquina that is not there";
const IDLE_STOP = "a stop with no active Orden";
const NO_ORDER_TO_START = "a start of an Orden that is not there";
const NO_MACHINE_TO_START = "a start on a Máquina that is not there";
const BUSY_START = "a start while running";
const UNQUEUED_START = "a start of an Orden not in the queue";
const NO_ORDER_NOTES = "notes of an Orden that is not there";
const REASONS = [
  NO_MACHINE_TO_UPDATE,
  DELETED_UPDATE,
  NO_MACHINE_TO_DELETE,
  DELETED_DELETE,
  NO_MACHINE_TO_RESTORE,
  LIVE_RESTORE,
  CREATE_TAKEN,
  UPDATE_TAKEN,
  RESTORE_TAKEN,
  NO_MACHINE_TO_STOP,
  IDLE_STOP,
  NO_ORDER_TO_START,
  NO_MACHINE_TO_START,
  BUSY_START,
  UNQUEUED_START,
  NO_ORDER_NOTES,
] as const;
type TReasonName = (typeof REASONS)[number];

interface TReason {
  reason: TReasonName;
  code: string;
  message: string;
}
const notFound = (reason: TReasonName, message: string): TReason => ({ reason, code: "NOT_FOUND", message });
const badRequest = (reason: TReasonName, message: string): TReason => ({ reason, code: "BAD_REQUEST", message });
const conflict = (reason: TReasonName): TReason => ({
  reason,
  code: "CONFLICT",
  message: messages.MACHINE_NAME_TAKEN_MESSAGE,
});

// Every reason the request may be refused for, read from the rows it met
function getReasons({ request, before }: TJudged): Array<TReason> {
  const machine = "id" in request ? before.machines.find(({ id }) => id === request.id) : undefined;
  const hasOrder = (id: number) => before.orders.some((order) => order.id === id);
  switch (request.kind) {
    case "create":
      return isNameTaken(before, request.fields.name) ? [conflict(CREATE_TAKEN)] : [];
    case "update":
      if (!machine || machine.deleted) {
        const reason = machine ? DELETED_UPDATE : NO_MACHINE_TO_UPDATE;
        return [notFound(reason, messages.MACHINE_NOT_FOUND_MESSAGE(request.id))];
      }
      return isNameTaken(before, request.fields.name, request.id) ? [conflict(UPDATE_TAKEN)] : [];
    case "delete":
      if (machine && !machine.deleted) return [];
      return [
        notFound(machine ? DELETED_DELETE : NO_MACHINE_TO_DELETE, messages.MACHINE_NOT_FOUND_MESSAGE(request.id)),
      ];
    case "restore":
      if (!machine || !machine.deleted) {
        const reason = machine ? LIVE_RESTORE : NO_MACHINE_TO_RESTORE;
        return [notFound(reason, messages.MACHINE_NOT_DELETED_MESSAGE(request.id))];
      }
      return isNameTaken(before, machine.name) ? [conflict(RESTORE_TAKEN)] : [];
    case "stop":
      if (!machine) return [notFound(NO_MACHINE_TO_STOP, messages.MACHINE_NOT_FOUND_MESSAGE(request.id))];
      return machine.active === null
        ? [badRequest(IDLE_STOP, messages.MACHINE_WITHOUT_ACTIVE_PRODUCTION_ORDER_MESSAGE(machine.name))]
        : [];
    case "start": {
      const { id, order } = request;
      const reasons: Array<TReason> = [];
      if (!hasOrder(order)) reasons.push(notFound(NO_ORDER_TO_START, PRODUCTION_ORDER_NOT_FOUND_MESSAGE(order)));
      if (!machine) return [...reasons, notFound(NO_MACHINE_TO_START, messages.MACHINE_NOT_FOUND_MESSAGE(id))];
      if (machine.active !== null) {
        reasons.push(badRequest(BUSY_START, ASSIGN_PRODUCTION_ORDER_REQUIRES_STOP_MESSAGE));
      }
      if (hasOrder(order) && !before.queue.some(([each, queued]) => each === id && queued === order)) {
        reasons.push(
          badRequest(UNQUEUED_START, messages.PRODUCTION_ORDER_NOT_IN_MACHINE_QUEUE_MESSAGE(order, machine.name)),
        );
      }
      return reasons;
    }
    case "notes":
      return hasOrder(request.order)
        ? []
        : [notFound(NO_ORDER_NOTES, PRODUCTION_ORDER_NOT_FOUND_MESSAGE(request.order))];
    default:
      return [];
  }
}

// The Máquinas a create, update, delete or restore should leave, or null for another request
function getOwedMachines({ request, before, state }: TJudged): Array<TMachine> | null {
  const withFields = (fields: TFields) => ({ ...fields, name: fields.name.trim() });
  const change = (id: number, changes: Partial<TMachine>) =>
    before.machines.map((machine) => (machine.id === id ? { ...machine, ...changes } : machine));
  switch (request.kind) {
    case "create": {
      // The database picks the id
      const id = state.machines.find((machine) => !before.machines.some((each) => each.id === machine.id))?.id;
      return [
        ...before.machines,
        { id: id ?? NO_SUCH_ID, ...withFields(request.fields), deleted: false, active: null },
      ];
    }
    case "update":
      return change(request.id, withFields(request.fields));
    case "delete":
      return change(request.id, { deleted: true, active: null });
    case "restore":
      return change(request.id, { deleted: false });
    default:
      return null;
  }
}

const sortMachines = (machines: Array<TMachine>) => [...machines].sort((a, b) => a.id - b.id);

function validRequestTaken(step: TJudged) {
  const owed = getOwedMachines(step);
  if (owed === null || isOutsideSchema(step) || getReasons(step).length > 0) return null;
  const { refusal, request, state } = step;
  if (refusal !== null) return `the valid ${request.kind} was refused with ${refusal.code}: ${refusal.message}`;
  return isDeepStrictEqual(sortMachines(state.machines), sortMachines(owed))
    ? null
    : `the ${request.kind} left ${JSON.stringify(state.machines)}, not ${JSON.stringify(owed)}`;
}

function refusalNamed(step: TJudged) {
  if (isOutsideSchema(step)) return null;
  const reasons = getReasons(step);
  if (reasons.length === 0) return null;
  const { refusal, request } = step;
  const named = reasons.map(({ code, message }) => `${code} "${message}"`).join(", ");
  if (refusal === null) return `the ${request.kind} was accepted though it must be refused: ${named}`;
  return reasons.some(({ code, message }) => code === refusal.code && message === refusal.message)
    ? null
    : `refused with ${refusal.code} "${refusal.message}", which is none of: ${named}`;
}

function notesSaved(step: TJudged) {
  const { request, refusal, before, state } = step;
  if (request.kind !== "notes" || isOutsideSchema(step) || getReasons(step).length > 0) return null;
  if (refusal !== null) return `the valid notes edit was refused with ${refusal.code}: ${refusal.message}`;
  const trimmed = request.notes?.trim() ?? "";
  const notes = trimmed === "" ? null : trimmed;
  const owed = before.orders.map((order) => (order.id === request.order ? { ...order, notes } : order));
  return isDeepStrictEqual(state.orders, owed)
    ? null
    : `the notes edit left ${JSON.stringify(state.orders)}, not ${JSON.stringify(owed)}`;
}

// The row an accepted request wrote, or null for a request that writes no single row
function getWritten({ request, refusal, before, state }: TJudged) {
  if (refusal !== null) return null;
  switch (request.kind) {
    case "create":
      return state.machines.find(({ id }) => !before.machines.some((machine) => machine.id === id)) ?? null;
    case "update":
    case "delete":
    case "restore":
      return state.machines.find(({ id }) => id === request.id) ?? null;
    case "notes":
      return state.orders.find(({ id }) => id === request.order) ?? null;
    default:
      return null;
  }
}

function returnsWritten(step: TJudged) {
  const written = getWritten(step);
  return written === null || isDeepStrictEqual(step.returned, written)
    ? null
    : `the ${step.request.kind} returned ${JSON.stringify(step.returned)}, not ${JSON.stringify(written)}`;
}

function answersAccepted({ request, refusal, answered }: TJudged) {
  const owesAnswer = (request.kind === "stop" || request.kind === "start") && refusal === null;
  return owesAnswer && !answered ? `the accepted ${request.kind} answered nothing` : null;
}

function writesDeclared({ changed, declared }: TJudged) {
  const undeclared = declared === null ? undefined : changed.find((table) => !declared.includes(table));
  return undeclared === undefined ? null : `the request wrote ${undeclared}, which its procedure does not declare`;
}

function outsideSchemaRefused(step: TJudged) {
  if (!isOutsideSchema(step)) return null;
  return step.refusal?.code === "BAD_REQUEST"
    ? null
    : `the ${step.request.kind} outside the schema was ${step.refusal === null ? "accepted" : `refused with ${step.refusal.code}`}`;
}

// ---- The histories ----

const position = fc.integer({ min: -1, max: 4 });
const diameter = fc.constantFrom(null, null, 1, 5, 9, 0, -1, 1.5);
const fields = fc.record({
  name: fc.constantFrom("a", " A ", "b", "c", " c ", "d", "  "),
  minDiameter: diameter,
  maxDiameter: diameter,
});
const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  fc.record({ kind: fc.constant("create" as const), fields }),
  fc.record({ kind: fc.constant("update" as const), machine: position, fields }),
  fc.record({ kind: fc.constantFrom("delete" as const, "restore" as const), machine: position }),
  fc.record({
    kind: fc.constant("stop" as const),
    machine: position,
    produced: fc.constantFrom(null, 0, 1, 9, 1.5),
    next: fc.constantFrom(null, 0, 1, 2),
  }),
  fc.record({ kind: fc.constant("start" as const), machine: position, order: fc.constantFrom(0, 1, 2, 3, 4) }),
  fc.record({
    kind: fc.constant("notes" as const),
    order: fc.constantFrom(0, 1, 2, 3, 4),
    notes: fc.constantFrom(null, "", " ", "x", " y "),
  }),
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant("queue" as const), machine: position, order: fc.constantFrom(1, 2, 3) }),
  },
);

const named = (name: string, minDiameter: TDiameter = null, maxDiameter: TDiameter = null): TFields => ({
  name,
  minDiameter,
  maxDiameter,
});
const create = (...args: Parameters<typeof named>): TAction => ({ kind: "create", fields: named(...args) });
const update = (machine: number, ...args: Parameters<typeof named>): TAction => ({
  kind: "update",
  machine,
  fields: named(...args),
});
const remove = (machine: number): TAction => ({ kind: "delete", machine });
const restore = (machine: number): TAction => ({ kind: "restore", machine });
const stop = (machine: number, produced: number | null = 1, next: number | null = null): TAction => ({
  kind: "stop",
  machine,
  produced,
  next,
});
const start = (machine: number, order: number): TAction => ({ kind: "start", machine, order });
const notes = (order: number, text: string | null): TAction => ({ kind: "notes", order, notes: text });
const queue = (machine: number, order: number): TAction => ({ kind: "queue", machine, order });

// Positions: 0 and 1 are the first two Máquinas, 4 names one that is not there
const TAKEN_ACTIONS: Array<TAction> = [
  create(" A ", 1, 5),
  create("b"),
  update(0, "a", 5, 5),
  queue(0, 1),
  start(0, 1),
  update(0, " c ", null, 9),
  remove(0),
  create("c"),
  remove(2),
  restore(0),
];

const REFUSED_ACTIONS: Array<TAction> = [
  create("a"),
  create("b"),
  create(" A "),
  update(1, "a"),
  update(4, "c"),
  remove(4),
  restore(4),
  restore(0),
  stop(4),
  stop(0),
  start(0, 4),
  start(4, 1),
  queue(0, 1),
  start(0, 2),
  start(0, 1),
  start(0, 1),
  notes(4, "x"),
  remove(1),
  update(1, "d"),
  remove(1),
  create("b"),
  restore(1),
];

const NOTES_ACTIONS: Array<TAction> = [notes(2, " y "), notes(1, "x"), notes(2, " "), notes(1, null), notes(3, "")];

const WRITES_ACTIONS: Array<TAction> = [
  create("a"),
  update(0, "b"),
  queue(0, 1),
  start(0, 1),
  stop(0, 9),
  notes(1, "x"),
  queue(0, 2),
  start(0, 2),
  remove(0),
  restore(0),
];

const OUTSIDE_ACTIONS: Array<TAction> = [
  create("a"),
  create("  "),
  create("b", 0),
  create("b", null, -1),
  create("b", 1.5),
  create("b", 9, 5),
  update(-1, "b"),
  remove(-1),
  restore(-1),
  stop(-1),
  stop(0, 1.5),
  stop(0, 1, 0),
  start(0, 0),
  notes(0, "x"),
];

// ---- The properties ----

type TStates = Array<[string, (step: TJudged) => boolean]>;

const taken = (kind: TRequest["kind"]): TStates[number] => [
  `a ${kind} taken`,
  (step) => step.request.kind === kind && step.refusal === null,
];

interface TLawProperty {
  id: string;
  statement: string;
  authority: string;
  states: TStates;
  actions: Array<TAction>;
  judge: (step: TJudged) => string | null;
  // A wrong answer the law must reject: one step of the history, changed
  wrong: { name: string; at: number; change: (step: TStep) => void };
}

const DECISION = "Decision by Jaime Resano (GitHub Jaime02), ";

const PROPERTIES: Array<TLawProperty> = [
  {
    id: "machine-valid-request-taken",
    statement:
      "For every create, update, delete or restore inside the schema that no refusal reason applies to, it is " +
      "accepted, it writes what was asked, and no other Máquina changes.",
    authority:
      DECISION + "2026-12-21: a valid create, update, delete or restore of a Máquina is taken and does what was asked.",
    states: [
      taken("create"),
      taken("update"),
      taken("delete"),
      taken("restore"),
      [
        "a running Máquina edited",
        (step) =>
          step.request.kind === "update" &&
          step.before.machines.some(
            ({ id, active }) => "id" in step.request && id === step.request.id && active !== null,
          ),
      ],
    ],
    actions: TAKEN_ACTIONS,
    judge: validRequestTaken,
    wrong: { name: "a create that wrote nothing", at: 0, change: ({ state }) => state.machines.pop() },
  },
  {
    id: "machine-refusal-named",
    statement:
      "For every request inside the schema that a refusal reason applies to, it is refused with the code and message " +
      "of a reason that applies.",
    authority:
      DECISION +
      "2026-12-21: a refusal names its reason, NOT_FOUND, a conflict for a taken name, or BAD_REQUEST. " +
      DECISION +
      "2026-12-22: an edit or a deletion of a deleted Máquina is refused as NOT_FOUND.",
    states: REASONS.map((reason) => [
      reason,
      (step) => !isOutsideSchema(step) && getReasons(step).some((each) => each.reason === reason),
    ]),
    actions: REFUSED_ACTIONS,
    judge: refusalNamed,
    wrong: {
      name: "a taken name accepted",
      at: 2,
      change: (step) => {
        step.refusal = null;
      },
    },
  },
  {
    id: "machine-notes-saved",
    statement:
      "For every valid edit of the notes of an Orden, it is accepted and exactly that Orden has them, blank text " +
      "saved as none.",
    authority:
      DECISION + "2026-12-22: a valid notes edit is accepted and saves exactly those notes to that Orden only.",
    states: [
      ["notes written", (step) => step.request.kind === "notes" && (step.request.notes?.trim() ?? "") !== ""],
      ["blank notes", (step) => step.request.kind === "notes" && step.request.notes?.trim() === ""],
      ["notes removed", (step) => step.request.kind === "notes" && step.request.notes === null],
    ],
    actions: NOTES_ACTIONS,
    judge: notesSaved,
    wrong: {
      name: "notes on every Orden",
      at: 0,
      change: ({ state }) => {
        for (const order of state.orders) order.notes = "y";
      },
    },
  },
  {
    id: "machine-returns-written",
    statement:
      "For every accepted create, update, delete, restore or notes edit, it returns the row it wrote, as it is after it.",
    authority: DECISION + "2026-12-22: an accepted request returns the row it wrote.",
    states: [taken("create"), taken("update"), taken("delete"), taken("restore"), taken("notes")],
    actions: [...TAKEN_ACTIONS, notes(1, "x")],
    judge: returnsWritten,
    wrong: {
      name: "a create that returned nothing",
      at: 0,
      change: (step) => {
        step.returned = null;
      },
    },
  },
  {
    id: "machine-answers-accepted",
    statement: "For every accepted stop or start, it answers with a value.",
    authority: DECISION + "2026-12-24: every accepted stop or start answers with a value.",
    states: [taken("stop"), taken("start")],
    actions: WRITES_ACTIONS,
    judge: answersAccepted,
    wrong: {
      name: "a start that answered nothing",
      at: 3,
      change: (step) => {
        step.answered = false;
      },
    },
  },
  {
    id: "machine-writes-declared",
    statement: "For every request, the tables it changes are among those its procedure declares in `meta.writes`.",
    authority: DECISION + '2026-12-21: a request declares the tables it writes. README, "Audit checks".',
    states: TABLES.map((table) => [
      `${getTableName(table)} written`,
      (step) => step.declared !== null && step.changed.includes(getTableName(table)),
    ]),
    actions: WRITES_ACTIONS,
    judge: writesDeclared,
    wrong: {
      name: "a create that declares nothing",
      at: 0,
      change: (step) => {
        step.declared = [];
      },
    },
  },
  {
    id: "machine-outside-schema-refused",
    statement: "For every request outside the schema, it is refused as a bad request.",
    authority: DECISION + "2026-12-21: a request outside the schema is a bad request.",
    states: [
      ["a request outside the schema", isOutsideSchema],
      ["an inverted diameter range", (step) => step.request.kind === "create" && step.request.fields.minDiameter === 9],
    ],
    actions: OUTSIDE_ACTIONS,
    judge: outsideSchemaRefused,
    wrong: {
      name: "a blank name accepted",
      at: 1,
      change: (step) => {
        step.refusal = null;
      },
    },
  },
];

const EDGES = "every edge of the law";

for (const property of PROPERTIES) {
  oracleProperty({
    id: property.id,
    owns: [
      "src/trpc/machine.ts",
      "src/schemas/machine.ts#createMachineSchema",
      "src/schemas/machine.ts#updateMachineSchema",
      "src/schemas/machine-production-order.ts#stopMachineProductionOrderSchema",
      "src/schemas/machine-production-order.ts#updateMachineProductionOrderSchema",
    ],
    law: {
      statement: property.statement,
      authority: property.authority,
      limits: "Requests one after another, over three Órdenes and a few names and diameters.",
    },
    histories: {
      arbitrary: fc.array(actionArbitrary, { maxLength: 24, size: "max" }),
      states: property.states.map(([name]) => name),
      runs: 8,
      bases: 1,
      fixedSeeds: [20261222],
      constructed: [{ name: EDGES, enters: property.states.map(([name]) => name), build: () => property.actions }],
    },
    model: () => null,
    reached: (_actions: Array<TAction>, trace: ReadonlyArray<Observation>) => {
      const steps = getSteps(trace);
      return property.states.filter(([, entered]) => steps.some(entered)).map(([name]) => name);
    },
    driver,
    check: (_actions: Array<TAction>, observations: ReadonlyArray<Observation>) => {
      for (const step of getSteps(observations)) {
        const broken = property.judge(step);
        if (broken !== null) return violation(step.checkpoint, broken, property.id);
      }
      return pass;
    },
    calibrations: [
      {
        name: property.wrong.name,
        law: property.id,
        history: { constructed: EDGES },
        corrupt: (trace: ReadonlyArray<Observation>) => {
          const copy = structuredClone(trace) as Array<Observation>;
          property.wrong.change(copy[property.wrong.at].value as TStep);
          return copy;
        },
      },
    ],
  });
}
