/*
This oracle owns the status of an Orden de producción, of a Línea de pedido and of a Pedido de venta: what the pure
functions, the server functions and the live queries of the screens say, and what the status filters keep, over the
same rows of a real database. It owns the status code of src/lib/production-order.ts, src/lib/sell-order-line.ts,
src/db/functions and src/queries.

```ts
// Orden of 4, 6 produced, a Máquina still running it, its Artículo without Tratamiento
computeProductionOrderStatus(order) // → COMPLETED: reaching the quantity finishes the production
dbGetProductionOrderStatus(order) // → the same
productionOrderTableQueries({ filters: [{ id: "statuses", value: ["COMPLETED"] }] }) // → the only filter with it
// Línea with 3 pending, one Orden in treatment and one not started
getSellOrderLineStatuses([line]) // → PRODUCTION_PENDING: the most urgent of its live Órdenes
```

The same Orden is Pendiente on one screen and En fabricación on another if one of the three copies of the rule reads a
row the others leave out: does a Máquina that was deleted still run the Orden it has?

Three copies make the behavior. The function takes the facts of one Orden. The server collects them with its own
queries, from the stored totals. The live queries collect them from the synced rows, and the status filters say the
rule again as query predicates, so the database can answer the pending ones without the joins.

One status: for every Orden de producción, exactly one status filter includes it, and it is the status the screen's
function and the server give; a filter of several statuses keeps the union, alone or with the Artículo or quantity
filter, and each count is the number of rows. The rule: for every Orden, it is deleted when it, its Línea or its
Pedido is, named in that order; else, while not produced, in production if a Máquina runs it and pending if not; else,
if its Artículo has a Tratamiento, in treatment while parts are out, pending treatment while produced parts are not
sent, and completed otherwise. It is produced once its quantity is reached, and without a quantity once it produced
something and no Máquina runs it. Most urgent: for every Línea, it is deleted, else of a deleted Pedido, else completed
when nothing is pending, else the status of its most urgent Orden that is not deleted (in production, pending
production, in treatment, pending treatment, production finished), else pending; the pending lists hold exactly the
Líneas that are neither deleted nor completed. For every Pedido, it is deleted, else its Cliente is, else completed when
it has Líneas that are not deleted and none has parts pending, else pending, and exactly the filter of that status keeps
it.

The model reads the generated world, never a stored total nor a production result. A world is written into a real
Postgres with the real migrations, so the triggers make the totals, a removed Tratamiento goes through coating.delete,
and the live queries run over the rows read back from it, in memory collections that stand for PowerSync's. A large
constructed world holds every combination of the Orden's facts, and another every set of Órdenes a Línea can have.

Limits: the composition of the screens that is not exported (the pending Líneas page, the Pedido page and the table's
cells) is repeated by the driver. PowerSync and Postgres subset loading are not run. A Máquina runs only Órdenes of its
queue, and a deleted Máquina is covered by its own property. No shipment has more received than sent. Writes at the
same time are not run. The speed-only branches of the queries are judged by their results, not by their work: no cost
is promised. Deleting a running Máquina is judged only for the screens agreeing, since that deletion finishes an Orden
without quantity that produced something, and no decision says what its status is then.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import * as fc from "fast-check";
import { vi } from "vitest";

import { computeProductionOrderStatus, isProductionFinished } from "@/lib/production-order";
import { computeSellOrderLineStatus } from "@/lib/sell-order-line";
import { MACHINE_DELETED_MESSAGE } from "@/messages/machine";
import { ProductionOrderStatus } from "@/schemas/production-order";
import { SellOrderStatus } from "@/schemas/sell-order";
import { SellOrderLineStatus } from "@/schemas/sell-order-line";

// The rows the in-memory collections start with
const synced = vi.hoisted(() => ({ rows: {} as Record<string, Array<object>> }));

// In place of the PowerSync sync, so the app's own queries run over the database's rows
vi.mock("@/collections/base", async () => {
  const { BasicIndex, collectionOptions, localOnlyCollectionOptions } = await import("@tanstack/react-db");
  return {
    powerSyncCollectionOptions: (options: object) => options,
    powerSyncCollection: (table: string, create: (base: object) => { getKey: (row: object) => number }) =>
      collectionOptions(table, () =>
        localOnlyCollectionOptions({
          id: table,
          getKey: create({ id: table, table }).getKey,
          initialData: synced.rows[table] ?? [],
          autoIndex: "eager",
          defaultIndexType: BasicIndex,
        }),
      ),
    isPowerSynced: () => true,
    untilPowerSynced: async () => {},
  };
});

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { DbClient } = await import("@tanstack/react-db");
const productionOrderQueries = await import("@/queries/production-order");
const sellOrderQueries = await import("@/queries/sell-order");
const sellOrderLineQueries = await import("@/queries/sell-order-line");
const { getSellOrderStatus } = await import("@/form/hooks/use-sell-order");
const { dbGetProductionOrderStatus } = await import("@/db/functions/production-order");
const { getPendingSellOrderLinesByClientId, getSellOrderLineStatuses } = await import("@/db/functions/sell-order-line");

// When the Artículo got its Tratamiento, if it did: from the start, after its parts were sent, or it was deleted then
type TCoating = "coated" | "never" | "added" | "removed";

interface TShipment {
  quantity: number;
  receptions: Array<number>;
}

interface TOrder {
  // Positions in the world's lines and parts, taken modulo their length
  line: number | null;
  part: number;
  deleted: boolean;
  quantity: number | null;
  produced: Array<number>;
  // How many Máquinas run it, and whether another one has it in its queue
  running: number;
  queued: boolean;
  shipments: Array<TShipment>;
}

interface TLine {
  sellOrder: number;
  deleted: boolean;
  pending: number;
}

interface TSellOrder {
  client: number;
  deleted: boolean;
}

interface TWorld {
  parts: Array<TCoating>;
  deletedClients: Array<boolean>;
  sellOrders: Array<TSellOrder>;
  lines: Array<TLine>;
  orders: Array<TOrder>;
  // A filter of several statuses, and the Artículo and quantity filters applied along with it
  statuses: Array<ProductionOrderStatus>;
  sellStatuses: Array<SellOrderStatus>;
  filterPart: number;
  filterQuantity: number;
}

const CLIENT_NAMES = ["Alfa", "Beta"];
const CLIENT_NAME_FILTER = "lf";
const DELETED_AT = new Date("2026-01-01T00:00:00Z");
const PRODUCTION_STATUSES = Object.values(ProductionOrderStatus);
const SELL_STATUSES = Object.values(SellOrderStatus);

// ---- The model ----

const sum = (quantities: ReadonlyArray<number>) => quantities.reduce((total, quantity) => total + quantity, 0);

const hasTreatment = (coating: TCoating) => coating === "coated" || coating === "added";

// Each row of the rule, the first that holds wins
function getExpectedProductionStatus(world: TWorld, order: TOrder, readsLine = true): ProductionOrderStatus {
  const line = readsLine && order.line !== null ? world.lines[order.line] : undefined;
  const produced = sum(order.produced);
  const running = order.running > 0;
  const isProduced = order.quantity === null ? produced > 0 && !running : produced >= order.quantity;
  // A shipment has parts out until everything sent in it came back
  const hasPartsOut = order.shipments.some(({ quantity, receptions }) => sum(receptions) < quantity);
  const hasPartsToSend = produced > sum(order.shipments.map(({ quantity }) => quantity));
  const rules: Array<[boolean, ProductionOrderStatus]> = [
    [order.deleted, ProductionOrderStatus.Deleted],
    [line?.deleted === true, ProductionOrderStatus.SellOrderLineDeleted],
    [line !== undefined && world.sellOrders[line.sellOrder].deleted, ProductionOrderStatus.SellOrderDeleted],
    [!isProduced && running, ProductionOrderStatus.InProduction],
    [!isProduced, ProductionOrderStatus.Pending],
    [hasTreatment(world.parts[order.part]) && hasPartsOut, ProductionOrderStatus.InTreatment],
    [hasTreatment(world.parts[order.part]) && hasPartsToSend, ProductionOrderStatus.PendingTreatment],
    [true, ProductionOrderStatus.Completed],
  ];
  return rules.find(([holds]) => holds)![1];
}

// The most urgent first
const URGENCY: Array<[ProductionOrderStatus, SellOrderLineStatus]> = [
  [ProductionOrderStatus.InProduction, SellOrderLineStatus.InProduction],
  [ProductionOrderStatus.Pending, SellOrderLineStatus.ProductionPending],
  [ProductionOrderStatus.InTreatment, SellOrderLineStatus.InTreatment],
  [ProductionOrderStatus.PendingTreatment, SellOrderLineStatus.PendingTreatment],
  [ProductionOrderStatus.Completed, SellOrderLineStatus.ProductionFinished],
];

function getExpectedLineStatus(world: TWorld, index: number): SellOrderLineStatus {
  const line = world.lines[index];
  if (line.deleted) return SellOrderLineStatus.Deleted;
  if (world.sellOrders[line.sellOrder].deleted) return SellOrderLineStatus.SellOrderDeleted;
  if (line.pending === 0) return SellOrderLineStatus.Completed;
  const statuses = world.orders
    .filter((order) => order.line === index && !order.deleted)
    .map((order) => getExpectedProductionStatus(world, order, false));
  return URGENCY.find(([status]) => statuses.includes(status))?.[1] ?? SellOrderLineStatus.Pending;
}

const isToDeliver = (status: SellOrderLineStatus) =>
  status !== SellOrderLineStatus.Deleted &&
  status !== SellOrderLineStatus.SellOrderDeleted &&
  status !== SellOrderLineStatus.Completed;

function getExpectedSellStatus(world: TWorld, index: number): SellOrderStatus {
  const sellOrder = world.sellOrders[index];
  if (sellOrder.deleted) return SellOrderStatus.Deleted;
  if (world.deletedClients[sellOrder.client]) return SellOrderStatus.ClientDeleted;
  const lines = world.lines.filter((line) => line.sellOrder === index && !line.deleted);
  return lines.length > 0 && lines.every((line) => line.pending === 0)
    ? SellOrderStatus.Completed
    : SellOrderStatus.Pending;
}

// ---- The histories ----

const flag = fc.constantFrom(false, false, false, true);
const shipmentArbitrary = fc.record({
  quantity: fc.integer({ min: 1, max: 6 }),
  receptions: fc.array(fc.integer({ min: 1, max: 6 }), { maxLength: 2 }),
});
const orderArbitrary: fc.Arbitrary<TOrder> = fc.record({
  line: fc.option(fc.nat({ max: 999 }), { nil: null }),
  part: fc.nat({ max: 3 }),
  deleted: flag,
  quantity: fc.option(fc.integer({ min: 1, max: 4 }), { nil: null }),
  produced: fc.array(fc.integer({ min: 1, max: 3 }), { maxLength: 3 }),
  running: fc.constantFrom(0, 0, 1, 2),
  queued: fc.boolean(),
  shipments: fc.array(shipmentArbitrary, { maxLength: 2 }),
});
const worldArbitrary: fc.Arbitrary<TWorld> = fc.record({
  parts: fc.array(fc.constantFrom<TCoating>("coated", "never", "added", "removed"), { minLength: 1, maxLength: 4 }),
  deletedClients: fc.tuple(flag, flag),
  sellOrders: fc.array(fc.record({ client: fc.nat({ max: 1 }), deleted: flag }), {
    minLength: 1,
    maxLength: 60,
    size: "small",
  }),
  lines: fc.array(
    fc.record({ sellOrder: fc.nat({ max: 999 }), deleted: flag, pending: fc.integer({ min: -3, max: 3 }) }),
    { maxLength: 120, size: "small" },
  ),
  orders: fc.array(orderArbitrary, { maxLength: 400, size: "small" }),
  statuses: fc.subarray(PRODUCTION_STATUSES, { minLength: 2 }),
  sellStatuses: fc.subarray(SELL_STATUSES, { minLength: 2 }),
  filterPart: fc.nat({ max: 3 }),
  filterQuantity: fc.integer({ min: 1, max: 4 }),
});

// Turns the positions into ones that exist, and keeps what a shipment received within what was sent
function resolve(world: TWorld): TWorld {
  const lines = world.lines.map((line) => ({ ...line, sellOrder: line.sellOrder % world.sellOrders.length }));
  return {
    ...world,
    lines,
    filterPart: world.filterPart % world.parts.length,
    orders: world.orders.map((order) => ({
      ...order,
      line: order.line === null || lines.length === 0 ? null : order.line % lines.length,
      part: order.part % world.parts.length,
      shipments: order.shipments.map(({ quantity, receptions }) => {
        let left = quantity;
        return {
          quantity,
          receptions: receptions.flatMap((reception) => {
            const received = Math.min(reception, left);
            left -= received;
            return received > 0 ? [received] : [];
          }),
        };
      }),
    })),
  };
}

const order = (fields: Partial<TOrder>): TOrder => ({
  line: null,
  part: 0,
  deleted: false,
  quantity: 4,
  produced: [],
  running: 0,
  queued: false,
  shipments: [],
  ...fields,
});

const SHIPMENTS: Array<Array<TShipment>> = [
  [],
  [{ quantity: 2, receptions: [2] }],
  [{ quantity: 4, receptions: [] }],
  [{ quantity: 4, receptions: [2, 2] }],
  [{ quantity: 6, receptions: [4] }],
  [
    { quantity: 2, receptions: [2] },
    { quantity: 4, receptions: [3] },
  ],
];

// One Orden of each status, in the order of PRODUCTION_STATUSES's live ones; part 0 is coated and part 1 is not
const ORDER_IN_STATUS: Array<Partial<TOrder>> = [
  { produced: [], running: 1 },
  { produced: [] },
  { produced: [3, 1], shipments: [{ quantity: 4, receptions: [] }] },
  { produced: [3, 1] },
  { produced: [3, 1], part: 1 },
];

// Every combination of the facts that decide the production, of the facts that decide the treatment, and of the three
// deletions over an Orden of each status
function everyOrder(): TWorld {
  const production = [null, 4].flatMap((quantity) =>
    [[], [2], [3, 1], [3, 3]].flatMap((produced) => [0, 1].map((running) => order({ quantity, produced, running }))),
  );
  // Part 1 is not coated, and parts 2 and 3 get their Tratamiento, or lose it, after the parts were sent
  const treatment = SHIPMENTS.flatMap((shipments) => [
    order({ shipments, produced: [3, 1] }),
    order({ shipments, produced: [], queued: true }),
    order({ shipments, produced: [3, 1], part: 1 }),
  ]);
  const changed = [2, 3].flatMap((part) =>
    [SHIPMENTS[0], SHIPMENTS[4]].map((shipments) => order({ part, shipments, produced: [3, 1] })),
  );
  // Lines 0 to 3: every non-empty combination of the Orden's own deletion, its Línea's and its Pedido's
  const deletions = [
    { deleted: true },
    { line: 1 },
    { line: 1, deleted: true },
    { line: 2 },
    { line: 2, deleted: true },
    { line: 3 },
    { line: 3, deleted: true },
  ].flatMap((deletion) => ORDER_IN_STATUS.map((fields) => order({ ...fields, line: 0, ...deletion })));
  return {
    parts: ["coated", "never", "added", "removed"],
    deletedClients: [false, false],
    sellOrders: [
      { client: 0, deleted: false },
      { client: 0, deleted: true },
    ],
    lines: [0, 1].flatMap((sellOrder) => [false, true].map((deleted) => ({ sellOrder, deleted, pending: 1 }))),
    orders: [
      ...production,
      ...treatment,
      ...changed,
      ...deletions,
      order({ running: 2 }),
      order({ quantity: null, produced: [1], running: 2 }),
    ],
    statuses: [ProductionOrderStatus.Deleted, ProductionOrderStatus.InTreatment, ProductionOrderStatus.Pending],
    sellStatuses: [SellOrderStatus.Completed, SellOrderStatus.Deleted],
    filterPart: 0,
    filterQuantity: 4,
  };
}

// A Línea for every set of Órdenes by status, one for each way it is not to be delivered, and a Pedido of each kind
function everyLine(): TWorld {
  const sets = Array.from({ length: 2 ** ORDER_IN_STATUS.length }, (_, set) =>
    ORDER_IN_STATUS.filter((_status, bit) => (set >> bit) % 2 === 1),
  );
  const lines: Array<TLine> = sets.map((_, index) => ({ sellOrder: 0, deleted: false, pending: index % 2 ? -2 : 2 }));
  const orders = sets.flatMap((set, line) => set.map((fields) => order({ ...fields, line })));
  // A Línea whose only Orden is deleted
  orders.push(order({ ...ORDER_IN_STATUS[0], deleted: true, line: 0 }));
  const sellOrders: Array<TSellOrder> = [{ client: 0, deleted: false }];
  // Each kind of Pedido: its Cliente and its own deletion, with no Línea, a completed one, a deleted one, a return
  const kinds: Array<Array<{ deleted: boolean; pending: number }>> = [
    [],
    [{ deleted: false, pending: 0 }],
    [{ deleted: true, pending: 2 }],
    [{ deleted: false, pending: -1 }],
    [
      { deleted: false, pending: 0 },
      { deleted: false, pending: 1 },
    ],
  ];
  for (const client of [0, 1]) {
    for (const deleted of [false, true]) {
      for (const kind of kinds) {
        for (const line of kind) {
          // Each with an Orden in production, which no deletion nor completion lets through
          orders.push(order({ ...ORDER_IN_STATUS[0], line: lines.length }));
          lines.push({ ...line, sellOrder: sellOrders.length });
        }
        sellOrders.push({ client, deleted });
      }
    }
  }
  return {
    parts: ["coated", "never"],
    deletedClients: [false, true],
    sellOrders,
    lines,
    orders,
    statuses: [ProductionOrderStatus.Completed, ProductionOrderStatus.InProduction],
    sellStatuses: [SellOrderStatus.ClientDeleted, SellOrderStatus.Pending],
    filterPart: 0,
    filterQuantity: 4,
  };
}

// A small world for the calibrations
const smallWorld = (): TWorld => ({
  ...emptyWorld(),
  lines: [{ sellOrder: 0, deleted: false, pending: 2 }],
  orders: [order({ line: 0, running: 1 }), order({ deleted: true })],
});

const SMALL = "a running and a deleted Orden";
const EVERY_ORDER = "every combination of an Orden's facts and deletions";
const EVERY_LINE = "every set of Órdenes of a Línea and every kind of Pedido";
const EMPTY = "no Órdenes and no Líneas";
const emptyWorld = (): TWorld => ({
  ...everyOrder(),
  lines: [],
  orders: [],
});

const NULL_STOPPED = "without quantity, produced and stopped";
const NULL_RUNNING = "without quantity, produced while running";
const OVER_PRODUCED = "over-production";
const RUNNING_NOTHING = "running with nothing produced";
const ADDED_AFTER_SHIPPING = "Tratamiento added after shipping";
const REMOVED_AFTER_SHIPPING = "Tratamiento deleted after shipping";
const SENT_OVER_PRODUCED = "more sent than produced";
const ALL_DELETED = "Orden, Línea and Pedido deleted";
const TWO_MACHINES = "two Máquinas running it";
const ORDER_STATES = [
  NULL_STOPPED,
  NULL_RUNNING,
  OVER_PRODUCED,
  RUNNING_NOTHING,
  ADDED_AFTER_SHIPPING,
  REMOVED_AFTER_SHIPPING,
  SENT_OVER_PRODUCED,
  ALL_DELETED,
  TWO_MACHINES,
];

function getOrderStates(world: TWorld): Set<string> {
  const states = new Set<string>();
  for (const { quantity, produced, running, part, shipments, deleted, line } of world.orders) {
    const total = sum(produced);
    const sent = sum(shipments.map((shipment) => shipment.quantity));
    if (quantity === null && total > 0) states.add(running ? NULL_RUNNING : NULL_STOPPED);
    if (quantity !== null && total > quantity) states.add(OVER_PRODUCED);
    if (running > 0 && total === 0) states.add(RUNNING_NOTHING);
    if (sent > 0 && world.parts[part] === "added") states.add(ADDED_AFTER_SHIPPING);
    if (sent > 0 && world.parts[part] === "removed") states.add(REMOVED_AFTER_SHIPPING);
    if (sent > total) states.add(SENT_OVER_PRODUCED);
    if (
      deleted &&
      line !== null &&
      world.lines[line].deleted &&
      world.sellOrders[world.lines[line].sellOrder].deleted
    ) {
      states.add(ALL_DELETED);
    }
    if (running > 1) states.add(TWO_MACHINES);
  }
  return states;
}

const COMPLETED_LINE_WITH_WORK = "a completed Línea with an Orden in production";
const MIXED_URGENCY = "a Línea with Órdenes of several urgencies";
const ONLY_DELETED_ORDERS = "a Línea whose Órdenes are all deleted";
const PENDING_RETURN = "a return to deliver";
const DELETED_CLIENT = "a Pedido of a deleted Cliente";
const ONLY_DELETED_LINE_PENDING = "a Pedido whose only pending Línea is deleted";
const LINE_STATES = [
  COMPLETED_LINE_WITH_WORK,
  MIXED_URGENCY,
  ONLY_DELETED_ORDERS,
  PENDING_RETURN,
  DELETED_CLIENT,
  ONLY_DELETED_LINE_PENDING,
];

function getLineStates(world: TWorld): Set<string> {
  const states = new Set<string>();
  world.lines.forEach((line, index) => {
    const orders = world.orders.filter((each) => each.line === index);
    const live = orders.filter((each) => !each.deleted).map((each) => getExpectedProductionStatus(world, each, false));
    if (line.pending === 0 && live.includes(ProductionOrderStatus.InProduction)) states.add(COMPLETED_LINE_WITH_WORK);
    if (new Set(live).size > 1) states.add(MIXED_URGENCY);
    if (orders.length > 0 && live.length === 0) states.add(ONLY_DELETED_ORDERS);
    if (line.pending < 0 && !line.deleted && !world.sellOrders[line.sellOrder].deleted) states.add(PENDING_RETURN);
  });
  world.sellOrders.forEach((sellOrder, index) => {
    if (world.deletedClients[sellOrder.client]) states.add(DELETED_CLIENT);
    const pending = world.lines.filter((line) => line.sellOrder === index && line.pending !== 0);
    if (pending.length > 0 && pending.every((line) => line.deleted)) states.add(ONLY_DELETED_LINE_PENDING);
  });
  return states;
}

const worlds = (states: Array<string>, build: () => TWorld, name: string) => ({
  arbitrary: worldArbitrary,
  states,
  runs: 6,
  bases: 1,
  fixedSeeds: [20261213],
  constructed: [
    { name, enters: states, build },
    { name: EMPTY, enters: [], build: emptyWorld },
    { name: SMALL, enters: [], build: smallWorld },
  ],
});

// ---- The driver ----

// Writes the world as the app's writes would leave it. The stored totals come from the triggers
async function writeWorld(world: TWorld) {
  await resetDatabase();
  // An insert of no rows throws
  const insert = async <TRow>(rows: Array<TRow>, into: (rows: Array<TRow>) => PromiseLike<unknown>) => {
    if (rows.length > 0) await into(rows);
  };
  await insert(
    CLIENT_NAMES.map((name, index) => ({
      id: index + 1,
      name,
      legalName: name,
      address: "a",
      city: "c",
      postalCode: "1",
      taxId: "t",
      deletedAt: world.deletedClients[index] ? DELETED_AT : null,
    })),
    (rows) => db.insert(schema.dbTableClient).values(rows),
  );
  await insert(
    world.parts.map((_, index) => ({ id: index + 1, name: `coating ${index}` })),
    (rows) => db.insert(schema.dbTableCoating).values(rows),
  );
  await insert(
    world.parts.map((coating, index) => ({
      id: index + 1,
      description: "part",
      coatingId: coating === "coated" || coating === "removed" ? index + 1 : null,
    })),
    (rows) => db.insert(schema.dbTablePart).values(rows),
  );
  await insert(
    world.sellOrders.map(({ client, deleted }, index) => ({
      id: index + 1,
      clientId: client + 1,
      receptionDate: DELETED_AT,
      deletedAt: deleted ? DELETED_AT : null,
    })),
    (rows) => db.insert(schema.dbTableSellOrder).values(rows),
  );
  await insert(
    world.lines.map(({ sellOrder, deleted, pending }, index) => ({
      id: index + 1,
      sellOrderId: sellOrder + 1,
      description: "line",
      quantity: pending || 1,
      pendingQuantity: pending,
      deletedAt: deleted ? DELETED_AT : null,
    })),
    (rows) => db.insert(schema.dbTableSellOrderLine).values(rows),
  );
  let earlierOrders: Array<TOrderRow> = [];
  await insert(
    world.orders.map(({ line, part, deleted, quantity }, index) => ({
      id: index + 1,
      sellOrderLineId: line === null ? null : line + 1,
      partId: part + 1,
      quantity,
      createdAt: DELETED_AT,
      deletedAt: deleted ? DELETED_AT : null,
    })),
    async (rows) => {
      earlierOrders = await db.insert(schema.dbTableProductionOrder).values(rows).returning();
    },
  );
  // Máquina 1 runs nothing: it made every production, and holds the Órdenes that are only queued
  const machines: Array<typeof schema.dbTableMachine.$inferInsert> = [{ id: 1, name: "idle" }];
  const queue: Array<typeof schema.dbTableMachineProductionOrderQueue.$inferInsert> = [];
  world.orders.forEach(({ running, queued }, index) => {
    for (let machine = 0; machine < running; machine++) {
      const id = machines.length + 1;
      machines.push({ id, name: `machine ${id}`, activeProductionOrderId: index + 1 });
      queue.push({ machineId: id, productionOrderId: index + 1, timestamp: DELETED_AT });
    }
    if (queued) queue.push({ machineId: 1, productionOrderId: index + 1, timestamp: DELETED_AT });
  });
  await insert(machines, (rows) => db.insert(schema.dbTableMachine).values(rows));
  await insert(queue, (rows) => db.insert(schema.dbTableMachineProductionOrderQueue).values(rows));
  await insert(
    world.orders.flatMap(({ produced }, index) =>
      produced.map((quantity) => ({ date: DELETED_AT, machineId: 1, productionOrderId: index + 1, quantity })),
    ),
    (rows) => db.insert(schema.dbTablePartProduction).values(rows),
  );
  const shipments = world.orders.flatMap(({ part, shipments: sent }, index) =>
    sent.map((shipment) => ({ ...shipment, partId: part + 1, productionOrderId: index + 1 })),
  );
  await insert(
    shipments.map(({ partId, productionOrderId, quantity }, index) => ({
      id: index + 1,
      partId,
      productionOrderId,
      quantity,
      sentAt: DELETED_AT,
    })),
    (rows) => db.insert(schema.dbTableTreatmentShipment).values(rows),
  );
  await insert(
    shipments.flatMap(({ receptions }, index) =>
      receptions.map((quantity) => ({ treatmentShipmentId: index + 1, quantity, receivedAt: DELETED_AT })),
    ),
    (rows) => db.insert(schema.dbTableTreatmentReception).values(rows),
  );
  for (const [index, coating] of world.parts.entries()) {
    if (coating === "added") {
      await db.$client.query('UPDATE "part" SET "coatingId" = $1 WHERE "id" = $1', [index + 1]);
    }
    if (coating === "removed") await getCaller(true).coating.delete({ id: index + 1 });
  }
  return earlierOrders;
}

async function readRows() {
  const tables = {
    client: schema.dbTableClient,
    coating: schema.dbTableCoating,
    machine: schema.dbTableMachine,
    machine_production_order_queue: schema.dbTableMachineProductionOrderQueue,
    part: schema.dbTablePart,
    part_production: schema.dbTablePartProduction,
    production_order: schema.dbTableProductionOrder,
    sell_order: schema.dbTableSellOrder,
    sell_order_line: schema.dbTableSellOrderLine,
    treatment_reception: schema.dbTableTreatmentReception,
    treatment_shipment: schema.dbTableTreatmentShipment,
  };
  const entries: Array<[string, Array<object>]> = [];
  for (const [name, table] of Object.entries(tables)) entries.push([name, await db.select().from(table)]);
  synced.rows = Object.fromEntries(entries) as Record<string, Array<object>>;
}

type TQuery = { queryKey: Array<unknown>; query: (q: never) => unknown };

// As the server preloads them: each query's rows, in a DbClient of its own
async function runQueries(queries: Record<string, TQuery>): Promise<Record<string, Array<any>>> {
  const dbClient = new DbClient();
  // Queries with the same key are one live query
  const getKey = (query: TQuery) => JSON.stringify(query.queryKey);
  const unique = new Map(Object.values(queries).map((query) => [getKey(query), query]));
  try {
    await Promise.all([...unique.values()].map(async (query) => dbClient.preloadLiveQuery(query as never)));
    const { liveQueries } = dbClient.dehydrate({ shouldDehydrateCollection: () => false });
    const keys = [...unique.keys()];
    return Object.fromEntries(
      Object.entries(queries).map(([name, query]) => [
        name,
        liveQueries![keys.indexOf(getKey(query))].snapshot!.rows.map(({ value }) => value),
      ]),
    );
  } finally {
    await dbClient.cleanup();
  }
}

type TObserve = (checkpoint: string, value: unknown) => void;
type TOrderRow = typeof schema.dbTableProductionOrder.$inferSelect;

// The server or a live query throwing is an observation no law allows
const driving = (drive: (world: TWorld, observe: TObserve, earlierOrders: Array<TOrderRow>) => Promise<void>) => {
  return async (world: TWorld, observe: TObserve) => {
    try {
      const earlierOrders = await writeWorld(world);
      await readRows();
      await drive(world, observe, earlierOrders);
    } catch (error) {
      observe("error", String(error));
    }
  };
};

const byId = <TValue>(entries: Array<[number, TValue]>) => Object.fromEntries(entries) as Record<number, TValue>;
const getIds = (rows: Array<{ id: number }>) => rows.map(({ id }) => id).sort((a, b) => a - b);

const tableQueries = (filters: Parameters<typeof productionOrderQueries.productionOrderTableQueries>[0]) =>
  productionOrderQueries.productionOrderTableQueries({ ...filters, pagination: null });

// The rows and the count of the table under each filter
function filterQueries(name: string, filters: Array<{ id: string; value: unknown }>) {
  const { productionOrders, count } = tableQueries({ filters: filters as never });
  return { [`rows ${name}`]: productionOrders, [`count ${name}`]: count } as Record<string, TQuery>;
}

const getFilterSets = (world: TWorld): Array<[string, Array<ProductionOrderStatus>]> => [
  ...PRODUCTION_STATUSES.map((status): [string, Array<ProductionOrderStatus>] => [status, [status]]),
  ["several", world.statuses],
];

const readOrders = () => db.select().from(schema.dbTableProductionOrder);

const getServerStatuses = async (rows: Array<TOrderRow>) => {
  return byId(
    await Promise.all(
      rows.map(async (row): Promise<[number, ProductionOrderStatus]> => [
        row.id,
        await dbGetProductionOrderStatus(row),
      ]),
    ),
  );
};

const getScreenStatuses = (rows: Array<any>) =>
  byId(rows.map((row) => [row.id as number, productionOrderQueries.getProductionOrderStatus(row)]));

const filterDriver = driving(async (world, observe) => {
  observe("server", await getServerStatuses(await readOrders()));
  const results = await runQueries(
    Object.assign(
      { table: tableQueries({}).productionOrders as TQuery },
      ...getFilterSets(world).map(([name, statuses]) => filterQueries(name, [{ id: "statuses", value: statuses }])),
      filterQueries("with Artículo", [
        { id: "statuses", value: world.statuses },
        { id: "partId", value: world.filterPart + 1 },
      ]),
      filterQueries("with quantity", [
        { id: "statuses", value: world.statuses },
        { id: "quantity", value: world.filterQuantity },
      ]),
    ),
  );
  observe("screen", getScreenStatuses(results.table));
  for (const [name, rows] of Object.entries(results)) {
    if (name.startsWith("rows ")) observe(name, getIds(rows));
    if (name.startsWith("count ")) observe(name, rows[0]?.count ?? 0);
  }
});

const ruleDriver = driving(async (world, observe, earlierOrders) => {
  observe("server", await getServerStatuses(await readOrders()));
  observe("server from an earlier row", await getServerStatuses(earlierOrders));
  const lineIds = world.lines.map((_, index) => index + 1);
  const results = await runQueries({
    table: tableQueries({}).productionOrders,
    lines: productionOrderQueries.productionOrderStatusesBySellOrderLineIdsQuery(lineIds),
  });
  observe("screen", getScreenStatuses(results.table));
  observe(
    "of its Línea",
    byId(results.lines.map((row) => [row.id as number, productionOrderQueries.getLineProductionOrderStatus(row)])),
  );
  observe(
    "of its Línea, from the table row",
    byId(results.table.map((row) => [row.id as number, productionOrderQueries.getLineProductionOrderStatus(row)])),
  );
});

const sellTableQueries = (
  filters: Array<{ id: string; value: unknown }>,
  sorts?: Array<{ id: string; desc: boolean }>,
) => sellOrderQueries.sellOrderTableQueries({ filters: filters as never, sorts, pagination: null });

const getSellFilters = (world: TWorld) => {
  const name = { id: "clientName", value: CLIENT_NAME_FILTER };
  const several = { id: "statuses", value: world.sellStatuses };
  return [
    ...SELL_STATUSES.map((status) => [status, sellTableQueries([{ id: "statuses", value: [status] }])] as const),
    ["several", sellTableQueries([several])] as const,
    ["several by Cliente", sellTableQueries([several], [{ id: "clientName", desc: false }])] as const,
    ["several of a Cliente", sellTableQueries([name, several])] as const,
    ["of a Cliente", sellTableQueries([name])] as const,
  ];
};

const lineDriver = driving(async (world, observe) => {
  const lineRows = await db.query.dbTableSellOrderLine.findMany({ with: { sellOrder: true } });
  const serverStatuses = await getSellOrderLineStatuses(lineRows);
  observe("server line", byId([...serverStatuses]));
  for (const client of CLIENT_NAMES.keys()) {
    const pendingLines = await getPendingSellOrderLinesByClientId(client + 1);
    observe(`server pending of Cliente ${client}`, getIds(pendingLines));
    // As the route of the pending Líneas report does
    observe(`report line of Cliente ${client}`, byId([...(await getSellOrderLineStatuses(pendingLines))]));
  }
  const queries: Record<string, TQuery> = {
    orders: productionOrderQueries.productionOrderStatusesBySellOrderLineIdsQuery(
      world.lines.map((_, index) => index + 1),
    ),
    table: sellTableQueries([]).sellOrders,
  };
  for (const client of CLIENT_NAMES.keys()) {
    queries[`pending ${client}`] = sellOrderLineQueries.pendingSellOrderLinesQuery(client + 1);
  }
  for (const index of world.sellOrders.keys()) {
    queries[`page ${index}`] = sellOrderQueries.sellOrderByIdQuery(index + 1);
  }
  for (const [name, { sellOrders, count }] of getSellFilters(world)) {
    queries[`rows ${name}`] = sellOrders;
    queries[`count ${name}`] = count;
  }
  const results = await runQueries(queries);

  const pageLines: Array<[number, SellOrderLineStatus]> = [];
  const pageSellStatuses: Array<[number, SellOrderStatus | undefined]> = [];
  for (const index of world.sellOrders.keys()) {
    const sellOrder = results[`page ${index}`][0];
    pageSellStatuses.push([index + 1, getSellOrderStatus(sellOrder)]);
    for (const sellOrderLine of sellOrder.sellOrderLines) {
      const productionOrderStatuses = results.orders
        .filter((row) => row.sellOrderLineId === sellOrderLine.id)
        .map(productionOrderQueries.getLineProductionOrderStatus);
      pageLines.push([
        sellOrderLine.id,
        computeSellOrderLineStatus({ productionOrderStatuses, sellOrder, sellOrderLine }),
      ]);
    }
  }
  // The form asks for the status while its Pedido is still loading
  observe("no Pedido yet", getSellOrderStatus(undefined) ?? "none");
  observe("page line", byId(pageLines));
  observe("page Pedido", byId(pageSellStatuses));
  observe("table Pedido", byId(results.table.map((row) => [row.id as number, getSellOrderStatus(row)])));
  for (const client of CLIENT_NAMES.keys()) {
    const rows = results[`pending ${client}`];
    observe(`live pending of Cliente ${client}`, getIds(rows));
    observe(
      `pending line of Cliente ${client}`,
      byId(
        rows.map((line) => [
          line.id as number,
          computeSellOrderLineStatus({
            productionOrderStatuses: line.productionOrders.map(productionOrderQueries.getLineProductionOrderStatus),
            sellOrder: line.sellOrder,
            sellOrderLine: line,
          }),
        ]),
      ),
    );
  }
  for (const [name] of getSellFilters(world)) {
    observe(`rows ${name}`, getIds(results[`rows ${name}`]));
    observe(`count ${name}`, results[`count ${name}`][0]?.count ?? 0);
  }
});

// ---- The checks ----

const getValues = (observations: ReadonlyArray<Observation>) =>
  new Map(observations.map(({ checkpoint, value }) => [checkpoint, value]));

// The first difference, or the pass
function judge(
  law: string,
  observations: ReadonlyArray<Observation>,
  comparisons: (values: Map<string, unknown>) => Array<[string, unknown, unknown]>,
): Verdict {
  const values = getValues(observations);
  if (values.has("error")) return violation("error", `production threw: ${String(values.get("error"))}`, law);
  for (const [checkpoint, actual, expected] of comparisons(values)) {
    const verdict = differs(checkpoint, law, actual, expected, `${checkpoint}: not what the law says`);
    if (verdict) return verdict;
  }
  return pass;
}

const ids = (length: number, keep: (index: number) => boolean) =>
  Array.from({ length }, (_, index) => index).flatMap((index) => (keep(index) ? [index + 1] : []));

const ONE_STATUS_LAW = "one status";
const RULE_LAW = "the rule";
const URGENT_LAW = "most urgent";
const PURE_RULE_LAW = "the rule in the function";

// Changes one observation of the trace
const corrupting = (checkpoint: string, change: (value: never) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((observation) =>
    observation.checkpoint === checkpoint ? { ...observation, value: change(observation.value as never) } : observation,
  );

const APPROVAL = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T6): ";

// ---- One status ----

// The filters against what the server and the screen's function say, with no model in between
function checkFilters(world: TWorld, observations: ReadonlyArray<Observation>): Verdict {
  return judge(ONE_STATUS_LAW, observations, (values) => {
    const server = values.get("server") as Record<number, ProductionOrderStatus>;
    const screen = values.get("screen") as Record<number, ProductionOrderStatus>;
    const all = ids(world.orders.length, () => true);
    const rows = (name: string) => values.get(`rows ${name}`) as Array<number>;
    const matching = (statuses: Array<ProductionOrderStatus>, keep: (order: TOrder) => boolean = () => true) =>
      all.filter((id) => statuses.includes(server[id]) && keep(world.orders[id - 1]));
    const names = [...getFilterSets(world).map(([name]) => name), "with Artículo", "with quantity"];
    return [
      ...all.map((id): [string, unknown, unknown] => [
        `filters that include Orden ${id}, against the server`,
        PRODUCTION_STATUSES.filter((status) => rows(status).includes(id)),
        [server[id]],
      ]),
      ...all.map((id): [string, unknown, unknown] => [`screen status of Orden ${id}`, screen[id], server[id]]),
      ...getFilterSets(world).map(([name, statuses]): [string, unknown, unknown] => [
        `rows ${name}`,
        rows(name),
        matching(statuses),
      ]),
      ["rows with Artículo", rows("with Artículo"), matching(world.statuses, (each) => each.part === world.filterPart)],
      [
        "rows with quantity",
        rows("with quantity"),
        matching(world.statuses, (each) => each.quantity === world.filterQuantity),
      ],
      ...names.map((name): [string, unknown, unknown] => [
        `count ${name}`,
        values.get(`count ${name}`),
        rows(name).length,
      ]),
    ];
  });
}

const oneStatusAuthority =
  APPROVAL +
  "for every Orden de producción, exactly one status filter includes it, and it is the status the function and the " +
  "server give.";

oracleProperty({
  id: "production-order-one-status",
  law: {
    statement:
      "For every Orden de producción, exactly one status filter includes it, and it is the status the screen's function " +
      "and the server give; a filter of several statuses keeps the union, also with the Artículo or quantity filter, " +
      "and each count is the number of rows.",
    authority:
      oneStatusAuthority +
      ' src/queries/production-order.ts: "the statuses, which need the produced quantities of ' +
      'buildFilteredProductionOrders".',
    limits:
      "Deleted Máquinas run nothing here. Pagination and the other filters of the table are not claimed. Writes at the " +
      "same time are not run.",
  },
  owns: [
    "src/lib/production-order.ts#computeProductionOrderStatus",
    "src/db/functions/production-order.ts#dbGetProductionOrderStatus",
    "src/queries/production-order.ts#getProductionOrderStatus",
    "src/queries/production-order.ts#treatmentQuantityFields",
    "src/queries/production-order.ts#buildFilteredProductionOrders",
  ],
  histories: worlds(ORDER_STATES, everyOrder, EVERY_ORDER),
  resolve,
  model: () => undefined,
  reached: getOrderStates,
  driver: filterDriver,
  check: (world, observations) => checkFilters(world, observations),
  calibrations: [
    {
      name: "a second filter includes the running Orden",
      law: ONE_STATUS_LAW,
      history: { constructed: SMALL },
      corrupt: corrupting(`rows ${ProductionOrderStatus.Deleted}`, (rows: Array<number>) => [1, ...rows]),
    },
    {
      name: "a second filter includes the deleted Orden",
      law: ONE_STATUS_LAW,
      history: { constructed: SMALL },
      corrupt: corrupting(`rows ${ProductionOrderStatus.Pending}`, (rows: Array<number>) => [...rows, 2]),
    },
  ],
});

// ---- The rule ----

oracleProperty({
  id: "production-order-status-rule",
  law: {
    statement:
      "For every Orden, status follows: deleted (own, Línea, Pedido, in that order); else not produced, in production " +
      "or pending; else in treatment, pending treatment or completed. The server, the table and the Línea's screens " +
      "give it, the last without the Línea's and Pedido's deletions, which the Línea checks first. The server gives it " +
      "also from the row read before the Orden's productions and shipments were written.",
    authority:
      APPROVAL +
      'the rule above. src/lib/production-order.ts: "Without a quantity there is no target to reach, so it is done ' +
      'once a machine finishes it having produced something". src/db/functions/production-order.ts: "Read again, as a ' +
      'caller may pass the row from before its own writes moved the totals".',
    limits:
      "Deleted Máquinas run nothing here, and no shipment has more received than sent. The earlier row has the current " +
      "deletion, quantity, Línea and Artículo of the Orden.",
  },
  owns: [
    "src/lib/production-order.ts#computeProductionOrderStatus",
    "src/db/functions/production-order.ts#dbGetProductionOrderStatus",
    "src/queries/production-order.ts#getProductionOrderStatus",
    "src/queries/production-order.ts#productionOrderStatusFields",
    "src/queries/production-order.ts#treatmentQuantityFields",
    "src/queries/production-order.ts#getLineProductionOrderStatus",
    "src/queries/production-order.ts#productionOrderStatusesBySellOrderLineIdsQuery",
  ],
  histories: worlds(ORDER_STATES, everyOrder, EVERY_ORDER),
  resolve,
  model: (world) => ({
    own: byId(world.orders.map((each, index) => [index + 1, getExpectedProductionStatus(world, each)])),
    withoutLine: byId(world.orders.map((each, index) => [index + 1, getExpectedProductionStatus(world, each, false)])),
    ofLine: byId(
      world.orders.flatMap((each, index): Array<[number, ProductionOrderStatus]> =>
        each.line === null ? [] : [[index + 1, getExpectedProductionStatus(world, each, false)]],
      ),
    ),
  }),
  reached: getOrderStates,
  driver: ruleDriver,
  check: (world, observations, expected) =>
    judge(RULE_LAW, observations, (values) =>
      (
        [
          ["server", expected.own],
          ["server from an earlier row", expected.own],
          ["screen", expected.own],
          ["of its Línea", expected.ofLine],
          ["of its Línea, from the table row", expected.withoutLine],
        ] as const
      ).map(([checkpoint, statuses]) => [checkpoint, values.get(checkpoint), statuses]),
    ),
  calibrations: [
    {
      name: "a server status that ignores the deletion",
      law: RULE_LAW,
      history: { constructed: SMALL },
      corrupt: corrupting("server", (statuses: Record<number, ProductionOrderStatus>) => ({
        ...statuses,
        1: ProductionOrderStatus.Deleted,
      })),
    },
  ],
});

// The function alone, over every combination of its inputs: the deletions the database cannot hold apart, such as a
// Línea without its Pedido, and quantities around each boundary
const DELETION = [null, new Date(0)];
const QUANTITIES = [0, 1, 2, 3];
const inputs = DELETION.flatMap((deletedAt) =>
  [
    null,
    { deletedAt: null },
    ...DELETION.flatMap((line) => [
      { deletedAt: line, sellOrder: null },
      ...DELETION.map((sellOrder) => ({ deletedAt: line, sellOrder: { deletedAt: sellOrder } })),
    ]),
  ].flatMap((sellOrderLine) =>
    [null, 1, 2].flatMap((quantity) =>
      QUANTITIES.flatMap((producedQuantity) =>
        [false, true].flatMap((isActiveOnMachine) =>
          [false, true].flatMap((needsTreatment) =>
            QUANTITIES.flatMap((sentQuantity) =>
              QUANTITIES.filter((received) => received <= sentQuantity).map((receivedQuantity) => ({
                deletedAt,
                sellOrderLine,
                quantity,
                producedQuantity,
                isActiveOnMachine,
                needsTreatment,
                sentQuantity,
                receivedQuantity,
              })),
            ),
          ),
        ),
      ),
    ),
  ),
);
type TInput = (typeof inputs)[number];

// The same rule, read from one Orden's inputs
function getExpectedFromInput(input: TInput): { status: ProductionOrderStatus; finished: boolean } {
  const line = input.sellOrderLine;
  const world: TWorld = {
    ...emptyWorld(),
    parts: [input.needsTreatment ? "coated" : "never"],
    sellOrders: [{ client: 0, deleted: line !== null && "sellOrder" in line && line.sellOrder?.deletedAt != null }],
    lines: [{ sellOrder: 0, deleted: line?.deletedAt != null, pending: 1 }],
  };
  const status = getExpectedProductionStatus(
    world,
    order({
      line: line === null ? null : 0,
      deleted: input.deletedAt !== null,
      quantity: input.quantity,
      produced: [input.producedQuantity],
      running: Number(input.isActiveOnMachine),
      shipments: [
        { quantity: input.receivedQuantity, receptions: [input.receivedQuantity] },
        { quantity: input.sentQuantity - input.receivedQuantity, receptions: [] },
      ],
    }),
  );
  const finished = (
    [
      ProductionOrderStatus.PendingTreatment,
      ProductionOrderStatus.InTreatment,
      ProductionOrderStatus.Completed,
    ] as Array<ProductionOrderStatus>
  ).includes(status);
  return { status, finished };
}

oracleProperty({
  id: "production-order-status-function",
  law: {
    statement:
      "For every Orden, status follows: deleted (own, Línea, Pedido, in that order); else not produced, in production " +
      "or pending; else in treatment, pending treatment or completed; its production is finished exactly in the last " +
      "three.",
    authority:
      APPROVAL +
      'the rule above. src/tests/e2e/production-order-status-lib.test.ts: "isProductionFinished is true once the ' +
      'machines are done with it".',
    limits: "Quantities from 0 to 3, and no more received than sent.",
  },
  owns: [
    "src/lib/production-order.ts#computeProductionOrderStatus",
    "src/lib/production-order.ts#isProductionFinished",
  ],
  histories: { enumerated: [0] },
  model: () => inputs.map(getExpectedFromInput),
  driver: (_history, observe) => {
    observe(
      "function",
      inputs.map((input) => {
        try {
          const status = computeProductionOrderStatus(input);
          return { status, finished: isProductionFinished(status) };
        } catch (error) {
          return { status: String(error), finished: false };
        }
      }),
    );
  },
  check: (_history, observations, expected) =>
    judge(PURE_RULE_LAW, observations, (values) =>
      (values.get("function") as typeof expected).map((actual, index) => [
        `input ${JSON.stringify(inputs[index])}`,
        actual,
        expected[index],
      ]),
    ),
  calibrations: [
    {
      name: "a finished Orden counted as not finished",
      law: PURE_RULE_LAW,
      history: { enumerated: 0 },
      corrupt: corrupting("function", (results: Array<{ status: ProductionOrderStatus; finished: boolean }>) =>
        results.map((result) => ({ ...result, finished: false })),
      ),
    },
  ],
});

// ---- Most urgent ----

oracleProperty({
  id: "sell-order-status-most-urgent",
  law: {
    statement:
      "For every Línea, the status is deleted, else of a deleted Pedido, else completed when nothing is pending, else " +
      "the one of its most urgent Orden that is not deleted, else pending, and the pending lists hold exactly the Líneas " +
      "neither deleted nor completed. For every Pedido, it is deleted, else its Cliente is, else completed when it has " +
      "Líneas not deleted and none has parts pending, else pending, and exactly the filter of that status keeps it.",
    authority:
      APPROVAL +
      "for every Línea, the status is the one of its most urgent live Órdenes; 0 pending completes it. The Pedido " +
      "follows its pending Líneas, not its Órdenes (Jaime Resano, 2026-12-21: T6.3 of the plan says so now). " +
      'src/lib/sell-order-line.ts: "The production comes first, and the parts out in the treatment before the ones ' +
      'still to send [...] The deleted Órdenes de producción are left out". For a deleted Pedido and a deleted Cliente, ' +
      "in that order: src/tests/utils/db-readers.ts and src/tests/e2e/maintenance/client.test.ts. A Pedido without " +
      "Líneas is pending: decision by Jaime Resano (GitHub Jaime02), 2026-12-14.",
    limits:
      "The pending Líneas page and the Pedido page compose the status in components, and the pending Líneas report in " +
      "its route, which the driver repeats. The other filters of the Pedidos table and its pagination are not claimed.",
  },
  owns: [
    "src/lib/sell-order-line.ts#computeSellOrderLineStatus",
    "src/db/functions/sell-order-line.ts#getSellOrderLineStatuses",
    "src/db/functions/sell-order-line.ts#getPendingSellOrderLinesByClientId",
    "src/queries/production-order.ts#getLineProductionOrderStatus",
    "src/queries/production-order.ts#productionOrderStatusesBySellOrderLineIdsQuery",
    "src/queries/sell-order-line.ts#pendingSellOrderLinesQuery",
    "src/queries/sell-order.ts#buildFilteredSellOrders",
    "src/form/hooks/use-sell-order.tsx#getSellOrderStatus",
  ],
  histories: worlds(LINE_STATES, everyLine, EVERY_LINE),
  resolve,
  model: (world) => {
    const lines = world.lines.map((_, index) => getExpectedLineStatus(world, index));
    const sellOrders = world.sellOrders.map((_, index) => getExpectedSellStatus(world, index));
    const toDeliver = (client: number) =>
      ids(
        lines.length,
        (index) => isToDeliver(lines[index]) && world.sellOrders[world.lines[index].sellOrder].client === client,
      );
    return { lines, sellOrders, toDeliver: CLIENT_NAMES.map((_, client) => toDeliver(client)) };
  },
  reached: getLineStates,
  driver: lineDriver,
  check: (world, observations, expected) =>
    judge(URGENT_LAW, observations, (values) => {
      const lines = byId(expected.lines.map((status, index) => [index + 1, status]));
      const sellOrders = byId(expected.sellOrders.map((status, index) => [index + 1, status]));
      const ofCliente = (index: number) => CLIENT_NAMES[world.sellOrders[index].client].includes(CLIENT_NAME_FILTER);
      const hasStatus = (statuses: Array<SellOrderStatus>) => (index: number) =>
        statuses.includes(expected.sellOrders[index]);
      const filtered: Record<string, (index: number) => boolean> = {
        ...Object.fromEntries(SELL_STATUSES.map((status) => [status, hasStatus([status])])),
        several: hasStatus(world.sellStatuses),
        "several by Cliente": hasStatus(world.sellStatuses),
        "several of a Cliente": (index) => hasStatus(world.sellStatuses)(index) && ofCliente(index),
        "of a Cliente": ofCliente,
      };
      return [
        ["no Pedido yet", values.get("no Pedido yet"), "none"],
        ["server line", values.get("server line"), lines],
        ["page line", values.get("page line"), lines],
        ["page Pedido", values.get("page Pedido"), sellOrders],
        ["table Pedido", values.get("table Pedido"), sellOrders],
        ...CLIENT_NAMES.flatMap((_, client): Array<[string, unknown, unknown]> => {
          const toDeliver = expected.toDeliver[client];
          return [
            [`server pending of Cliente ${client}`, values.get(`server pending of Cliente ${client}`), toDeliver],
            [`live pending of Cliente ${client}`, values.get(`live pending of Cliente ${client}`), toDeliver],
            ...["pending line", "report line"].map((name): [string, unknown, unknown] => [
              `${name} of Cliente ${client}`,
              values.get(`${name} of Cliente ${client}`),
              byId(toDeliver.map((id) => [id, lines[id]])),
            ]),
          ];
        }),
        ...Object.entries(filtered).flatMap(([name, keep]): Array<[string, unknown, unknown]> => {
          const kept = ids(world.sellOrders.length, keep);
          return [
            [`rows ${name}`, values.get(`rows ${name}`), kept],
            [`count ${name}`, values.get(`count ${name}`), kept.length],
          ];
        }),
      ];
    }),
  calibrations: [
    {
      name: "a Línea shown with a less urgent status",
      law: URGENT_LAW,
      history: { constructed: SMALL },
      corrupt: corrupting("server line", (statuses: Record<number, SellOrderLineStatus>) => ({
        ...statuses,
        1: SellOrderLineStatus.ProductionPending,
      })),
    },
  ],
});

// ---- One status, with a deleted Máquina ----

// A deleted Máquina takes no work: the Orden can be neither queued nor started on it, and its status stays one
const DELETED_MACHINE_RUNS = "a deleted Máquina is given an Orden";
const ACCEPTED = "accepted";
const getOutcome = async (call: Promise<unknown>) =>
  call.then(
    () => ACCEPTED,
    (error: unknown) => (error as Error).message,
  );
interface TDeletedMachine {
  run: boolean;
  running: boolean;
}

const deletedMachineDriver = async (world: TDeletedMachine, observe: TObserve) => {
  const single: TWorld = { ...emptyWorld(), parts: ["never"], orders: [order({ running: Number(world.running) })] };
  try {
    await writeWorld(single);
    const caller = getCaller(true);
    // writeWorld makes Máquina 1 the idle one, so the Máquina that runs the Orden is the second
    const machineId = world.running ? 2 : 1;
    await caller.machine.delete({ id: machineId });
    if (world.run) {
      const assignment = { machineId, productionOrderId: 1 };
      observe("queued", await getOutcome(caller.machineProductionOrderQueue.create(assignment)));
      observe("started", await getOutcome(caller.machine.updateActiveProductionOrder(assignment)));
    }
    await readRows();
    observe("server", await getServerStatuses(await readOrders()));
    const results = await runQueries(
      Object.assign(
        { table: tableQueries({}).productionOrders as TQuery },
        ...PRODUCTION_STATUSES.map((status) => filterQueries(status, [{ id: "statuses", value: [status] }])),
      ),
    );
    observe("screen", getScreenStatuses(results.table));
    for (const status of PRODUCTION_STATUSES) observe(`rows ${status}`, getIds(results[`rows ${status}`]));
  } catch (error) {
    observe("error", String(error));
  }
};

oracleProperty({
  id: "production-order-one-status-deleted-machine",
  law: {
    statement:
      "For every Orden de producción, exactly one status filter includes it, and it is the status the screen's function " +
      "and the server give, also after a Máquina was deleted. A deleted Máquina takes no Orden: queueing and starting " +
      "are refused.",
    authority: `${oneStatusAuthority} A deleted Máquina takes no work: decided by Jaime Resano (GitHub Jaime02), 2026-12-14.`,
    limits:
      "The screens do not offer a deleted Máquina, so this is reached from a screen opened before the deletion or " +
      "through the router. An add and a deletion at the same time are not run. The status that a running Máquina's " +
      "Orden takes from its deletion is only judged to agree across the screens.",
  },
  owns: ["src/queries/production-order.ts#getProductionOrderStatus"],
  histories: {
    arbitrary: fc.record({ run: fc.boolean(), running: fc.boolean() }),
    states: [DELETED_MACHINE_RUNS],
    runs: 2,
    bases: 1,
    fixedSeeds: [20261213],
    constructed: [
      {
        name: "give a deleted Máquina an Orden",
        enters: [DELETED_MACHINE_RUNS],
        build: (): TDeletedMachine => ({ run: true, running: false }),
      },
      { name: "delete an idle Máquina", enters: [], build: (): TDeletedMachine => ({ run: false, running: false }) },
      { name: "delete a running Máquina", enters: [], build: (): TDeletedMachine => ({ run: false, running: true }) },
    ],
  },
  model: () => undefined,
  reached: (world) => (world.run ? [DELETED_MACHINE_RUNS] : []),
  driver: deletedMachineDriver,
  check: (world, observations) =>
    judge(ONE_STATUS_LAW, observations, (values) => {
      const server = (values.get("server") as Record<number, ProductionOrderStatus>)[1];
      const refusals: Array<[string, unknown, unknown]> = world.run
        ? [
            ["queueing on a deleted Máquina", values.get("queued"), MACHINE_DELETED_MESSAGE],
            ["starting on a deleted Máquina is accepted", values.get("started") === ACCEPTED, false],
          ]
        : [];
      return [
        ...refusals,
        [
          "filters that include the Orden, against the server",
          PRODUCTION_STATUSES.filter((status) => (values.get(`rows ${status}`) as Array<number>).includes(1)),
          [server],
        ],
        ["screen status", (values.get("screen") as Record<number, ProductionOrderStatus>)[1], server],
      ];
    }),
  calibrations: [
    {
      name: "a deleted Máquina accepting the Orden",
      law: ONE_STATUS_LAW,
      history: { constructed: "give a deleted Máquina an Orden" },
      corrupt: corrupting("queued", () => ACCEPTED),
    },
    {
      name: "a filter that drops the Orden",
      law: ONE_STATUS_LAW,
      history: { constructed: "delete an idle Máquina" },
      corrupt: corrupting(`rows ${ProductionOrderStatus.Pending}`, () => []),
    },
  ],
});
