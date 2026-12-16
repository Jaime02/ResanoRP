/*
This oracle owns the Tratamiento: what src/trpc/treatment.ts lets a send, a reception and their deletions write, checked
on the shipments and receptions after every request to the real router, over a real Postgres.

```ts
treatment.receive([{ treatmentShipmentId, quantity: 2 }]) // → never more than was sent, also twice at once
treatment.deleteShipment({ id }) // → the shipment stays while it has a reception
treatment.send([{ productionOrderId, quantity: 1 }]) // → nothing when the Artículo has no Tratamiento or is deleted
treatment.send([sendable, notSendable]) // → writes no shipment at all
```

Why is receiving 2 and 2 of 3 wrong when each is within what is out? What is still out is read once per request, before
it writes any reception, so a batch that names a shipment twice, or a second request at once, passes the same check.

The sent quantity of a shipment is fixed when it is sent, and what was received is the sum of its receptions. A send
writes shipments: one per Orden of a batch, or one of an Artículo without an Orden. An Orden is deleted when it, its
Línea or its Pedido is.

Received within sent: for every shipment, over any sequence of receptions and deletions, what was received never exceeds
what was sent. A received shipment stays: for every shipment with a reception, no request deletes it. Sent with a
Tratamiento and alive: for every shipment a send writes, its Artículo has a Tratamiento, and its Orden is not deleted,
or without an Orden its Artículo is not deleted. All or nothing: for every send, an accepted one writes one shipment for
each item asked, of the Artículo of its Orden, and a refused one writes none. No deleted Artículo: for every shipment a
send of an Orden writes, its Artículo is not deleted.

Each law is a relation between the rows before and after a request, so it holds whatever the server answers where the law
leaves it free. The histories send, receive and delete with any quantity and with ids of rows that are not there, take
the Tratamiento away with parts out, and delete and restore Órdenes, Líneas, Pedidos and Artículos, which are written
straight to the database as they are only the state a request meets. Requests sent at once run from an enumerated list,
and only whether the law still holds is observed, as either may win.

Limits: the laws leave open whether a request that keeps them is accepted, but a reception of exactly the rest is, the message of a refusal except the one a
shipment with receptions gets, how much of an Orden may be sent, whether a batch may name an Orden twice, and what a refused reception batch or deletion writes. A send
at once with a deletion is not run: no deletion reads the shipments, so its end is the same as that of the send first.
*/
import { isDeepStrictEqual } from "node:util";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import fc from "fast-check";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { SHIPMENT_WITH_RECEPTIONS_MESSAGE } = await import("@/messages/treatment");

// Ids from 1. Artículo 2 starts without Tratamiento
const PART_COATED = [true, false, true];
const ORDERS = [
  { partId: 1, sellOrderLineId: null },
  { partId: 3, sellOrderLineId: 1 },
  { partId: 1, sellOrderLineId: 2 },
  { partId: 2, sellOrderLineId: null },
];
const NO_SUCH_ID = 99;
const DATE = new Date("2026-01-01T00:00:00Z");

type TTarget = "order" | "line" | "sellOrder" | "part";
interface TSendItem {
  order: number;
  quantity: number;
}
type TQuantity = number | "rest" | "over";
type TAction =
  | { kind: "send"; items: Array<TSendItem> }
  | { kind: "sendPart"; part: number; quantity: number }
  | { kind: "receive"; items: Array<{ shipment: number; quantity: TQuantity }> }
  | { kind: "deleteShipment"; shipment: number }
  | { kind: "deleteReception"; reception: number }
  | { kind: "setCoating"; part: number; coated: boolean }
  | { kind: "setDeleted"; target: TTarget; id: number; deleted: boolean };

// The action with its positions and quantities made into the rows they name
type TRequest =
  | Extract<TAction, { kind: "send" | "sendPart" | "setCoating" | "setDeleted" }>
  | { kind: "receive"; items: Array<TSendReception> }
  | { kind: "deleteShipment"; shipment: number }
  | { kind: "deleteReception"; reception: number };

interface TSendReception {
  shipment: number;
  quantity: number;
}
interface TShipment {
  id: number;
  part: number;
  order: number | null;
  quantity: number;
  receptions: Array<{ id: number; quantity: number }>;
}
interface TState {
  parts: Array<{ id: number; coated: boolean; deleted: boolean }>;
  orders: Array<{ id: number; part: number; deleted: boolean }>;
  shipments: Array<TShipment>;
}
interface TRefusal {
  code: string;
  message: string;
}
interface TStep {
  request: TRequest;
  accepted: boolean;
  refusal: TRefusal | null;
  // The ids and quantities of the rows the router returned, or null when it returned none
  returned: Array<{ id: number; quantity: number }> | null;
  state: TState;
}

// ---- The driver ----

