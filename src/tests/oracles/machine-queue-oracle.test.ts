/*
This oracle owns the queue of each Máquina and the Orden de producción it runs, seen in the database after each call of
the tRPC router: enqueue, start, stop, remove, and the deletions and restores of Órdenes, Líneas, Pedidos and Máquinas.
It owns src/trpc/machine.ts, src/trpc/machine-production-order-queue.ts and the Máquina functions of src/db/functions.

```ts
machine.updateActiveProductionOrder(m2) // → refused while m2 runs another, or when the Orden is not in its queue
machine.stopProductionOrder(m1, 4) // → records 4 once; the Orden, now finished, leaves m2's queue if m2 is not running it
sellOrder.delete(p) // → the Órdenes of its Líneas leave every queue and Máquina
machineProductionOrderQueue.create(m1, o) // → refused unless o is pending or in production, else o is last
```

Is an Orden without quantity finished when one of the two Máquinas running it stops, having produced something? Not
while the other runs it, so it stays in both queues until that one stops too, even if that last stop produces nothing.

Two tables make the behavior: the queue, and the Orden each Máquina runs. Every request reads the state of the Orden and
then writes them. The Máquina's row lock orders the requests of one Máquina; a deletion and the stop of another Máquina
do not take it, which is where two requests at once can each act on what the other has not committed yet.

Running: for every sequence, a Máquina's Orden is in its queue, and it runs at most one, so a start is refused while it
runs another. Stop: for every stop, a positive quantity is recorded exactly once. Finished: an Orden finished by a stop
or by the deletion of the Máquina running it leaves every queue where it is not running. Deletion: for every deletion of an Orden, Línea, Pedido or Máquina, nothing deleted stays queued
or running, and a restore puts nothing back. Enqueue: for every enqueue, only pending or in-production Órdenes are
accepted, once per queue, and the newest goes last. Requests at once: each law holds as if the two requests had run one
after the other, in either order, a refused request leaves nothing behind, and no request fails with an error other
than a refusal.

The model is a step function over two Máquinas, three Órdenes, three Líneas and two Pedidos, with its own reading of
pending, finished and deleted. The Líneas of a deleted Pedido are frozen: deleting or restoring one changes nothing
(decided by Jaime Resano (GitHub Jaime02), 2026-12-25). Sequences of calls are generated, and scripted ones enter every
state. For requests at once, the driver pauses the first one before each of its SQL statements in turn, runs the second
until it ends or waits for a lock, and releases the first, with each request going first.

Order: for every request, the queues keep their order, except that an Orden moved to the start, started, or started as the
next one of a stop goes first (decided by Jaime Resano (GitHub Jaime02), 2026-12-21), the newest enqueued goes last,
and what leaves a queue leaves the others where they were.

Limits: the queue is read in the order the screen sorts it, newest first, by the timestamp alone, so no two entries of a
queue may share one: the driver gives each request its own instant. The screens and PowerSync are not run. A stop with a negative quantity is taken as one that produced nothing. Only one interruption
of the first request is run, with at most two requests.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import fc from "fast-check";
import { vi } from "vitest";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { interleave } = await import("./interleave");

const KINDS = {
  enqueue: 6,
  start: 5,
  stop: 6,
  remove: 2,
  first: 1,
  deleteOrder: 1,
  restoreOrder: 1,
  deleteLine: 1,
  restoreLine: 1,
  deleteSellOrder: 1,
  restoreSellOrder: 1,
  deleteMachine: 1,
  restoreMachine: 1,
} as const;
type TKind = keyof typeof KINDS;

// `id` is the position of the Orden, Línea or Pedido the kind is about
interface TAction {
  kind: TKind;
  machine: number;
  id: number;
  produced: number | null;
  next: number | null;
}

interface TOrder {
  quantity: number | null;
  line: number | null;
  coated: boolean;
}

interface THistory {
  orders: Array<TOrder>;
  actions: Array<TAction>;
}

const LINE_SELL_ORDERS = [0, 0, 1];
const MACHINES = [0, 1];

const act = (
  kind: TKind,
  machine = 0,
  id = 0,
  produced: number | null = null,
  next: number | null = null,
): TAction => ({
  kind,
  machine,
  id,
  produced,
  next,
});

// ---- The model ----

interface TState {
  machines: Array<{ deleted: boolean; active: number | null; queue: Array<number> }>;
  orders: Array<boolean>;
  lines: Array<boolean>;
  sellOrders: Array<boolean>;
  // Máquina, Orden and quantity of each production
  made: Array<[number, number, number]>;
}

const emptyState = (): TState => ({
  machines: MACHINES.map(() => ({ deleted: false, active: null, queue: [] })),
  orders: [false, false, false],
  lines: [false, false, false],
  sellOrders: [false, false],
  made: [],
});

const isDeleted = (orders: Array<TOrder>, state: TState, order: number) => {
  const { line } = orders[order];
  return state.orders[order] || (line !== null && (state.lines[line] || state.sellOrders[LINE_SELL_ORDERS[line]]));
};

const isRunning = (state: TState, order: number) => state.machines.some(({ active }) => active === order);

const getMade = (state: TState, order: number) =>
  state.made.reduce((total, [, each, quantity]) => total + (each === order ? quantity : 0), 0);

// Without a quantity there is no target, so it is finished once it produced something and no Máquina runs it
function isFinished(orders: Array<TOrder>, state: TState, order: number) {
  const { quantity } = orders[order];
  const made = getMade(state, order);
  return quantity === null ? made > 0 && !isRunning(state, order) : made >= quantity;
}

interface TStep {
  // Null for the deletions and restores this model does not refuse
  accepted: boolean | null;
  state: TState;
}

function step(orders: Array<TOrder>, before: TState, { kind, machine, id, produced, next }: TAction): TStep {
  const state = structuredClone(before);
  const target = state.machines[machine];
  const queued = target.queue.includes(id);
  const leave = (leaving: (order: number) => boolean) => {
    for (const each of state.machines) {
      each.queue = each.queue.filter((order) => !leaving(order));
      if (each.active !== null && leaving(each.active)) each.active = null;
    }
  };
  const answer = (accepted: boolean | null): TStep => ({ accepted, state: accepted === false ? before : state });
  const goFirst = (order: number) => {
    target.queue = [order, ...target.queue.filter((queued) => queued !== order)];
  };
  // Whatever finishes an Orden takes it out of the queues of the Máquinas that are not running it
  const leaveFinished = (order: number) => {
    if (!isFinished(orders, state, order)) return;
    for (const each of state.machines) {
      if (each.active !== order) each.queue = each.queue.filter((queuedOrder) => queuedOrder !== order);
    }
  };
  switch (kind) {
    case "enqueue": {
      const assignable = !isDeleted(orders, state, id) && !isFinished(orders, state, id);
      if (target.deleted || queued || !assignable) return answer(false);
      target.queue.push(id);
      return answer(true);
    }
    case "remove": {
      if (!queued || target.active === id) return answer(false);
      target.queue = target.queue.filter((order) => order !== id);
      return answer(true);
    }
    case "first":
      if (queued) goFirst(id);
      return answer(queued);
    case "start": {
      if (!queued || target.active !== null) return answer(false);
      target.active = id;
      goFirst(id);
      return answer(true);
    }
    case "stop": {
      const order = target.active;
      if (order === null) return answer(false);
      if (produced !== null && produced > 0) state.made.push([machine, order, produced]);
      target.active = null;
      leaveFinished(order);
      if (next !== null && target.queue.includes(next)) {
        target.active = next;
        goFirst(next);
      }
      return answer(true);
    }
    case "deleteMachine": {
      if (target.deleted) return answer(false);
      const running = target.active;
      state.machines[machine] = { deleted: true, active: null, queue: [] };
      if (running !== null) leaveFinished(running);
      return answer(null);
    }
    case "restoreMachine": {
      target.deleted = false;
      return answer(null);
    }
    case "deleteOrder":
    case "restoreOrder": {
      state.orders[id] = kind === "deleteOrder";
      break;
    }
    case "deleteLine":
    case "restoreLine": {
      // Decision by Jaime Resano (GitHub Jaime02), 2026-12-25: the Líneas of a deleted Pedido are frozen
      if (state.sellOrders[LINE_SELL_ORDERS[id]]) return answer(false);
      state.lines[id] = kind === "deleteLine";
      break;
    }
    case "deleteSellOrder":
    case "restoreSellOrder": {
      state.sellOrders[id % 2] = kind === "deleteSellOrder";
      break;
    }
  }
  if (kind.startsWith("delete")) leave((order) => isDeleted(orders, state, order));
  return answer(null);
}

function run(orders: Array<TOrder>, actions: Array<TAction>, from = emptyState()): Array<TStep> {
  let state = from;
  return actions.map((action) => {
    const result = step(orders, state, action);
    state = result.state;
    return result;
  });
}

const sorted = <TValue>(values: Array<TValue>) => [...values].sort((a, b) => String(a).localeCompare(String(b)));

interface TSeenState {
  queues: Array<Array<number>>;
  active: Array<number | null>;
  made: Array<[number, number, number]>;
  totals: Array<number>;
  // Whether two entries of the queue have the same timestamp, which leaves their order to chance
  tied: Array<boolean>;
}

interface TSeen extends TSeenState {
  outcome: string;
}

const getOwedState = (orders: Array<TOrder>, state: TState): TSeenState => ({
  queues: state.machines.map(({ queue }) => sorted(queue)),
  active: state.machines.map(({ active }) => active),
  made: sorted(state.made),
  totals: orders.map((_, order) => getMade(state, order)),
  tied: MACHINES.map(() => false),
});

const owedOutcome = (accepted: boolean | null) => (accepted === false ? "refused" : "accepted");

// ---- The histories ----

const orderArbitrary: fc.Arbitrary<TOrder> = fc.record({
  quantity: fc.constantFrom(null, 2, 4),
  line: fc.constantFrom(null, 0, 1, 2),
  coated: fc.boolean(),
});
const actionArbitrary: fc.Arbitrary<TAction> = fc.record({
  kind: fc.constantFrom(...(Object.keys(KINDS) as Array<TKind>).flatMap((kind) => Array(KINDS[kind]).fill(kind))),
  machine: fc.constantFrom(0, 1),
  id: fc.constantFrom(0, 1, 2),
  produced: fc.constantFrom(null, 0, -2, 1, 2, 3, 4, 5),
  next: fc.constantFrom(null, null, 0, 1, 2),
});
const historyArbitrary: fc.Arbitrary<THistory> = fc.record({
  orders: fc.tuple(orderArbitrary, orderArbitrary, orderArbitrary),
  actions: fc.array(actionArbitrary, { minLength: 8, maxLength: 40, size: "max" }),
});

// Orden 0 has no quantity, 1 is coated and on Pedido 0 with it, 2 is on Pedido 1
const ORDERS: Array<TOrder> = [
  { quantity: null, line: 1, coated: false },
  { quantity: 4, line: 0, coated: true },
  { quantity: 4, line: 2, coated: false },
];

const WORK: Array<TAction> = [
  ...[0, 1, 2].map((id) => act("enqueue", 0, id)),
  act("enqueue", 0, 0),
  act("enqueue", 1, 0),
  act("enqueue", 1, 1),
  act("first", 0, 2),
  act("first", 1, 2),
  act("start", 0, 0),
  act("start", 1, 0),
  act("start", 0, 1),
  act("remove", 0, 0),
  // Still running on the other Máquina, then finished by a stop that produced nothing
  act("stop", 0, 0, 3),
  act("stop", 1),
  act("stop", 1),
  act("enqueue", 1, 0),
  // Finished while idle on the other Máquina's queue, with the finished Orden as next
  act("start", 0, 1),
  act("stop", 0, 0, 5, 1),
  act("enqueue", 0, 1),
  // Negative and zero, with the same unfinished Orden as next, then another one
  act("start", 0, 2),
  act("stop", 0, 0, -2, 2),
  act("stop", 0, 0, 0, 2),
  act("remove", 0, 2),
  act("enqueue", 0, 2),
  act("enqueue", 1, 2),
  act("start", 0, 2),
  act("start", 1, 2),
  // Finished while the other Máquina keeps running it
  act("stop", 0, 0, 4),
  act("start", 0, 2),
  act("stop", 1),
];

const DELETIONS: Array<TAction> = [
  ...MACHINES.flatMap((machine) => [0, 1, 2].map((id) => act("enqueue", machine, id))),
  act("start", 0, 0),
  act("start", 1, 0),
  act("deleteOrder", 0, 0),
  act("enqueue", 0, 0),
  act("restoreOrder", 0, 0),
  act("enqueue", 0, 0),
  act("start", 0, 1),
  act("deleteLine", 0, 0),
  act("enqueue", 0, 1),
  act("restoreLine", 0, 0),
  act("enqueue", 0, 1),
  act("start", 1, 2),
  act("deleteSellOrder", 0, 1),
  act("enqueue", 1, 2),
  act("restoreSellOrder", 0, 1),
  act("enqueue", 1, 2),
  act("enqueue", 1, 1),
  act("deleteSellOrder", 0, 0),
  act("restoreSellOrder", 0, 0),
  act("enqueue", 0, 1),
  act("enqueue", 0, 0),
  act("start", 0, 1),
  act("deleteMachine", 0),
  act("enqueue", 0, 1),
  act("restoreMachine", 0),
  act("enqueue", 0, 1),
  // Finished by the deletion of the Máquina running it, while queued on the other
  act("enqueue", 0, 0),
  act("enqueue", 1, 0),
  act("start", 0, 0),
  act("start", 1, 0),
  act("stop", 1, 0, 1),
  act("enqueue", 1, 0),
  act("deleteMachine", 0),
  act("restoreMachine", 0),
];

const MOVES: Array<TAction> = [
  ...[0, 1, 2].map((id) => act("enqueue", 0, id)),
  act("start", 0, 0),
  act("first", 0, 2),
  // The next Orden of a stop comes from behind, and a start after it too
  act("stop", 0, 0, 0, 1),
  act("stop", 0),
  act("start", 0, 0),
  act("remove", 0, 2),
  act("enqueue", 1, 0),
  act("enqueue", 1, 2),
  act("first", 1, 2),
];

// One Línea is deleted before its Pedido and stays so, the other is live and cannot be deleted while the Pedido is
const FROZEN: Array<TAction> = [
  act("deleteLine", 0, 0),
  act("deleteSellOrder", 0, 0),
  act("restoreLine", 0, 0),
  act("deleteLine", 0, 1),
  act("restoreSellOrder", 0, 0),
  act("enqueue", 0, 1),
  act("enqueue", 0, 0),
  act("start", 0, 0),
  act("stop", 0, 0, 1),
];

const WORKING = "a sequence of queueing, starts and stops";
const FREEZING = "a sequence that changes the Líneas of a deleted Pedido";
const MOVING = "a sequence of moves and starts";
const DELETING = "a sequence of deletions and restores";

const BUSY_START = "a start on a Máquina that runs another Orden";
const REMOVE_RUNNING = "a removal of the running Orden";
const TWICE = "the same Orden on two Máquinas at once";
const IDLE_STOP = "a stop of a Máquina that runs nothing";
const NOTHING_PRODUCED = "a stop with nothing produced";
const NEGATIVE = "a stop with a negative quantity";
const LEAVES_IDLE = "a finished Orden leaving an idle Máquina's queue";
const STAYS_RUNNING = "a finished Orden still running elsewhere";
const NEXT_FINISHED = "the just-finished Orden as next";
const DELETED_RUNNING = "a running Orden deleted";
const DELETED_MACHINE = "a Máquina with a queue deleted";
const REQUEUED = "an Orden queued again after a restore";
const REFUSED_FINISHED = "an enqueue of a finished Orden";
const REFUSED_DELETED = "an enqueue of a deleted Orden";
const THIRD = "a third Orden in a queue";
const FROZEN_LINE = "a restore of a Línea of a deleted Pedido";
const MOVED = "an Orden moved to the start from behind";
const STARTED_FROM_BEHIND = "an Orden started from behind another";
const NEXT_FROM_BEHIND = "a next Orden started from behind another";

function getStates({ orders, actions }: THistory): Set<string> {
  const states = new Set<string>();
  const steps = run(orders, actions);
  const restored = new Set<number>();
  steps.forEach(({ accepted, state }, index) => {
    const before = index === 0 ? emptyState() : steps[index - 1].state;
    const { kind, machine, id, produced, next } = actions[index];
    const target = before.machines[machine];
    if (kind === "start" && target.active !== null && target.queue.includes(id)) states.add(BUSY_START);
    if (accepted === true && kind === "first" && target.queue.indexOf(id) > 0) states.add(MOVED);
    if (accepted === true && kind === "start" && target.queue.indexOf(id) > 0) states.add(STARTED_FROM_BEHIND);
    if (accepted === true && kind === "stop" && next !== null && state.machines[machine].active === next) {
      if (before.machines[machine].queue.indexOf(next) > 0) states.add(NEXT_FROM_BEHIND);
    }
    if (kind === "remove" && target.active === id) states.add(REMOVE_RUNNING);
    if (state.machines[0].active !== null && state.machines[0].active === state.machines[1].active) states.add(TWICE);
    if (kind === "stop" && accepted === false) states.add(IDLE_STOP);
    if (kind === "stop" && accepted === true) {
      const order = target.active!;
      if (produced === null || produced === 0) states.add(NOTHING_PRODUCED);
      if (produced !== null && produced < 0) states.add(NEGATIVE);
      if (isFinished(orders, state, order)) {
        const other = before.machines[1 - machine];
        if (other.queue.includes(order)) states.add(other.active === order ? STAYS_RUNNING : LEAVES_IDLE);
        if (next === order) states.add(NEXT_FINISHED);
      }
    }
    if (kind.startsWith("delete")) {
      if (before.machines.some(({ active }, each) => active !== null && state.machines[each].active === null)) {
        states.add(DELETED_RUNNING);
      }
      if (kind === "deleteMachine" && target.queue.length > 0) states.add(DELETED_MACHINE);
      for (const each of before.machines) for (const order of each.queue) restored.add(order);
    }
    if (kind === "restoreLine" && accepted === false) states.add(FROZEN_LINE);
    if (kind === "enqueue") {
      if (accepted === true && restored.has(id)) states.add(REQUEUED);
      if (accepted === true && state.machines[machine].queue.length > 2) states.add(THIRD);
      if (accepted === false && isFinished(orders, before, id)) states.add(REFUSED_FINISHED);
      if (accepted === false && isDeleted(orders, before, id)) states.add(REFUSED_DELETED);
    }
  });
  return states;
}

const ALL_STATES = [
  BUSY_START,
  REMOVE_RUNNING,
  TWICE,
  IDLE_STOP,
  NOTHING_PRODUCED,
  NEGATIVE,
  LEAVES_IDLE,
  STAYS_RUNNING,
  NEXT_FINISHED,
  DELETED_RUNNING,
  DELETED_MACHINE,
  REQUEUED,
  REFUSED_FINISHED,
  REFUSED_DELETED,
  FROZEN_LINE,
  THIRD,
  MOVED,
  STARTED_FROM_BEHIND,
  NEXT_FROM_BEHIND,
];

const sequences = (states: Array<string>) => ({
  arbitrary: historyArbitrary,
  states,
  measured: ALL_STATES.filter((state) => !states.includes(state)),
  runs: 6,
  fixedSeeds: [20261214],
  bases: 1,
  constructed: [
    {
      name: WORKING,
      enters: states.filter((state) => getStates({ orders: ORDERS, actions: WORK }).has(state)),
      build: (): THistory => ({ orders: ORDERS, actions: WORK }),
    },
    {
      name: DELETING,
      enters: states.filter((state) => getStates({ orders: ORDERS, actions: DELETIONS }).has(state)),
      build: (): THistory => ({ orders: ORDERS, actions: DELETIONS }),
    },
    {
      name: MOVING,
      enters: states.filter((state) => getStates({ orders: ORDERS, actions: MOVES }).has(state)),
      build: (): THistory => ({ orders: ORDERS, actions: MOVES }),
    },
    {
      name: FREEZING,
      enters: states.filter((state) => getStates({ orders: ORDERS, actions: FROZEN }).has(state)),
      build: (): THistory => ({ orders: ORDERS, actions: FROZEN }),
    },
  ],
});

// ---- The driver ----

const idOf = (index: number) => index + 1;

async function writeWorld(orders: Array<TOrder>) {
  await resetDatabase();
  await db
    .insert(schema.dbTableClient)
    .values({ name: "c", legalName: "c", address: "a", city: "c", postalCode: "1", taxId: "t" });
  await db.insert(schema.dbTableCoating).values({ name: "coating" });
  await db.insert(schema.dbTablePart).values([{ description: "plain" }, { description: "coated", coatingId: 1 }]);
  await db
    .insert(schema.dbTableSellOrder)
    .values([0, 1].map(() => ({ clientId: 1, receptionDate: new Date("2026-01-01") })));
  await db.insert(schema.dbTableSellOrderLine).values(
    LINE_SELL_ORDERS.map((sellOrder) => ({
      sellOrderId: idOf(sellOrder),
      description: "line",
      quantity: 9,
      pendingQuantity: 9,
    })),
  );
  await db.insert(schema.dbTableProductionOrder).values(
    orders.map(({ quantity, line, coated }) => ({
      partId: coated ? 2 : 1,
      quantity,
      sellOrderLineId: line === null ? null : idOf(line),
      createdAt: new Date("2026-01-01"),
    })),
  );
  await db.insert(schema.dbTableMachine).values(MACHINES.map((machine) => ({ name: `machine ${machine}` })));
}

async function call({ kind, machine, id, produced, next }: TAction): Promise<unknown> {
  const api = getCaller(true);
  const queueEntry = { machineId: idOf(machine), productionOrderId: idOf(id) };
  switch (kind) {
    case "enqueue":
      return api.machineProductionOrderQueue.create(queueEntry);
    case "remove":
      return api.machineProductionOrderQueue.delete(queueEntry);
    case "first":
      return api.machineProductionOrderQueue.moveProductionOrderToMachineQueueStart(queueEntry);
    case "start":
      return api.machine.updateActiveProductionOrder(queueEntry);
    case "stop":
      return api.machine.stopProductionOrder({
        machineId: idOf(machine),
        producedQuantity: produced,
        nextProductionOrderId: next === null ? undefined : idOf(next),
      });
    case "deleteOrder":
      return api.productionOrder.delete({ id: idOf(id) });
    case "restoreOrder":
      return api.productionOrder.restore({ id: idOf(id) });
    case "deleteLine":
      return api.sellOrderLine.delete({ id: idOf(id) });
    case "restoreLine":
      return api.sellOrderLine.restore({ id: idOf(id) });
    case "deleteSellOrder":
      return api.sellOrder.delete({ id: idOf(id % 2) });
    case "restoreSellOrder":
      return api.sellOrder.restore(idOf(id % 2));
    case "deleteMachine":
      return api.machine.delete({ id: idOf(machine) });
    case "restoreMachine":
      return api.machine.restore({ id: idOf(machine) });
  }
}

const REFUSALS = ["BAD_REQUEST", "CONFLICT", "NOT_FOUND"];

const attempt = async (action: TAction) =>
  call(action).then(
    () => "accepted",
    (error: unknown) => {
      const { code, message } = error as { code: string; message: string };
      return REFUSALS.includes(code) ? "refused" : `failed: ${message}`;
    },
  );

// The queues as the screen sorts them, the first being the newest
async function readState(): Promise<TSeenState> {
  const [queue, machines, productions, orders] = await Promise.all(
    [
      'SELECT "machineId", "productionOrderId", extract(epoch FROM "timestamp")::float8 AS "at" FROM "machine_production_order_queue" ORDER BY "timestamp" DESC',
      'SELECT "activeProductionOrderId" AS "active" FROM "machine" ORDER BY "id"',
      'SELECT "machineId", "productionOrderId", "quantity" FROM "part_production"',
      'SELECT "totalProducedQuantity" AS "total" FROM "production_order" ORDER BY "id"',
    ].map(async (query) => (await db.$client.query(query)).rows as Array<Record<string, number | null>>),
  );
  return {
    queues: MACHINES.map((machine) =>
      queue.filter(({ machineId }) => machineId === idOf(machine)).map((row) => row.productionOrderId! - 1),
    ),
    active: machines.map(({ active }) => (active === null ? null : active - 1)),
    made: sorted(
      productions.map((row): [number, number, number] => [
        row.machineId! - 1,
        row.productionOrderId! - 1,
        row.quantity!,
      ]),
    ),
    totals: orders.map(({ total }) => total!),
    tied: MACHINES.map((machine) => {
      const times = queue.filter(({ machineId }) => machineId === idOf(machine)).map(({ at }) => at);
      return new Set(times).size < times.length;
    }),
  };
}

type TObserve = (checkpoint: string, value: unknown) => void;

// A request takes the clock of its step, so that no two entries of a queue share a timestamp
const STEP_MS = 10;

const driving = (execute: (action: TAction) => Promise<string>) => async (history: THistory, observe: TObserve) => {
  await writeWorld(history.orders);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-06-01T10:00:00Z") });
  try {
    for (const action of history.actions) {
      vi.advanceTimersByTime(STEP_MS);
      const outcome = await execute(action);
      observe("step", { outcome, ...(await readState()) });
    }
  } finally {
    vi.useRealTimers();
  }
};

// ---- The checks ----

interface TComparison {
  action: TAction;
  seen: TSeen;
  previous: TSeenState;
  owed: TStep;
  owedState: TSeenState;
}

function judge(
  law: string,
  { orders, actions }: THistory,
  observations: ReadonlyArray<Observation>,
  comparisons: (comparison: TComparison) => Array<[string, unknown, unknown]>,
): Verdict {
  const owed = run(orders, actions);
  if (observations.length !== actions.length) return violation("steps", "a step was not observed", law);
  let previous: TSeenState = getOwedState(orders, emptyState());
  for (const [index, action] of actions.entries()) {
    const seen = observations[index].value as TSeen;
    const owedState = getOwedState(orders, owed[index].state);
    for (const [name, actual, expected] of comparisons({ action, seen, previous, owed: owed[index], owedState })) {
      const checkpoint = `step ${index} (${action.kind}): ${name}`;
      const verdict = differs(checkpoint, law, actual, expected, checkpoint);
      if (verdict) return verdict;
    }
    previous = seen;
  }
  return pass;
}

const sortedQueues = ({ queues }: TSeenState) => queues.map((queue) => sorted(queue));

const RUNNING_LAW = "running";
const STOP_LAW = "stop";
const DELETION_LAW = "deletion";
const ENQUEUE_LAW = "enqueue";

const corrupting = (change: (seen: TSeen) => TSeen) => (trace: ReadonlyArray<Observation>) =>
  trace.map((observation) => ({ ...observation, value: change(observation.value as TSeen) }));

const APPROVAL = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T7): ";

// ---- Sequences ----

oracleProperty({
  id: "machine-queue-running",
  law: {
    statement:
      "For every sequence, a Máquina's running Orden is in its queue and a Máquina runs at most one: a start is " +
      "refused while it runs one or when the Orden is not queued, and so is removing the running Orden.",
    authority:
      APPROVAL +
      "a Máquina's active Orden is in its queue; a Máquina runs at most one. src/trpc/machine.ts: " +
      '"only a queued Orden can be started", "A screen that missed the start of another Orden cannot replace it".',
    limits: "The order of the queues is judged by the order law.",
  },
  owns: [
    "src/trpc/machine.ts",
    "src/trpc/machine-production-order-queue.ts",
    "src/db/functions/machine.ts#getMachineById",
  ],
  histories: sequences([BUSY_START, REMOVE_RUNNING, TWICE]),
  model: () => undefined,
  reached: getStates,
  driver: driving(attempt),
  check: (history, observations) =>
    judge(RUNNING_LAW, history, observations, ({ action, seen, owed, owedState }) => {
      const comparisons: Array<[string, unknown, unknown]> = [
        ["running Órdenes", seen.active, owedState.active],
        [
          "running Órdenes in their queue",
          seen.active.map((order, machine) => order === null || seen.queues[machine].includes(order)),
          MACHINES.map(() => true),
        ],
      ];
      if (action.kind === "start" || action.kind === "remove" || action.kind === "first") {
        comparisons.push(
          ["outcome", seen.outcome, owedOutcome(owed.accepted)],
          ["queues", sortedQueues(seen), owedState.queues],
        );
      }
      return comparisons;
    }),
  calibrations: [
    {
      name: "a running Orden outside its queue",
      law: RUNNING_LAW,
      history: { constructed: WORKING },
      corrupt: corrupting((seen) => ({
        ...seen,
        queues: seen.queues.map((queue, machine) => queue.filter((order) => order !== seen.active[machine])),
      })),
    },
  ],
});

oracleProperty({
  id: "machine-queue-stop",
  law: {
    statement:
      "For every stop, a positive produced quantity is recorded exactly once and a stop of an idle Máquina is " +
      "refused. For every Orden finished, by a stop or by the deletion of the Máquina running it, it leaves every " +
      "queue where it is not running.",
    authority:
      APPROVAL +
      "the produced quantity is recorded exactly once; a finished Orden leaves every queue where it is not running. " +
      'src/trpc/machine.ts: "An Orden that left the queue meanwhile is not started, but the stop and its produced ' +
      'quantity are kept". For the deletion of a Máquina: decision by Jaime Resano (GitHub Jaime02), 2026-12-14.',
    limits: "A negative quantity is taken as nothing produced.",
  },
  owns: ["src/trpc/machine.ts", "src/db/functions/machine.ts#getMachineById"],
  histories: sequences([IDLE_STOP, NOTHING_PRODUCED, NEGATIVE, LEAVES_IDLE, STAYS_RUNNING, NEXT_FINISHED]),
  model: () => undefined,
  reached: getStates,
  driver: driving(attempt),
  check: (history, observations) =>
    judge(STOP_LAW, history, observations, ({ action, seen, owed, owedState }) => {
      const comparisons: Array<[string, unknown, unknown]> = [
        ["productions", seen.made, owedState.made],
        ["produced totals", seen.totals, owedState.totals],
      ];
      if (action.kind === "stop" || action.kind === "deleteMachine") {
        comparisons.push(
          ["outcome", seen.outcome, owedOutcome(owed.accepted)],
          ["queues", sortedQueues(seen), owedState.queues],
          ["running Órdenes", seen.active, owedState.active],
        );
      }
      return comparisons;
    }),
  calibrations: [
    {
      name: "a production recorded twice",
      law: STOP_LAW,
      history: { constructed: WORKING },
      corrupt: corrupting((seen) => ({ ...seen, made: seen.made.flatMap((each) => [each, each]) })),
    },
  ],
});

// Deletes as the router does, but leaves the queues and the Máquinas as they were
async function forgettingTheQueue(action: TAction) {
  if (action.kind !== "deleteOrder") return attempt(action);
  await db.$client.query('UPDATE "production_order" SET "deletedAt" = now() WHERE "id" = $1', [idOf(action.id)]);
  return "accepted";
}

oracleProperty({
  id: "machine-queue-deletion",
  law: {
    statement:
      "For every deletion of an Orden, Línea, Pedido or Máquina, nothing deleted stays queued or running, the rest " +
      "stays, and a restore puts nothing back in a queue.",
    authority: APPROVAL + "nothing deleted stays queued or active.",
    limits:
      "An Orden moved to a deleted Línea by an edit is not claimed. Adding work to a deleted Máquina is owned by " +
      "status-oracle.test.ts.",
  },
  owns: ["src/trpc/machine.ts", "src/db/functions/machine-production-order-queue.ts"],
  histories: sequences([DELETED_RUNNING, DELETED_MACHINE, REQUEUED]),
  model: () => undefined,
  reached: getStates,
  driver: driving(attempt),
  check: (history, observations) => {
    const states = run(history.orders, history.actions);
    let index = 0;
    return judge(DELETION_LAW, history, observations, ({ action, seen, owedState }) => {
      const { state } = states[index++];
      const comparisons: Array<[string, unknown, unknown]> = [
        [
          "deleted Órdenes queued or running",
          [...seen.queues.flat(), ...seen.active].filter(
            (order) => order !== null && isDeleted(history.orders, state, order),
          ),
          [],
        ],
        [
          "deleted Máquinas with work",
          MACHINES.filter(
            (machine) =>
              state.machines[machine].deleted && (seen.queues[machine].length > 0 || seen.active[machine] !== null),
          ),
          [],
        ],
      ];
      if (action.kind.startsWith("delete") || action.kind.startsWith("restore")) {
        comparisons.push(
          ["queues", sortedQueues(seen), owedState.queues],
          ["running Órdenes", seen.active, owedState.active],
        );
      }
      return comparisons;
    });
  },
  calibrations: [
    {
      name: "a deletion that forgets the queue",
      law: DELETION_LAW,
      history: { constructed: DELETING },
      driver: driving(forgettingTheQueue),
    },
  ],
});

oracleProperty({
  id: "machine-queue-enqueue",
  law: {
    statement:
      "For every enqueue, only an Orden that is pending or in production is accepted, once per queue, on a live " +
      "Máquina, and it goes last without moving the others.",
    authority:
      APPROVAL +
      "only pending or in-production Órdenes are accepted, and the newest goes last. " +
      'src/trpc/machine-production-order-queue.ts: "La Máquina ya tiene esa Orden de producción en la cola".',
    limits: "The queue is read by the screen's sort, newest first, and the screen itself is not run.",
  },
  owns: ["src/trpc/machine-production-order-queue.ts", "src/db/functions/machine.ts#getMachineById"],
  histories: sequences([REFUSED_FINISHED, REFUSED_DELETED, FROZEN_LINE, THIRD]),
  model: () => undefined,
  reached: getStates,
  driver: driving(attempt),
  check: (history, observations) =>
    judge(ENQUEUE_LAW, history, observations, ({ action, seen, previous, owed }) =>
      action.kind === "enqueue"
        ? [
            ["outcome", seen.outcome, owedOutcome(owed.accepted)],
            ["entries with the same timestamp", seen.tied, owed.state.machines.map(() => false)],
            [
              "queues, the new Orden last",
              seen.queues,
              previous.queues.map((queue, machine) =>
                machine === action.machine && owed.accepted === true ? [...queue, action.id] : queue,
              ),
            ],
          ]
        : [],
    ),
  calibrations: [
    {
      name: "the newest first",
      law: ENQUEUE_LAW,
      history: { constructed: WORKING },
      corrupt: corrupting((seen) => ({ ...seen, queues: seen.queues.map((queue) => [...queue].reverse()) })),
    },
  ],
});

const ORDER_LAW = "order";

oracleProperty({
  id: "machine-queue-order",
  law: {
    statement:
      "For every request, the queues keep their order, except that an Orden moved to the start of its queue, started, " +
      "or started as the next one of a stop goes first.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-21: model the order of a queue after a move. " +
      'src/trpc/machine-production-order-queue.ts: "moveProductionOrderToMachineQueueStart" and the newest goes last ' +
      "(2026-12-13, T7).",
    limits:
      "The queue is read by the screen's sort, newest first, and the screen itself is not run. Each request has its own " +
      "instant. Requests at once are not judged here.",
  },
  owns: [
    "src/trpc/machine.ts",
    "src/trpc/machine-production-order-queue.ts",
    "src/db/functions/machine.ts#getMachineById",
  ],
  histories: sequences([MOVED, STARTED_FROM_BEHIND, NEXT_FROM_BEHIND]),
  model: () => undefined,
  reached: getStates,
  driver: driving(attempt),
  check: (history, observations) =>
    judge(ORDER_LAW, history, observations, ({ seen, owed }) => [
      ["queues in order", seen.queues, owed.state.machines.map(({ queue }) => queue)],
    ]),
  calibrations: [
    {
      name: "a moved Orden left where it was",
      law: ORDER_LAW,
      history: { constructed: MOVING },
      corrupt: corrupting((seen) => ({ ...seen, queues: seen.queues.map((queue) => sorted(queue)) })),
    },
  ],
});

// ---- Requests at once ----

interface TOverlap {
  name: string;
  before: Array<TAction>;
  a: TAction;
  b: TAction;
}

interface TInterleaving {
  first: TKind;
  pause: number;
  a: string;
  b: string;
  state: TSeenState;
}

async function overlapDriver({ before, a, b }: TOverlap, observe: TObserve) {
  for (const isSwapped of [false, true]) {
    const [first, second] = isSwapped ? [b, a] : [a, b];
    for (let pause = 1; ; pause++) {
      await writeWorld(ORDERS);
      for (const action of before) await attempt(action);
      const { outcomes, statements } = await interleave(
        async () => attempt(first),
        async () => attempt(second),
        pause,
      );
      const [outcomeA, outcomeB] = isSwapped ? [...outcomes].reverse() : outcomes;
      observe("interleaving", { first: first.kind, pause, a: outcomeA, b: outcomeB, state: await readState() });
      if (statements <= pause) break;
    }
  }
}

// What one request after the other leaves, in either order, or one alone when the other failed
function isSerial({ before, a, b }: TOverlap, seen: TInterleaving) {
  const from = run(ORDERS, before).at(-1)?.state ?? emptyState();
  const calls: Array<[TAction, string]> = [
    [a, seen.a],
    [b, seen.b],
  ];
  // Two Órdenes added to one queue at once must still keep the ones it had ahead of them
  const isOrdered = a.kind === "enqueue" && b.kind === "enqueue";
  return [calls, [...calls].reverse()].some((order) => {
    const steps = run(
      ORDERS,
      order.map(([action]) => action),
      from,
    );
    const state = steps.at(-1)?.state ?? from;
    const owed = getOwedState(ORDERS, state);
    if (isOrdered) owed.queues = state.machines.map(({ queue }) => queue);
    const actual = isOrdered ? seen.state : { ...seen.state, queues: sortedQueues(seen.state) };
    return (
      steps.every(({ accepted }, index) => order[index][1] === owedOutcome(accepted)) &&
      differs("state", "state", actual, owed) === undefined
    );
  });
}

function checkOverlap(law: string) {
  return (history: TOverlap, observations: ReadonlyArray<Observation>): Verdict => {
    const all = observations.map(({ value }) => value as TInterleaving);
    const broken = all.filter((seen) => !isSerial(history, seen));
    if (broken.length === 0) return pass;
    const { first, pause, a, b, state } = broken[0];
    return violation(
      "interleaving",
      `${broken.length} of ${all.length} interleavings leave what neither order does, first with ${first} paused ` +
        `before its statement ${pause}: ${history.a.kind} ${a}, ${history.b.kind} ${b}, ${JSON.stringify(state)}`,
      law,
    );
  };
}

interface TWrongState {
  name: string;
  change: (state: TSeenState) => TSeenState;
}

const overlapCalibration = (law: string, name: string, wrong: TWrongState) => ({
  name: wrong.name,
  law,
  history: { enumerated: name },
  corrupt: (trace: ReadonlyArray<Observation>) =>
    trace.map((observation) => {
      const seen = observation.value as TInterleaving;
      return { ...observation, value: { ...seen, state: wrong.change(seen.state) } };
    }),
});

const OVERLAP_APPROVAL =
  APPROVAL +
  "the law of the sequences, over the edge it names, start and remove at once: the requests of two screens. ";

const RUNNING_ON_ONE = [act("enqueue", 0, 0), act("start", 0, 0)];
const START_AND_REMOVE = "start and remove an Orden";
const STOP_TWICE = "stop a Máquina twice";
const QUEUE_ON_DELETED_MACHINE = "add to the queue of a Máquina being deleted";
const QUEUE_TWO = "add two Órdenes to one queue";

const overlaps = (law: string, id: string, statement: string, histories: Array<TOverlap>, wrong: TWrongState) =>
  ({
    id,
    law: {
      statement,
      authority: OVERLAP_APPROVAL,
      limits: "Two requests, the first interrupted once.",
    },
    histories,
    label: ({ name }: TOverlap) => name,
    model: () => undefined,
    driver: overlapDriver,
    check: checkOverlap(law),
    calibrations: [overlapCalibration(law, histories[0].name, wrong)],
  }) as const;

oracleProperty({
  owns: [
    "src/trpc/machine.ts",
    "src/trpc/machine-production-order-queue.ts",
    "src/db/functions/machine.ts#getMachineById",
  ],
  ...overlaps(
    RUNNING_LAW,
    "machine-queue-running-at-once",
    "For every two requests at once, each Máquina runs at most one Orden, and it is in its queue.",
    [
      { name: START_AND_REMOVE, before: [act("enqueue", 0, 0)], a: act("start", 0, 0), b: act("remove", 0, 0) },
      {
        name: "start two Órdenes on one Máquina",
        before: [act("enqueue", 0, 0), act("enqueue", 0, 1)],
        a: act("start", 0, 0),
        b: act("start", 0, 1),
      },
      {
        name: "start an Orden that the stop of another Máquina finishes",
        before: [act("enqueue", 0, 1), act("enqueue", 1, 1), act("start", 0, 1)],
        a: act("start", 1, 1),
        b: act("stop", 0, 0, 4),
      },
    ],
    { name: "a running Orden left out of its queue", change: (state) => ({ ...state, queues: [[], []] }) },
  ),
});

oracleProperty({
  owns: ["src/trpc/machine.ts", "src/db/functions/machine.ts#getMachineById"],
  ...overlaps(
    STOP_LAW,
    "machine-queue-stop-at-once",
    "For every stop at once with another request, the quantity is recorded once and a finished Orden leaves every " +
      "queue where it is not running.",
    [
      { name: STOP_TWICE, before: RUNNING_ON_ONE, a: act("stop", 0, 0, 2), b: act("stop", 0, 0, 2) },
      {
        name: "stop both Máquinas of an Orden without quantity, neither producing",
        before: [
          act("enqueue", 0, 0),
          act("enqueue", 1, 0),
          act("start", 0, 0),
          act("start", 1, 0),
          act("stop", 0, 0, 3),
          act("start", 0, 0),
        ],
        a: act("stop", 0),
        b: act("stop", 1),
      },
      {
        name: "add to a queue an Orden that the stop of another Máquina finishes",
        before: [act("enqueue", 0, 1), act("start", 0, 1)],
        a: act("enqueue", 1, 1),
        b: act("stop", 0, 0, 4),
      },
    ],
    {
      name: "a production recorded twice at once",
      change: (state) => ({ ...state, made: state.made.flatMap((each) => [each, each]) }),
    },
  ),
});

oracleProperty({
  owns: [
    "src/trpc/machine.ts",
    "src/trpc/sell-order.ts",
    "src/trpc/sell-order-line.ts",
    "src/db/functions/machine-production-order-queue.ts",
  ],
  ...overlaps(
    DELETION_LAW,
    "machine-queue-deletion-at-once",
    "For every deletion at once with another request, nothing deleted stays queued or running.",
    [
      { name: QUEUE_ON_DELETED_MACHINE, before: [], a: act("enqueue", 0, 1), b: act("deleteMachine", 0) },
      {
        name: "start on a Máquina being deleted",
        before: [act("enqueue", 0, 1)],
        a: act("start", 0, 1),
        b: act("deleteMachine", 0),
      },
      {
        name: "start an Orden being deleted",
        before: [act("enqueue", 0, 1)],
        a: act("start", 0, 1),
        b: act("deleteOrder", 0, 1),
      },
      {
        name: "add to a queue an Orden being deleted",
        before: [],
        a: act("enqueue", 0, 1),
        b: act("deleteOrder", 0, 1),
      },
      {
        name: "add to a queue an Orden whose Línea is being deleted",
        before: [],
        a: act("enqueue", 0, 1),
        b: act("deleteLine", 0, 0),
      },
      {
        name: "add to a queue an Orden whose Pedido is being deleted",
        before: [],
        a: act("enqueue", 0, 1),
        b: act("deleteSellOrder", 0, 0),
      },
    ],
    { name: "the queue of a deleted Máquina kept", change: (state) => ({ ...state, queues: [[1], []] }) },
  ),
});

oracleProperty({
  owns: ["src/trpc/machine-production-order-queue.ts", "src/db/functions/machine.ts#getMachineById"],
  ...overlaps(
    ENQUEUE_LAW,
    "machine-queue-enqueue-at-once",
    "For every two enqueues at once, the newest goes last.",
    [{ name: QUEUE_TWO, before: [act("enqueue", 0, 2)], a: act("enqueue", 0, 0), b: act("enqueue", 0, 1) }],
    { name: "the entry of the second enqueue lost", change: (state) => ({ ...state, queues: [[2, 0], []] }) },
  ),
});
