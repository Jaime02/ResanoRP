/*
This oracle owns the totals that the database keeps: an Orden de producción's produced and sent quantities and whether
it needs a Tratamiento, and a shipment's received quantity. It owns the triggers of src/db/migrations, over a real
Postgres with the real migrations.

```ts
db.insert(partProduction).values({ productionOrderId: 1, quantity: 3 }) // → totalProducedQuantity 3
db.update(partProduction).set({ productionOrderId: 2 }) // → 0 on Orden 1, 3 on Orden 2
getCaller(true).coating.delete({ id }) // → needsTreatment false on every Orden of its Artículos
```

The statuses and the pending lists read the stored totals instead of adding the rows up, so a total that one kind of
write leaves behind shows a finished Orden as pending for good. The writes come from the app, and also from the seed, the
environment reset and the RAIO import, which write in replica mode.

Stored totals: for every sequence of insertions, updates and deletions of productions, shipments and receptions, moving
them between Órdenes and shipments included, and of changes to an Artículo's Tratamiento or an Orden's Artículo, in
either mode, each total is the sum of its rows and needsTreatment is whether the Orden's Artículo has a Tratamiento.
A delete that the database refuses, a shipment with a reception outside replica mode, leaves the totals as they were.

The model keeps the rows alone and adds them up. The driver writes each action to the database and reads the stored
columns after it. Each calibration switches one trigger off or changes it, which the law must notice.

Limits: the writes are run one after another, so the lock that needsTreatment takes on the Artículo against a
Tratamiento set at the same time is not run. An update that writes a total directly is not run. The writes are SQL
statements on the tables, not calls of the router, so the router's own checks are not run here, except coating.delete,
which is called. The triggers are SQL in src/db/migrations, which the gap check cannot mutate: each one is judged by its
calibration, so a new trigger needs its own.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { eq } from "drizzle-orm";
import fc from "fast-check";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");

const PARTS = 2;
const COATINGS = 2;

type TAction = (
  | { kind: "createOrder"; part: number }
  | { kind: "changeOrderPart"; order: number; part: number }
  | { kind: "produce"; order: number; quantity: number }
  | { kind: "editProduction"; row: number; order: number; quantity: number }
  | { kind: "deleteProduction"; row: number }
  // A shipment without an Orden de producción sends stock
  | { kind: "ship"; order: number | null; quantity: number }
  | { kind: "editShipment"; row: number; order: number | null; quantity: number }
  | { kind: "moveShipment"; row: number; order: number | null }
  | { kind: "deleteShipment"; row: number }
  | { kind: "receive"; shipment: number; quantity: number }
  | { kind: "editReception"; row: number; shipment: number; quantity: number }
  | { kind: "deleteReception"; row: number }
  | { kind: "setCoating"; part: number; coating: number | null }
  | { kind: "deleteCoating"; coating: number }
) & { replica: boolean };

interface TRow {
  id: number;
  // The Orden of a production or a shipment, or the shipment of a reception
  parent: number | null;
  quantity: number;
}

interface TState {
  coatings: Array<number | null>;
  // The tratamientos deleted through the router, which refuses to delete them again
  deletedCoatings: Array<number>;
  orders: Array<{ id: number; part: number }>;
  productions: Array<TRow>;
  shipments: Array<TRow>;
  receptions: Array<TRow>;
  nextId: number;
}

// ---- The model ----

// Every Artículo starts without Tratamiento, with one Orden of the first
const initialState = (): TState => ({
  coatings: Array<number | null>(PARTS).fill(null),
  deletedCoatings: [],
  orders: [{ id: 1, part: 0 }],
  productions: [],
  shipments: [],
  receptions: [],
  nextId: 2,
});

const pick = <TItem>(items: Array<TItem>, position: number): TItem | undefined => items[position % items.length];

// A position made into the row it names, or undefined when there is no such row, as no screen could send that
function toWrite(state: TState, action: TAction) {
  switch (action.kind) {
    case "createOrder":
      return { ...action, id: state.nextId };
    case "changeOrderPart":
      return { ...action, order: pick(state.orders, action.order)!.id };
    case "produce":
      return { ...action, id: state.nextId, order: pick(state.orders, action.order)!.id };
    case "ship":
      return {
        ...action,
        id: state.nextId,
        order: action.order === null ? null : pick(state.orders, action.order)!.id,
      };
    case "receive": {
      const shipment = pick(state.shipments, action.shipment);
      return shipment && { ...action, id: state.nextId, shipment: shipment.id };
    }
    case "editProduction": {
      const row = pick(state.productions, action.row);
      return row && { ...action, id: row.id, order: pick(state.orders, action.order)!.id };
    }
    case "editShipment":
    case "moveShipment": {
      const row = pick(state.shipments, action.row);
      const order = action.order === null ? null : pick(state.orders, action.order)!.id;
      return row && { ...action, id: row.id, order };
    }
    case "editReception": {
      const row = pick(state.receptions, action.row);
      // Replica mode deletes a shipment that has receptions, so there may be none left to move one to
      const shipment = pick(state.shipments, action.shipment);
      return row && shipment && { ...action, id: row.id, shipment: shipment.id };
    }
    case "deleteProduction": {
      const row = pick(state.productions, action.row);
      return row && { ...action, id: row.id };
    }
    case "deleteShipment": {
      const row = pick(state.shipments, action.row);
      return row && { ...action, id: row.id };
    }
    case "deleteReception": {
      const row = pick(state.receptions, action.row);
      return row && { ...action, id: row.id };
    }
    case "setCoating":
    case "deleteCoating":
      return { ...action };
  }
}
type TWrite = NonNullable<ReturnType<typeof toWrite>>;

// Outside replica mode, the foreign key of a reception keeps its shipment (src/db/schema.ts), and the router refuses a
// deleted tratamiento (src/trpc/coating.ts)
const isRefused = (state: TState, write: TWrite) =>
  !write.replica &&
  ((write.kind === "deleteShipment" && state.receptions.some(({ parent }) => parent === write.id)) ||
    (write.kind === "deleteCoating" && state.deletedCoatings.includes(write.coating)));

const replace = (rows: Array<TRow>, row: TRow) => rows.map((each) => (each.id === row.id ? row : each));
const remove = (rows: Array<TRow>, id: number) => rows.filter((each) => each.id !== id);

function apply(state: TState, write: TWrite): TState {
  switch (write.kind) {
    case "createOrder":
      return { ...state, orders: [...state.orders, { id: write.id, part: write.part }], nextId: state.nextId + 1 };
    case "changeOrderPart":
      return {
        ...state,
        orders: state.orders.map((each) => (each.id === write.order ? { ...each, part: write.part } : each)),
      };
    case "produce":
    case "ship":
    case "receive": {
      const list = write.kind === "produce" ? "productions" : write.kind === "ship" ? "shipments" : "receptions";
      const parent = write.kind === "receive" ? write.shipment : write.order;
      const row = { id: write.id, parent, quantity: write.quantity };
      return { ...state, [list]: [...state[list], row], nextId: state.nextId + 1 };
    }
    case "editProduction":
      return {
        ...state,
        productions: replace(state.productions, { id: write.id, parent: write.order, quantity: write.quantity }),
      };
    case "editShipment":
      return {
        ...state,
        shipments: replace(state.shipments, { id: write.id, parent: write.order, quantity: write.quantity }),
      };
    case "moveShipment":
      return {
        ...state,
        shipments: state.shipments.map((each) => (each.id === write.id ? { ...each, parent: write.order } : each)),
      };
    case "editReception":
      return {
        ...state,
        receptions: replace(state.receptions, { id: write.id, parent: write.shipment, quantity: write.quantity }),
      };
    case "deleteProduction":
      return { ...state, productions: remove(state.productions, write.id) };
    case "deleteShipment":
      return { ...state, shipments: remove(state.shipments, write.id) };
    case "deleteReception":
      return { ...state, receptions: remove(state.receptions, write.id) };
    case "setCoating":
      return {
        ...state,
        coatings: state.coatings.map((each, index) => (index === write.part ? write.coating : each)),
      };
    case "deleteCoating":
      return {
        ...state,
        coatings: state.coatings.map((each) => (each === write.coating ? null : each)),
        deletedCoatings: write.replica ? state.deletedCoatings : [...state.deletedCoatings, write.coating],
      };
  }
}

const sumOf = (rows: Array<TRow>, parent: number) =>
  rows.reduce((total, row) => total + (row.parent === parent ? row.quantity : 0), 0);

interface TTotals {
  orders: Array<{ id: number; produced: number; sent: number; needsTreatment: boolean }>;
  shipments: Array<{ id: number; received: number }>;
}

const getTotals = (state: TState): TTotals => ({
  orders: state.orders.map(({ id, part }) => ({
    id,
    produced: sumOf(state.productions, id),
    sent: sumOf(state.shipments, id),
    needsTreatment: state.coatings[part] !== null,
  })),
  shipments: state.shipments
    .map(({ id }) => ({ id, received: sumOf(state.receptions, id) }))
    .sort((a, b) => a.id - b.id),
});

function model(actions: Array<TAction>) {
  let state = initialState();
  return actions.map((action) => {
    const write = toWrite(state, action);
    const before = state;
    const refused = write !== undefined && isRefused(state, write);
    if (write && !refused) state = apply(state, write);
    return { write, refused, before, totals: getTotals(state) };
  });
}

// ---- The histories ----

const position = fc.nat({ max: 9 });
const part = fc.nat({ max: PARTS - 1 });
const coating = fc.nat({ max: COATINGS - 1 });
const shipped = fc.integer({ min: 1, max: 5 });
const produced = fc.integer({ min: -3, max: 5 });
const replica = fc.constantFrom(false, false, true);
const action = <TKind extends TAction["kind"]>(kind: TKind) => ({ kind: fc.constant(kind), replica });

const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  fc.record({ ...action("createOrder"), part }),
  fc.record({ ...action("changeOrderPart"), order: position, part }),
  fc.record({ ...action("produce"), order: position, quantity: produced }),
  fc.record({ ...action("editProduction"), row: position, order: position, quantity: produced }),
  fc.record({ ...action("deleteProduction"), row: position }),
  fc.record({ ...action("ship"), order: fc.option(position, { nil: null }), quantity: shipped }),
  fc.record({
    ...action("editShipment"),
    row: position,
    order: fc.option(position, { nil: null }),
    quantity: shipped,
  }),
  fc.record({ ...action("moveShipment"), row: position, order: fc.option(position, { nil: null }) }),
  fc.record({ ...action("deleteShipment"), row: position }),
  fc.record({ ...action("receive"), shipment: position, quantity: shipped }),
  fc.record({ ...action("editReception"), row: position, shipment: position, quantity: shipped }),
  fc.record({ ...action("deleteReception"), row: position }),
  fc.record({ ...action("setCoating"), part, coating: fc.option(coating, { nil: null }) }),
  fc.record({ ...action("deleteCoating"), coating }),
);

const MOVED = "a row moved to another Orden or shipment";
const REPLICA = "written in replica mode";
const UNCOATED_AFTER_SHIPPING = "the Tratamiento removed with parts sent";
const COATED_AFTER_SHIPPING = "a Tratamiento set with parts sent";
const PART_CHANGED = "an Orden moved between a treated and an untreated Artículo";
const REFUSED = "a shipment with a reception not deleted";
const STATES = [MOVED, REPLICA, UNCOATED_AFTER_SHIPPING, COATED_AFTER_SHIPPING, PART_CHANGED, REFUSED];

function getStates(steps: ReturnType<typeof model>): Set<string> {
  const states = new Set<string>();
  for (const { write, refused, before, totals } of steps) {
    if (!write) continue;
    if (refused && write.kind === "deleteShipment") states.add(REFUSED);
    if (write.replica) states.add(REPLICA);
    const rows = [...before.productions, ...before.shipments, ...before.receptions];
    if (
      write.kind === "editProduction" ||
      write.kind === "editShipment" ||
      write.kind === "moveShipment" ||
      write.kind === "editReception"
    ) {
      const parent = write.kind === "editReception" ? write.shipment : write.order;
      if (rows.find(({ id }) => id === write.id)!.parent !== parent) states.add(MOVED);
    }
    const was = getTotals(before).orders;
    for (const [index, { needsTreatment, sent }] of totals.orders.entries()) {
      if (index >= was.length || was[index].needsTreatment === needsTreatment) continue;
      if (write.kind === "changeOrderPart") states.add(PART_CHANGED);
      else if (sent > 0) states.add(needsTreatment ? COATED_AFTER_SHIPPING : UNCOATED_AFTER_SHIPPING);
    }
  }
  return states;
}

// Every kind of write on every trigger, moves included, then the same in replica mode
const everyWrite = (replica: boolean): Array<TAction> => [
  { kind: "createOrder", part: 1, replica },
  { kind: "produce", order: 0, quantity: 3, replica },
  { kind: "editProduction", row: 0, order: 1, quantity: 4, replica },
  { kind: "ship", order: 0, quantity: 5, replica },
  { kind: "moveShipment", row: 0, order: 1, replica },
  { kind: "editShipment", row: 0, order: 1, quantity: 2, replica },
  { kind: "ship", order: null, quantity: 1, replica },
  { kind: "receive", shipment: 0, quantity: 2, replica },
  { kind: "deleteShipment", row: 0, replica },
  { kind: "editReception", row: 0, shipment: 1, quantity: 1, replica },
  { kind: "setCoating", part: 1, coating: 0, replica },
  { kind: "setCoating", part: 1, coating: 1, replica },
  { kind: "createOrder", part: 1, replica },
  { kind: "changeOrderPart", order: 0, part: 1, replica },
  { kind: "changeOrderPart", order: 0, part: 0, replica },
  { kind: "deleteCoating", coating: 1, replica },
  { kind: "setCoating", part: 1, coating: 0, replica },
  { kind: "setCoating", part: 1, coating: null, replica },
  { kind: "deleteReception", row: 0, replica },
  { kind: "deleteShipment", row: 0, replica },
  { kind: "deleteProduction", row: 0, replica },
];

// ---- The driver ----

async function write(change: TWrite) {
  if (change.kind === "deleteCoating" && !change.replica) {
    await getCaller(true).coating.delete({ id: change.coating + 1 });
    return;
  }
  await db.transaction(async (tx) => {
    if (change.replica) await tx.execute("SET LOCAL session_replication_role = 'replica'");
    const date = new Date("2026-01-01T00:00:00Z");
    const { productions, shipments, receptions } = {
      productions: schema.dbTablePartProduction,
      shipments: schema.dbTableTreatmentShipment,
      receptions: schema.dbTableTreatmentReception,
    };
    const orders = schema.dbTableProductionOrder;
    const parts = schema.dbTablePart;
    switch (change.kind) {
      case "createOrder":
        await tx.insert(orders).values({ id: change.id, partId: change.part + 1, createdAt: date });
        break;
      case "changeOrderPart":
        await tx
          .update(orders)
          .set({ partId: change.part + 1 })
          .where(eq(orders.id, change.order));
        break;
      case "produce":
        await tx
          .insert(productions)
          .values({ id: change.id, productionOrderId: change.order, quantity: change.quantity, machineId: 1, date });
        break;
      case "editProduction":
        await tx
          .update(productions)
          .set({ productionOrderId: change.order, quantity: change.quantity })
          .where(eq(productions.id, change.id));
        break;
      case "deleteProduction":
        await tx.delete(productions).where(eq(productions.id, change.id));
        break;
      case "ship":
        await tx.insert(shipments).values({
          id: change.id,
          productionOrderId: change.order,
          quantity: change.quantity,
          partId: 1,
          sentAt: date,
        });
        break;
      case "editShipment":
        await tx
          .update(shipments)
          .set({ productionOrderId: change.order, quantity: change.quantity })
          .where(eq(shipments.id, change.id));
        break;
      case "moveShipment":
        await tx.update(shipments).set({ productionOrderId: change.order }).where(eq(shipments.id, change.id));
        break;
      case "deleteShipment":
        await tx.delete(shipments).where(eq(shipments.id, change.id));
        break;
      case "receive":
        await tx.insert(receptions).values({
          id: change.id,
          treatmentShipmentId: change.shipment,
          quantity: change.quantity,
          receivedAt: date,
        });
        break;
      case "editReception":
        await tx
          .update(receptions)
          .set({ treatmentShipmentId: change.shipment, quantity: change.quantity })
          .where(eq(receptions.id, change.id));
        break;
      case "deleteReception":
        await tx.delete(receptions).where(eq(receptions.id, change.id));
        break;
      case "setCoating":
        await tx
          .update(parts)
          .set({ coatingId: change.coating === null ? null : change.coating + 1 })
          .where(eq(parts.id, change.part + 1));
        break;
      // In replica mode only, as the router cannot write in it
      case "deleteCoating":
        await tx
          .update(parts)
          .set({ coatingId: null })
          .where(eq(parts.coatingId, change.coating + 1));
        break;
    }
  });
}

async function readTotals(): Promise<TTotals> {
  const orders = await db.query.dbTableProductionOrder.findMany({ orderBy: { id: "asc" } });
  const shipments = await db.query.dbTableTreatmentShipment.findMany({ orderBy: { id: "asc" } });
  return {
    orders: orders.map((order) => ({
      id: order.id,
      produced: order.totalProducedQuantity,
      sent: order.totalSentQuantity,
      needsTreatment: order.needsTreatment,
    })),
    shipments: shipments.map(({ id, totalReceivedQuantity }) => ({ id, received: totalReceivedQuantity })),
  };
}

type TObserve = (checkpoint: string, value: unknown) => void;

const checkpointOf = (index: number, step: TAction) => `after action ${index + 1} (${step.kind})`;
const refusalOf = (checkpoint: string) => `refused: ${checkpoint}`;

async function driver(actions: Array<TAction>, observe: TObserve) {
  await resetDatabase();
  await db.insert(schema.dbTableCoating).values([
    { id: 1, name: "a" },
    { id: 2, name: "b" },
  ]);
  await db.insert(schema.dbTablePart).values(Array.from({ length: PARTS }, () => ({ description: "part" })));
  await db.insert(schema.dbTableMachine).values({ name: "machine" });
  await db.insert(schema.dbTableProductionOrder).values({ id: 1, partId: 1, createdAt: new Date(0) });
  let state = initialState();
  for (const [index, step] of actions.entries()) {
    const checkpoint = checkpointOf(index, step);
    const change = toWrite(state, step);
    if (change) {
      if (!isRefused(state, change)) state = apply(state, change);
      try {
        await write(change);
      } catch (error) {
        observe(refusalOf(checkpoint), String(error));
      }
    }
    observe(checkpoint, await readTotals());
  }
}

// ---- The law ----

const LAW = "stored totals";
const EVERY_WRITE = "every kind of write";

// The law on a database where one trigger is off
const withoutTrigger = (table: string, trigger: string) => ({
  name: `without the trigger ${trigger}`,
  law: LAW,
  history: { constructed: EVERY_WRITE },
  driver: async (actions: Array<TAction>, observe: TObserve) => {
    await db.$client.query(`ALTER TABLE "${table}" DISABLE TRIGGER "${trigger}"`);
    try {
      await driver(actions, observe);
    } finally {
      await db.$client.query(`ALTER TABLE "${table}" ENABLE ALWAYS TRIGGER "${trigger}"`);
    }
  },
});

const SHIPMENT_TOTAL_TRIGGER = "treatment_shipment_total_sent_quantity";

// The trigger as the migration defines it, but without the Orden in its UPDATE OF list, so a move of a shipment alone
// leaves its Orden's total behind
const blindToShipmentOrder = {
  name: "a shipment trigger blind to the Orden of a shipment",
  law: LAW,
  history: { constructed: EVERY_WRITE },
  driver: async (actions: Array<TAction>, observe: TObserve) => {
    const {
      rows: [{ definition }],
    } = await db.$client.query(`SELECT pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgname = $1`, [
      SHIPMENT_TOTAL_TRIGGER,
    ]);
    // The definition leaves out that the trigger also runs in replica mode
    const recreate = async (trigger: string) => {
      await db.$client.query(`DROP TRIGGER "${SHIPMENT_TOTAL_TRIGGER}" ON "treatment_shipment"`);
      await db.$client.query(trigger);
      await db.$client.query(`ALTER TABLE "treatment_shipment" ENABLE ALWAYS TRIGGER "${SHIPMENT_TOTAL_TRIGGER}"`);
    };
    await recreate(definition.replace(', "productionOrderId"', ""));
    try {
      await driver(actions, observe);
    } finally {
      await recreate(definition);
    }
  },
};

// The shipment is deleted in replica mode, which does not check its reception's foreign key, where the law expects the
// database to keep it
const deletedWithoutReferenceCheck = {
  name: "a shipment with a reception deleted without the foreign key check",
  law: LAW,
  history: { constructed: EVERY_WRITE },
  driver: async (actions: Array<TAction>, observe: TObserve) =>
    driver(
      actions.map((action) => (action.kind === "deleteShipment" ? { ...action, replica: true } : action)),
      observe,
    ),
};

oracleProperty({
  id: "production-stored-totals",
  owns: ["src/db/schema.ts", "src/db/migrations/20261212142649_triggers/migration.sql"],
  law: {
    statement:
      "For every sequence of productions, shipments and receptions (insert, update, delete), the stored totals equal " +
      "the sums of their rows and needsTreatment equals whether the Orden's Artículo has a coating.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T6): the law above. src/db/schema.ts: " +
      '"Whether its part has a coating, kept by triggers of the migration". The triggers migration: "The seed of the ' +
      "tests, the reset of an environment and the RAIO import write in replica mode, which skips the triggers that are " +
      'not ALWAYS".',
    limits:
      "Writes at the same time, and writes to a total itself, are not run. The writes are SQL statements on the tables, " +
      "not calls of the router, so the router's own checks are not run here, except coating.delete, which is called. " +
      "The triggers are SQL in src/db/migrations, which the gap check cannot mutate: each one is judged by its calibration, " +
      "so a new trigger needs its own.",
  },
  histories: {
    arbitrary: fc.array(actionArbitrary, { maxLength: 50, size: "medium" }),
    states: STATES,
    runs: 15,
    bases: 1,
    fixedSeeds: [20261213],
    constructed: [{ name: EVERY_WRITE, enters: STATES, build: () => [...everyWrite(false), ...everyWrite(true)] }],
  },
  model,
  reached: (_actions, _trace, expected) => getStates(expected),
  driver,
  check: (actions, observations: ReadonlyArray<Observation>, expected) => {
    const values = new Map(observations.map(({ checkpoint, value }) => [checkpoint, value]));
    for (const [index, { totals, refused }] of expected.entries()) {
      const checkpoint = checkpointOf(index, actions[index]);
      const refusal = values.get(refusalOf(checkpoint));
      if (typeof refusal === "string" && !refused) {
        return violation(checkpoint, `the database refused the write: ${refusal}`, LAW);
      }
      const verdict = differs(
        checkpoint,
        LAW,
        values.get(checkpoint),
        totals,
        "a stored total is not the sum of its rows",
      );
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    withoutTrigger("part_production", "part_production_total_produced_quantity"),
    withoutTrigger("treatment_shipment", "treatment_shipment_total_sent_quantity"),
    withoutTrigger("treatment_reception", "treatment_reception_total_received_quantity"),
    withoutTrigger("production_order", "production_order_needs_treatment"),
    withoutTrigger("part", "part_production_orders_need_treatment"),
    blindToShipmentOrder,
    deletedWithoutReferenceCheck,
  ],
});