const getReceived = ({ receptions }: TShipment) => receptions.reduce((sum, { quantity }) => sum + quantity, 0);

// A position past the last row names a row that is not there
const pickId = (rows: Array<{ id: number }>, position: number) => rows[position % (rows.length + 1)]?.id ?? NO_SUCH_ID;

function toRequest(state: TState, action: TAction): TRequest {
  switch (action.kind) {
    case "receive":
      return {
        kind: "receive",
        items: action.items.map(({ shipment, quantity }) => {
          const id = pickId(state.shipments, shipment);
          const row = state.shipments.find((each) => each.id === id);
          const rest = row ? row.quantity - getReceived(row) : 1;
          return {
            shipment: id,
            quantity: quantity === "rest" ? rest : quantity === "over" ? rest + 1 : quantity,
          };
        }),
      };
    case "deleteShipment":
      return { kind: "deleteShipment", shipment: pickId(state.shipments, action.shipment) };
    case "deleteReception":
      return {
        kind: "deleteReception",
        reception: pickId(
          state.shipments.flatMap(({ receptions }) => receptions),
          action.reception,
        ),
      };
    default:
      return action;
  }
}

async function send(request: TRequest) {
  const { treatment } = getCaller(false);
  switch (request.kind) {
    case "send":
      return treatment.send(request.items.map(({ order, quantity }) => ({ productionOrderId: order, quantity })));
    case "sendPart":
      return treatment.sendPart({ partId: request.part, quantity: request.quantity });
    case "receive":
      return treatment.receive(
        request.items.map(({ shipment, quantity }) => ({ treatmentShipmentId: shipment, quantity })),
      );
    case "deleteShipment":
      return treatment.deleteShipment({ id: request.shipment });
    case "deleteReception":
      return treatment.deleteReception({ id: request.reception });
    case "setCoating":
      return db
        .update(schema.dbTablePart)
        .set({ coatingId: request.coated ? 1 : null })
        .where(eq(schema.dbTablePart.id, request.part));
    case "setDeleted": {
      const table = {
        order: schema.dbTableProductionOrder,
        line: schema.dbTableSellOrderLine,
        sellOrder: schema.dbTableSellOrder,
        part: schema.dbTablePart,
      }[request.target];
      return db
        .update(table)
        .set({ deletedAt: request.deleted ? DATE : null })
        .where(eq(table.id, request.id));
    }
  }
}

// The refusal the router gave a request, or null when it took it. A refusal is a TRPCError, and anything else is a fault of the driver
async function refusalOf(request: Promise<unknown>): Promise<TRefusal | null> {
  try {
    await request;
    return null;
  } catch (error) {
    if (!(error instanceof TRPCError)) throw error;
    return { code: error.code, message: error.message };
  }
}

async function accepts(request: Promise<unknown>) {
  return (await refusalOf(request)) === null;
}

async function outcomeOf(request: Promise<unknown>): Promise<{ refusal: TRefusal | null; value: unknown }> {
  try {
    return { refusal: null, value: await request };
  } catch (error) {
    if (!(error instanceof TRPCError)) throw error;
    return { refusal: { code: error.code, message: error.message }, value: null };
  }
}

// The rows of the item a router returns, as their ids and quantities
function returnedRows(value: unknown): Array<{ id: number; quantity: number }> | null {
  if (typeof value !== "object" || value === null || !("item" in value)) return null;
  const item = value.item as Record<string, unknown>;
  const values = Object.values(item);
  const rows = values.some(Array.isArray) ? values.flat() : [item];
  return rows.map((row) => {
    const { id, quantity } = row as { id: number; quantity: number };
    return { id, quantity };
  });
}

async function readState(): Promise<TState> {
  const parts = await db.query.dbTablePart.findMany({ orderBy: { id: "asc" } });
  const orders = await db.query.dbTableProductionOrder.findMany({ orderBy: { id: "asc" } });
  const lines = await db.query.dbTableSellOrderLine.findMany();
  const sellOrders = await db.query.dbTableSellOrder.findMany();
  const shipments = await db.query.dbTableTreatmentShipment.findMany({ orderBy: { id: "asc" } });
  const receptions = await db.query.dbTableTreatmentReception.findMany({ orderBy: { id: "asc" } });
  return {
    parts: parts.map(({ id, coatingId, deletedAt }) => ({
      id,
      coated: coatingId !== null,
      deleted: deletedAt !== null,
    })),
    orders: orders.map(({ id, partId, deletedAt, sellOrderLineId }) => {
      const line = lines.find((each) => each.id === sellOrderLineId);
      const sellOrder = sellOrders.find((each) => each.id === line?.sellOrderId);
      return {
        id,
        part: partId,
        deleted: [deletedAt, line?.deletedAt, sellOrder?.deletedAt].some((date) => date != null),
      };
    }),
    shipments: shipments.map((shipment) => ({
      id: shipment.id,
      part: shipment.partId,
      order: shipment.productionOrderId,
      quantity: shipment.quantity,
      receptions: receptions
        .filter(({ treatmentShipmentId }) => treatmentShipmentId === shipment.id)
        .map(({ id, quantity }) => ({ id, quantity })),
    })),
  };
}

async function createWorld() {
  await resetDatabase();
  await db.insert(schema.dbTableCoating).values({ name: "a" });
  await db
    .insert(schema.dbTablePart)
    .values(PART_COATED.map((coated) => ({ description: "a", coatingId: coated ? 1 : null })));
  await db
    .insert(schema.dbTableClient)
    .values({ address: "a", city: "a", legalName: "a", name: "a", postalCode: "a", taxId: "a" });
  await db.insert(schema.dbTableSellOrder).values([1, 2].map(() => ({ clientId: 1, receptionDate: DATE })));
  await db
    .insert(schema.dbTableSellOrderLine)
    .values([1, 2].map((sellOrderId) => ({ sellOrderId, description: "a", quantity: 1, pendingQuantity: 1 })));
  await db.insert(schema.dbTableProductionOrder).values(ORDERS.map((order) => ({ ...order, createdAt: DATE })));
}

async function driver(actions: Array<TAction>, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld();
  let state = await readState();
  for (const [index, action] of actions.entries()) {
    const request = toRequest(state, action);
    const { refusal, value } = await outcomeOf(send(request));
    state = await readState();
    observe(`after action ${index + 1} (${action.kind})`, {
      request,
      accepted: refusal === null,
      refusal,
      returned: refusal === null ? returnedRows(value) : null,
      state,
    } satisfies TStep);
  }
}

// ---- The laws, each a relation between the rows before and after a request ----

const getSteps = (observations: ReadonlyArray<Observation>) =>
  observations.map(({ checkpoint, value }, index) => ({
    ...(value as TStep),
    checkpoint,
    // Nothing is out before the first request, which no law needs more than
    before: index === 0 ? undefined : (observations[index - 1].value as TStep).state,
  }));
type TJudged = ReturnType<typeof getSteps>[number];

// The Órdenes and Artículos only change between sends, so a send reads them as they are after it
const getPart = (state: TState, id: number) => state.parts.find((part) => part.id === id)!;
const getOrder = (state: TState, id: number) => state.orders.find((order) => order.id === id);
const getNewShipments = ({ before, state }: TJudged) =>
  state.shipments.filter(({ id }) => before === undefined || !before.shipments.some((shipment) => shipment.id === id));

function receivedWithinSent({ state }: TJudged) {
  const shipment = state.shipments.find((each) => getReceived(each) > each.quantity);
  return shipment ? `shipment ${shipment.id} of ${shipment.quantity} has ${getReceived(shipment)} received` : null;
}

function receivedShipmentStays({ before, request, refusal, state }: TJudged) {
  const gone = before?.shipments.find(
    ({ id, receptions }) => receptions.length > 0 && !state.shipments.some((shipment) => shipment.id === id),
  );
  if (gone) return `shipment ${gone.id} was deleted with receptions`;
  const kept =
    request.kind === "deleteShipment" ? before?.shipments.find(({ id }) => id === request.shipment) : undefined;
  const explained = refusal?.code === "BAD_REQUEST" && refusal.message === SHIPMENT_WITH_RECEPTIONS_MESSAGE;
  return kept !== undefined && kept.receptions.length > 0 && !explained
    ? `the deletion of shipment ${kept.id}, which has receptions, was not refused with its explanation`
    : null;
}

function sentCoatedAndAlive(step: TJudged) {
  for (const shipment of getNewShipments(step)) {
    const part = getPart(step.state, shipment.part);
    if (!part.coated) return `shipment ${shipment.id} sends the Artículo ${part.id}, which has no Tratamiento`;
    if (shipment.order === null) {
      if (part.deleted) return `shipment ${shipment.id} sends the deleted Artículo ${part.id}`;
    } else if (getOrder(step.state, shipment.order)!.deleted) {
      return `shipment ${shipment.id} sends the deleted Orden ${shipment.order}`;
    }
  }
  return null;
}

function allOrNothing(step: TJudged) {
  const { request, accepted, state } = step;
  if (request.kind !== "send" && request.kind !== "sendPart") return null;
  const asked =
    request.kind === "sendPart"
      ? [{ order: null, part: request.part, quantity: request.quantity }]
      : request.items.map(({ order, quantity }) => ({ order, part: getOrder(state, order)?.part, quantity }));
  const key = ({ order, part, quantity }: { order: number | null; part?: number; quantity: number }) =>
    `Orden ${order} Artículo ${part} x${quantity}`;
  const written = getNewShipments(step).map(key).sort().join(", ");
  const expected = accepted ? asked.map(key).sort().join(", ") : "";
  return written === expected
    ? null
    : `the ${accepted ? "accepted" : "refused"} send wrote [${written}], not [${expected}]`;
}

function noDeletedPartSent(step: TJudged) {
  const shipment = getNewShipments(step).find(({ order, part }) => order !== null && getPart(step.state, part).deleted);
  return shipment ? `Orden ${shipment.order} sent the deleted Artículo ${shipment.part}` : null;
}

// ---- The histories ----

const orderId = fc.constantFrom(...ORDERS.map((_, index) => index + 1), ORDERS.length + 1);
const partId = fc.constantFrom(...PART_COATED.map((_, index) => index + 1), PART_COATED.length + 1);
const position = fc.nat({ max: 6 });
const sendQuantity = fc.integer({ min: 0, max: 4 });
const kind = <TKind extends TAction["kind"]>(value: TKind) => ({ kind: fc.constant(value) });
const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      ...kind("send"),
      items: fc.array(fc.record({ order: orderId, quantity: sendQuantity }), { maxLength: 3 }),
    }),
  },
  { weight: 3, arbitrary: fc.record({ ...kind("sendPart"), part: partId, quantity: sendQuantity }) },
  {
    weight: 6,
    arbitrary: fc.record({
      ...kind("receive"),
      items: fc.array(
        fc.record({
          shipment: position,
          quantity: fc.oneof(fc.integer({ min: -1, max: 4 }), fc.constantFrom<TQuantity>("rest", "over")),
        }),
        { maxLength: 3 },
      ),
    }),
  },
  { weight: 3, arbitrary: fc.record({ ...kind("deleteShipment"), shipment: position }) },
  { weight: 2, arbitrary: fc.record({ ...kind("deleteReception"), reception: position }) },
  { weight: 1, arbitrary: fc.record({ ...kind("setCoating"), part: partId, coated: fc.boolean() }) },
  {
    weight: 2,
    arbitrary: fc.record({
      ...kind("setDeleted"),
      target: fc.constantFrom<TTarget>("order", "line", "sellOrder", "part"),
      id: fc.constantFrom(1, 2, 3),
      deleted: fc.boolean(),
    }),
  },
);

const sendOrders = (...orders: Array<number>): TAction => ({
  kind: "send",
  items: orders.map((order) => ({ order, quantity: 2 })),
});
const sendPart = (part: number, quantity = 3): TAction => ({ kind: "sendPart", part, quantity });
const receive = (...items: Array<[number, TQuantity]>): TAction => ({
  kind: "receive",
  items: items.map(([shipment, quantity]) => ({ shipment, quantity })),
});
const deleteShipment = (shipment: number): TAction => ({ kind: "deleteShipment", shipment });
const deleteReception = (reception: number): TAction => ({ kind: "deleteReception", reception });
const uncoat = (part: number): TAction => ({ kind: "setCoating", part, coated: false });
const setDeleted = (target: TTarget, id: number, deleted = true): TAction => ({
  kind: "setDeleted",
  target,
  id,
  deleted,
});

// ---- The properties ----

type TStates = Array<[string, (step: TJudged, earlier: Array<TJudged>) => boolean]>;

const getShipment = (step: TJudged, id: number) => step.before?.shipments.find((shipment) => shipment.id === id);
const receives = (step: TJudged, predicate: (shipment: TShipment, quantity: number) => boolean) =>
  step.request.kind === "receive" &&
  step.request.items.some(({ shipment, quantity }) => {
    const row = getShipment(step, shipment);
    return row !== undefined && predicate(row, quantity);
  });
// Without receptions once it had some
const isEmptied = (earlier: Array<TJudged>, { id, receptions }: TShipment) =>
  receptions.length === 0 && earlier.some((step) => (getShipment(step, id)?.receptions.length ?? 0) > 0);
const sends = (step: TJudged, predicate: (order: NonNullable<ReturnType<typeof getOrder>>) => boolean) =>
  step.request.kind === "send" &&
  step.request.items.some(({ order }) => {
    const row = getOrder(step.state, order);
    return row !== undefined && predicate(row);
  });
const sendsPart = (step: TJudged, predicate: (part: TState["parts"][number]) => boolean) =>
  step.request.kind === "sendPart" &&
  step.request.part <= PART_COATED.length &&
  predicate(getPart(step.state, step.request.part));

interface TLawProperty {
  id: string;
  statement: string;
  authority: string;
  states: TStates;
  // Each history enters the states it lists, and the first one is the calibration's
  histories: Array<{ name: string; enters: Array<string>; actions: Array<TAction> }>;
  judge: (step: TJudged) => string | null;
  // Wrong answers the law must reject: one step of the first history, changed
  wrong: Array<{ name: string; at: number; change: (step: TStep) => void }>;
}

const PLAN = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T9): ";
const EDGES = "every edge of the law";
const onEdges = (states: TStates, actions: Array<TAction>) => [
  { name: EDGES, enters: states.map(([name]) => name), actions },
];

const EXACT_REST_STATE: TStates[number] = [
  "exactly the rest received",
  (step) => receives(step, (row, n) => n > 0 && n === row.quantity - getReceived(row)),
];
const RECEIVED_STATES: TStates = [
  EXACT_REST_STATE,
  ["more than the rest received", (step) => receives(step, (row, n) => n > row.quantity - getReceived(row))],
  [
    "a shipment twice in one batch, each within the rest",
    (step) => {
      if (step.request.kind !== "receive") return false;
      const [first, second] = step.request.items as Array<TSendReception | undefined>;
      const row = first === undefined ? undefined : getShipment(step, first.shipment);
      if (first === undefined || row === undefined || second?.shipment !== first.shipment) return false;
      const rest = row.quantity - getReceived(row);
      return first.quantity <= rest && second.quantity <= rest && first.quantity + second.quantity > rest;
    },
  ],
  [
    "a batch with one reception too large",
    (step) =>
      step.request.kind === "receive" &&
      receives(step, (row, n) => n <= row.quantity - getReceived(row)) &&
      receives(step, (row, n) => n > row.quantity - getReceived(row)),
  ],
  [
    "a reception after one was deleted",
    (step, earlier) => step.accepted && receives(step, (row) => isEmptied(earlier, row)),
  ],
  [
    "a reception with the Tratamiento removed",
    (step) => step.request.kind === "receive" && receives(step, (row) => !getPart(step.state, row.part).coated),
  ],
];

const STAYS_STATES: TStates = [
  [
    "a deletion of a partly received shipment",
    (step) => {
      if (step.request.kind !== "deleteShipment") return false;
      const row = getShipment(step, step.request.shipment);
      return !!row && getReceived(row) > 0 && getReceived(row) < row.quantity;
    },
  ],
  [
    "a deletion of a fully received shipment",
    (step) => {
      if (step.request.kind !== "deleteShipment") return false;
      const row = getShipment(step, step.request.shipment);
      return !!row && getReceived(row) === row.quantity;
    },
  ],
  [
    "a deletion once its receptions are deleted",
    (step, earlier) => {
      if (step.request.kind !== "deleteShipment" || !step.accepted) return false;
      const row = getShipment(step, step.request.shipment);
      return row !== undefined && isEmptied(earlier, row);
    },
  ],
  [
    "a deletion of a shipment that is not there",
    (step) => step.request.kind === "deleteShipment" && step.request.shipment === NO_SUCH_ID,
  ],
];

const ALIVE_STATES: TStates = [
  ["an uncoated Orden sent", (step) => sends(step, (order) => !getPart(step.state, order.part).coated)],
  ["a deleted Orden sent", (step) => sends(step, (order) => order.id === 1 && order.deleted)],
  ["an Orden of a deleted Línea or Pedido sent", (step) => sends(step, (order) => order.id > 1 && order.deleted)],
  ["an uncoated Artículo sent", (step) => sendsPart(step, (part) => !part.coated && !part.deleted)],
  ["a deleted Artículo sent without Orden", (step) => sendsPart(step, (part) => part.coated && part.deleted)],
  [
    "an Orden sent after it was restored",
    (step) => step.accepted && sends(step, (order) => order.id === 1 && !order.deleted),
  ],
];

const BATCH_STATES: TStates = [
  [
    "a batch of several Artículos",
    (step) =>
      step.accepted &&
      step.request.kind === "send" &&
      new Set(step.request.items.map(({ order }) => getOrder(step.state, order)!.part)).size > 1,
  ],
  [
    "a batch whose first item is refused",
    (step) =>
      step.request.kind === "send" &&
      step.request.items.length > 1 &&
      !getPart(step.state, getOrder(step.state, step.request.items[0].order)?.part ?? 1).coated,
  ],
  [
    "a batch whose last item is refused",
    (step) =>
      step.request.kind === "send" &&
      step.request.items.length > 1 &&
      getOrder(step.state, step.request.items.at(-1)!.order) === undefined,
  ],
  [
    "an Orden twice in a batch",
    (step) =>
      step.request.kind === "send" &&
      new Set(step.request.items.map(({ order }) => order)).size < step.request.items.length,
  ],
  ["an empty batch", (step) => step.request.kind === "send" && step.request.items.length === 0],
  ["a send without Orden", (step) => step.accepted && step.request.kind === "sendPart"],
];

const RECEIVED_ACTIONS: Array<TAction> = [
  sendPart(1),
  receive([0, "over"]),
  receive([0, 2], [0, 1], [0, 1]),
  receive([0, 2], [0, 2]),
  receive([0, "rest"]),
  deleteReception(0),
  receive([0, 1]),
  sendPart(3),
  receive([0, 1], [1, "over"]),
  uncoat(1),
  receive([0, "rest"]),
  receive([0, 1]),
];

function exactRestAccepted({ before, request, refusal }: TJudged) {
  if (request.kind !== "receive" || request.items.length !== 1 || refusal === null) return null;
  const [{ shipment, quantity }] = request.items;
  const row = before?.shipments.find(({ id }) => id === shipment);
  return row !== undefined && quantity > 0 && quantity === row.quantity - getReceived(row)
    ? `reception of the rest of shipment ${shipment} was refused`
    : null;
}

const RETURNS_ACTIONS: Array<TAction> = [
  sendPart(1),
  receive([0, 1], [0, 1]),
  receive([0, 1]),
  deleteReception(0),
  deleteShipment(0),
  sendOrders(1),
  sendPart(2),
  receive([1, "rest"]),
];

// The rows a request wrote, as the state shows them after it
function writtenBy(step: TJudged): Array<{ id: number; quantity: number }> | null {
  const receptionsOf = (shipments: Array<TShipment>) => shipments.flatMap(({ receptions }) => receptions);
  const rowsOf = (rows: Array<{ id: number; quantity: number }>) => rows.map(({ id, quantity }) => ({ id, quantity }));
  const earlier = step.before?.shipments ?? [];
  const { request } = step;
  switch (request.kind) {
    case "send":
    case "sendPart":
      return rowsOf(getNewShipments(step));
    case "receive": {
      const earlierIds = new Set(receptionsOf(earlier).map(({ id }) => id));
      return rowsOf(receptionsOf(step.state.shipments).filter(({ id }) => !earlierIds.has(id)));
    }
    case "deleteShipment":
      return rowsOf(earlier.filter(({ id }) => id === request.shipment));
    case "deleteReception":
      return rowsOf(receptionsOf(earlier).filter(({ id }) => id === request.reception));
    default:
      return null;
  }
}

const sortById = (rows: Array<{ id: number; quantity: number }>) => [...rows].sort((a, b) => a.id - b.id);

function returnsWritten(step: TJudged) {
  const written = writtenBy(step);
  if (!step.accepted || written === null) return null;
  if (step.returned === null) return "an accepted request returned no rows";
  return isDeepStrictEqual(sortById(step.returned), sortById(written))
    ? null
    : `returned ${JSON.stringify(step.returned)} but wrote ${JSON.stringify(written)}`;
}

const RETURNS_STATES: TStates = [["an accepted request that writes rows", (step) => writtenBy(step) !== null]];

const PROPERTIES: Array<TLawProperty> = [
  {
    id: "treatment-received-within-sent",
    statement:
      "For every shipment, over any sequence of receptions and deletions, what was received never exceeds what was sent.",
    authority:
      PLAN +
      '"received never exceeds sent". src/messages/treatment.ts: "El envío solo tiene N Artículos pendientes de recibir".',
    states: RECEIVED_STATES,
    histories: onEdges(RECEIVED_STATES, RECEIVED_ACTIONS),
    judge: receivedWithinSent,
    wrong: [
      {
        name: "a reception of more than was sent",
        at: 4,
        change: ({ state }) => state.shipments[0].receptions.push({ id: NO_SUCH_ID, quantity: 9 }),
      },
    ],
  },
  {
    id: "treatment-returns-written",
    statement:
      "For every accepted request that writes rows, what it returns holds those rows: the shipments sent, the receptions " +
      "made, or the shipment or reception deleted, with their ids and quantities.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-16: the returns are promised. src/trpc/treatment.ts returns " +
      "each row it writes as its item.",
    states: RETURNS_STATES,
    histories: onEdges(RETURNS_STATES, RETURNS_ACTIONS),
    judge: returnsWritten,
    wrong: [
      {
        name: "a returned quantity that was not written",
        at: 0,
        change: (step) => {
          step.returned = [{ id: 1, quantity: 99 }];
        },
      },
    ],
  },
  {
    id: "treatment-exact-rest-accepted",
    statement: "For every shipment with a rest, a reception of exactly that rest is accepted.",
    authority:
      PLAN +
      '"a reception of exactly the rest is accepted". src/trpc/treatment.ts refuses only a reception of more than the rest.',
    states: [EXACT_REST_STATE],
    histories: onEdges([EXACT_REST_STATE], RECEIVED_ACTIONS),
    judge: exactRestAccepted,
    wrong: [
      {
        name: "a reception of exactly the rest refused",
        at: 4,
        change: (step) => {
          step.accepted = false;
          step.refusal = { code: "BAD_REQUEST", message: "refused" };
        },
      },
    ],
  },
  {
    id: "treatment-received-shipment-stays",
    statement:
      "For every shipment with a reception, it cannot be deleted, and a request to delete it is refused as a bad request " +
      "with the message that says to delete its receptions first.",
    authority:
      PLAN +
      '"it cannot be deleted". src/messages/treatment.ts: "El envío ya tiene Artículos recibidos, elimina primero ' +
      'sus recepciones".',
    states: STAYS_STATES,
    histories: onEdges(STAYS_STATES, [
      sendPart(1),
      sendPart(3),
      receive([0, 1]),
      deleteShipment(0),
      receive([0, "rest"]),
      deleteShipment(0),
      deleteShipment(2),
      deleteShipment(1),
      deleteReception(1),
      deleteReception(0),
      deleteShipment(0),
    ]),
    judge: receivedShipmentStays,
    wrong: [
      {
        name: "a received shipment deleted",
        at: 3,
        change: ({ state }) => state.shipments.shift(),
      },
      {
        name: "a deletion of a received shipment refused as a fault",
        at: 3,
        change: (step) => (step.refusal = { code: "INTERNAL_SERVER_ERROR", message: "a database fault" }),
      },
    ],
  },
  {
    id: "treatment-sent-coated-and-alive",
    statement:
      "For every shipment a send writes, its Artículo has a Tratamiento, and its Orden is not deleted, or without an " +
      "Orden its Artículo is not deleted.",
    authority:
      PLAN +
      '"the Artículo has a coating and nothing deleted is sent". src/tests/e2e/treatment.test.ts: "sending parts that ' +
      'changed meanwhile".',
    states: ALIVE_STATES,
    histories: onEdges(ALIVE_STATES, [
      sendOrders(1),
      sendOrders(4),
      sendPart(2),
      uncoat(1),
      sendOrders(1),
      { kind: "setCoating", part: 1, coated: true },
      setDeleted("order", 1),
      sendOrders(1),
      setDeleted("order", 1, false),
      sendOrders(1),
      setDeleted("line", 1),
      sendOrders(2),
      setDeleted("line", 1, false),
      setDeleted("sellOrder", 1),
      sendOrders(2),
      setDeleted("sellOrder", 2),
      sendOrders(3),
      setDeleted("part", 1),
      sendPart(1),
    ]),
    judge: sentCoatedAndAlive,
    wrong: [
      {
        name: "a shipment of an Artículo without Tratamiento",
        at: 0,
        change: ({ state }) => (state.parts[0].coated = false),
      },
    ],
  },
  {
    id: "treatment-batch-all-or-nothing",
    statement:
      "For every send, an accepted one writes one shipment for each item asked, of the Artículo of its Orden, and a " +
      "refused one writes none.",
    authority:
      PLAN +
      '"a batch is all or nothing". src/tests/e2e/treatment.test.ts: "A single wrong order rejects the whole batch".',
    states: BATCH_STATES,
    histories: onEdges(BATCH_STATES, [
      sendOrders(1, 2, 3),
      sendPart(3),
      sendOrders(4, 1),
      sendOrders(1, 2, 5),
      sendOrders(1, 1),
      sendOrders(),
      setDeleted("order", 3),
      sendOrders(1, 3),
      sendPart(2),
    ]),
    judge: allOrNothing,
    wrong: [
      {
        name: "a batch with one item left out",
        at: 0,
        change: ({ state }) => state.shipments.pop(),
      },
    ],
  },
  {
    id: "treatment-no-deleted-part-sent",
    statement: "For every shipment a send of an Orden writes, its Artículo is not deleted.",
    authority:
      PLAN +
      '"nothing deleted is sent". src/trpc/treatment.ts refuses to send a deleted Artículo without an Orden: ' +
      '"El Artículo está eliminado".',
    states: [
      ["an Orden sent", (step) => step.accepted && step.request.kind === "send"],
      [
        "an Orden of a deleted Artículo sent",
        (step) => sends(step, (order) => getPart(step.state, order.part).deleted),
      ],
    ],
    histories: [
      { name: EDGES, enters: ["an Orden sent"], actions: [sendOrders(1)] },
      {
        name: "a deleted Artículo with an Orden",
        enters: ["an Orden of a deleted Artículo sent"],
        actions: [setDeleted("part", 1), sendOrders(1)],
      },
    ],
    judge: noDeletedPartSent,
    wrong: [
      {
        name: "a shipment of a deleted Artículo",
        at: 0,
        change: ({ state }) => (state.parts[0].deleted = true),
      },
    ],
  },
];

for (const property of PROPERTIES) {
  oracleProperty({
    id: property.id,
    owns: [
      "src/trpc/treatment.ts",
      "src/schemas/treatment.ts#sendTreatmentSchema",
      "src/schemas/treatment.ts#sendPartTreatmentSchema",
      "src/schemas/treatment.ts#receiveTreatmentSchema",
    ],
    law: {
      statement: property.statement,
      authority: property.authority,
      limits: "Requests one after another, over three Artículos, four Órdenes and small quantities.",
    },
    histories: {
      arbitrary: fc.array(actionArbitrary, { maxLength: 20, size: "max" }),
      states: property.states.map(([name]) => name),
      runs: 8,
      bases: 1,
      fixedSeeds: [20261214],
      constructed: property.histories.map(({ name, enters, actions }) => ({ name, enters, build: () => actions })),
    },
    model: () => null,
    reached: (_actions: Array<TAction>, trace: ReadonlyArray<Observation>) => {
      const steps = getSteps(trace);
      return property.states
        .filter(([, entered]) => steps.some((step, index) => entered(step, steps.slice(0, index))))
        .map(([name]) => name);
    },
    driver,
    check: (_actions: Array<TAction>, observations: ReadonlyArray<Observation>) => {
      for (const step of getSteps(observations)) {
        const broken = property.judge(step);
        if (broken !== null) return violation(step.checkpoint, broken, property.id);
      }
      return pass;
    },
    calibrations: property.wrong.map((wrong) => ({
      name: wrong.name,
      law: property.id,
      history: { constructed: property.histories[0].name },
      corrupt: (trace: ReadonlyArray<Observation>) => {
        const copy = structuredClone(trace) as Array<Observation>;
        wrong.change(copy[wrong.at].value as TStep);
        return copy;
      },
    })),
  });
}

// ---- The receptions and the deletion of a shipment sent at once ----

const AT_ONCE = [
  "two receptions of the whole rest",
  "two batches that share a shipment",
  "a reception while its shipment is deleted",
] as const;
type TCase = (typeof AT_ONCE)[number];

// Each is repeated, as the requests only collide in some of the runs
const ATTEMPTS = 6;

async function holdsAtOnce(name: TCase) {
  await createWorld();
  await send({ kind: "sendPart", part: 1, quantity: 3 });
  await send({ kind: "sendPart", part: 3, quantity: 3 });
  const receiveOf = async (...shipments: Array<number>) =>
    accepts(send({ kind: "receive", items: shipments.map((shipment) => ({ shipment, quantity: 3 })) }));
  let taken: Array<boolean> = [];
  if (name === "two receptions of the whole rest") {
    await Promise.all([receiveOf(1), receiveOf(1)]);
  } else if (name === "two batches that share a shipment") {
    await Promise.all([receiveOf(1, 2), receiveOf(2, 1)]);
  } else {
    taken = await Promise.all([receiveOf(1), accepts(send({ kind: "deleteShipment", shipment: 1 }))]);
  }
  const { shipments } = await readState();
  // An accepted reception that left no row behind lost its shipment
  const kept = !taken[0] || shipments.some((shipment) => shipment.id === 1 && shipment.receptions.length > 0);
  return kept && shipments.every((shipment) => getReceived(shipment) <= shipment.quantity);
}

const AT_ONCE_LAW = "treatment-at-once";

oracleProperty({
  id: AT_ONCE_LAW,
  owns: [
    "src/trpc/treatment.ts",
    "src/schemas/treatment.ts#sendTreatmentSchema",
    "src/schemas/treatment.ts#sendPartTreatmentSchema",
    "src/schemas/treatment.ts#receiveTreatmentSchema",
  ],
  law: {
    statement:
      "For requests sent at once: what was received of a shipment never exceeds what was sent, and a shipment with a " +
      "reception is not deleted.",
    authority:
      PLAN +
      '"two receptions at once". src/tests/e2e/treatment.test.ts: "receiving the parts another tab receives meanwhile ' +
      'is rejected".',
    limits: "Three pairs of requests, each run a few times: a collision that needs a narrower window may not happen.",
  },
  histories: [...AT_ONCE],
  model: () => Array<boolean>(ATTEMPTS).fill(true),
  driver: async (name: TCase, observe: (checkpoint: string, value: unknown) => void) => {
    const held: Array<boolean> = [];
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) held.push(await holdsAtOnce(name));
    observe(name, held);
  },
  check: (name: TCase, [observation]: ReadonlyArray<Observation>, expected: Array<boolean>) =>
    differs(name, AT_ONCE_LAW, observation.value, expected, "the law broke when the requests ran at once") ?? pass,
  calibrations: [
    {
      name: "both receptions passing the check",
      law: AT_ONCE_LAW,
      history: { enumerated: 0 },
      corrupt: (trace: ReadonlyArray<Observation>) => [{ ...trace[0], value: [false] }],
    },
  ],
});
