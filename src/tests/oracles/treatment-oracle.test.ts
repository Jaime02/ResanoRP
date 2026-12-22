/*
This oracle owns the Tratamiento: what src/trpc/treatment.ts lets a send, a reception and their deletions write, which
requests it accepts and how it refuses the others, checked on the shipments and receptions after every request to the
real router, over a real Postgres.

```ts
treatment.receive([{ treatmentShipmentId, quantity: 2 }]) // → never more than was sent, also twice at once
treatment.deleteShipment({ id }) // → the shipment stays while it has a reception
treatment.send([{ productionOrderId, quantity: 1 }]) // → nothing when the Artículo has no Tratamiento or is deleted
treatment.send([sendable, notSendable]) // → writes no shipment at all
treatment.send([{ productionOrderId: 99, quantity: 1 }]) // → NOT_FOUND with the message of that Orden
treatment.send([]) // → BAD_REQUEST: a batch names each Orden once, with a positive quantity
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

A valid request is taken: for every request inside the schema that no refusal reason applies to, it is accepted, a
reception writes the receptions it was asked for, and a deletion removes the row it names and no other. A refusal names
its reason: for every request inside the schema that a refusal reason applies to, it is refused, with NOT_FOUND for an
Orden, Artículo, shipment or reception that is not there, and otherwise BAD_REQUEST with the message of a reason that
applies, whichever of several the server names first. Outside the schema: a batch that is empty, has a quantity of zero or less, or names an Orden or a shipment twice
is refused as a bad request. Declared writes: for every request, the tables it changes are among those its procedure
declares in `meta.writes`.

Each law is a relation between the rows before and after a request, so it holds whatever the server answers where the law
leaves it free. The histories send, receive and delete with any quantity and with ids of rows that are not there, take
the Tratamiento away with parts out, and delete and restore Órdenes, Líneas, Pedidos and Artículos, which are written
straight to the database as they are only the state a request meets. Requests sent at once run from an enumerated list,
and only whether the law still holds is observed, as either may win.

Limits: how much of an Orden may be sent is not bounded, more than it produced included, and what a refused reception
batch or deletion writes is left open. The writes a procedure declares are only judged to cover the tables a request
changes, not to be all written by it, as the CI audit report checks that across the suite. A send at once with a
deletion is not run: no deletion reads the shipments, so its end is the same as that of the send first.
*/
import { isDeepStrictEqual } from "node:util";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import type { AnyRouter } from "@trpc/server";
import { asc, eq, getTableName } from "drizzle-orm";
import fc from "fast-check";
import { Client } from "pg";

import type { TProcedureMeta } from "@/trpc";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { translatedEnums } = await import("@/lib/translations");
const { PART_NOT_FOUND_MESSAGE } = await import("@/messages/part");
const { PRODUCTION_ORDER_NOT_FOUND_MESSAGE } = await import("@/messages/production-order");
const {
  DELETED_PART_NOT_SENDABLE_MESSAGE,
  PART_WITHOUT_COATING_MESSAGE,
  PRODUCTION_ORDER_NOT_SENDABLE_MESSAGE,
  PRODUCTION_ORDER_PART_WITHOUT_COATING_MESSAGE,
  SHIPMENT_PENDING_QUANTITY_EXCEEDED_MESSAGE,
  SHIPMENT_WITH_RECEPTIONS_MESSAGE,
  TREATMENT_RECEPTION_NOT_FOUND_MESSAGE,
  TREATMENT_SHIPMENT_NOT_FOUND_MESSAGE,
} = await import("@/messages/treatment");
const { ProductionOrderStatus } = await import("@/schemas/production-order");
const { appRouter } = await import("@/trpc/app-router");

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
// What deletes an Orden: itself, its Línea or its Pedido
type TDeletedBy = "order" | "line" | "sellOrder";
interface TState {
  parts: Array<{ id: number; coated: boolean; deleted: boolean; description: string }>;
  orders: Array<{ id: number; part: number; deleted: boolean; deletedBy: Array<TDeletedBy> }>;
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
  // The tables the request changed, and the ones its procedure declares it writes; null for a request that is no procedure
  changed: Array<string>;
  declared: Array<string> | null;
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

// A refusal is a TRPCError. Anything else production throws is observed as a fault, which no law accepts
const FAULT_CODE = "UNEXPECTED_ERROR";
const toRefusal = (error: unknown): TRefusal =>
  error instanceof TRPCError
    ? { code: error.code, message: error.message }
    : { code: FAULT_CODE, message: String(error) };

// The refusal the router gave a request, or null when it took it
async function refusalOf(request: Promise<unknown>): Promise<TRefusal | null> {
  try {
    await request;
    return null;
  } catch (error) {
    return toRefusal(error);
  }
}

async function accepts(request: Promise<unknown>) {
  return (await refusalOf(request)) === null;
}

async function outcomeOf(request: Promise<unknown>): Promise<{ refusal: TRefusal | null; value: unknown }> {
  try {
    return { refusal: null, value: await request };
  } catch (error) {
    return { refusal: toRefusal(error), value: null };
  }
}

// The rows of the item a router returns, as their ids and quantities
function returnedRows(value: unknown): Array<{ id: number; quantity: number }> | null {
  if (typeof value !== "object" || value === null || !("item" in value) || value.item == null) return null;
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
    parts: parts.map(({ id, coatingId, deletedAt, description }) => ({
      id,
      coated: coatingId !== null,
      deleted: deletedAt !== null,
      description,
    })),
    orders: orders.map(({ id, partId, deletedAt, sellOrderLineId }) => {
      const line = lines.find((each) => each.id === sellOrderLineId);
      const sellOrder = sellOrders.find((each) => each.id === line?.sellOrderId);
      const deletedBy = (
        [
          ["order", deletedAt],
          ["line", line?.deletedAt],
          ["sellOrder", sellOrder?.deletedAt],
        ] as const
      )
        .filter(([, date]) => date != null)
        .map(([cause]) => cause);
      return { id, part: partId, deleted: deletedBy.length > 0, deletedBy };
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

const TABLES = [
  schema.dbTablePart,
  schema.dbTableProductionOrder,
  schema.dbTableSellOrderLine,
  schema.dbTableSellOrder,
  schema.dbTableTreatmentShipment,
  schema.dbTableTreatmentReception,
];

// Every row of the tables a request may write, by table name
async function readRows() {
  return Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => [getTableName(table), await db.select().from(table).orderBy(asc(table.id))]),
    ),
  );
}

// The tables the procedure of a request declares in its `writes` meta, or null for a request that is no procedure
function getDeclared({ kind }: TRequest) {
  if (kind === "setCoating" || kind === "setDeleted") return null;
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Partial<
    Record<string, { _def: { meta?: TProcedureMeta } }>
  >;
  return (procedures[`treatment.${kind}`]?._def.meta?.writes ?? []).map(getTableName);
}

async function driver(actions: Array<TAction>, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld();
  let state = await readState();
  let rows = await readRows();
  for (const [index, action] of actions.entries()) {
    const request = toRequest(state, action);
    const { refusal, value } = await outcomeOf(send(request));
    state = await readState();
    const rowsAfter = await readRows();
    const changed = Object.keys(rows).filter((table) => !isDeepStrictEqual(rows[table], rowsAfter[table]));
    rows = rowsAfter;
    observe(`after action ${index + 1} (${action.kind})`, {
      request,
      accepted: refusal === null,
      refusal,
      returned: refusal === null ? returnedRows(value) : null,
      state,
      changed,
      declared: getDeclared(request),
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

type TRouterRequest = Exclude<TRequest, { kind: "setCoating" | "setDeleted" }>;
const isRouterRequest = (request: TRequest): request is TRouterRequest =>
  request.kind !== "setCoating" && request.kind !== "setDeleted";

const hasRepeats = (ids: Array<number>) => new Set(ids).size < ids.length;

// A batch is empty, has a quantity of zero or less, or names a row twice
function isOutsideSchema({ request }: TJudged) {
  switch (request.kind) {
    case "send":
      return (
        request.items.length === 0 ||
        request.items.some(({ quantity }) => quantity <= 0) ||
        hasRepeats(request.items.map(({ order }) => order))
      );
    case "sendPart":
      return request.quantity <= 0;
    case "receive":
      return (
        request.items.length === 0 ||
        request.items.some(({ quantity }) => quantity <= 0) ||
        hasRepeats(request.items.map(({ shipment }) => shipment))
      );
    default:
      return false;
  }
}

const ORDER_MISSING = "an Orden that is not there";
const ORDER_PART_DELETED = "a deleted Artículo sent with an Orden";
const ORDER_PART_UNCOATED = "an uncoated Artículo sent with an Orden";
const ORDER_DELETED = "a deleted Orden";
const LINE_DELETED = "an Orden of a deleted Línea";
const SELL_ORDER_DELETED = "an Orden of a deleted Pedido";
const PART_MISSING = "an Artículo that is not there";
const PART_DELETED = "a deleted Artículo sent alone";
const PART_UNCOATED = "an uncoated Artículo sent alone";
const SHIPMENT_MISSING = "a reception of a shipment that is not there";
const OVER_THE_REST = "a reception of more than the rest";
const SHIPMENT_RECEIVED = "a deletion of a shipment with receptions";
const SHIPMENT_MISSING_TO_DELETE = "a deletion of a shipment that is not there";
const RECEPTION_MISSING = "a deletion of a reception that is not there";
const REASONS = [
  ORDER_MISSING,
  ORDER_PART_DELETED,
  ORDER_PART_UNCOATED,
  ORDER_DELETED,
  LINE_DELETED,
  SELL_ORDER_DELETED,
  PART_MISSING,
  PART_DELETED,
  PART_UNCOATED,
  SHIPMENT_MISSING,
  OVER_THE_REST,
  SHIPMENT_RECEIVED,
  SHIPMENT_MISSING_TO_DELETE,
  RECEPTION_MISSING,
] as const;

interface TReason extends TRefusal {
  reason: (typeof REASONS)[number];
}

const DELETED_STATUS = {
  order: ProductionOrderStatus.Deleted,
  line: ProductionOrderStatus.SellOrderLineDeleted,
  sellOrder: ProductionOrderStatus.SellOrderDeleted,
} satisfies Record<TDeletedBy, string>;
const DELETED_REASON = { order: ORDER_DELETED, line: LINE_DELETED, sellOrder: SELL_ORDER_DELETED } as const;

const badRequest = (reason: TReason["reason"], message: string): TReason => ({ code: "BAD_REQUEST", message, reason });
const notFound = (reason: TReason["reason"], message: string): TReason => ({ code: "NOT_FOUND", message, reason });

// Every reason the request may be refused for. Which of several the server names first is not promised, so a refusal
// may carry the message of any of them. The Órdenes and Artículos only change between requests, so a send reads them
// as they are after it, and the shipments as they were before
function getReasons(step: TJudged): Array<TReason> {
  const { request, state } = step;
  const shipments = step.before?.shipments ?? [];
  switch (request.kind) {
    case "send":
      return request.items.flatMap(({ order: id }) => {
        const order = getOrder(state, id);
        if (order === undefined) return [notFound(ORDER_MISSING, PRODUCTION_ORDER_NOT_FOUND_MESSAGE(id))];
        const part = getPart(state, order.part);
        return [
          ...(part.deleted
            ? [badRequest(ORDER_PART_DELETED, DELETED_PART_NOT_SENDABLE_MESSAGE(part.description))]
            : []),
          ...(part.coated ? [] : [badRequest(ORDER_PART_UNCOATED, PRODUCTION_ORDER_PART_WITHOUT_COATING_MESSAGE(id))]),
          ...order.deletedBy.map((cause) =>
            badRequest(
              DELETED_REASON[cause],
              PRODUCTION_ORDER_NOT_SENDABLE_MESSAGE(id, translatedEnums.ProductionOrderStatus[DELETED_STATUS[cause]]),
            ),
          ),
        ];
      });
    case "sendPart": {
      const part = state.parts.find(({ id }) => id === request.part);
      if (part === undefined) return [notFound(PART_MISSING, PART_NOT_FOUND_MESSAGE(request.part))];
      return [
        ...(part.deleted ? [badRequest(PART_DELETED, DELETED_PART_NOT_SENDABLE_MESSAGE(part.description))] : []),
        ...(part.coated ? [] : [badRequest(PART_UNCOATED, PART_WITHOUT_COATING_MESSAGE(part.description))]),
      ];
    }
    case "receive":
      return request.items.flatMap(({ shipment: id, quantity }) => {
        const shipment = shipments.find((each) => each.id === id);
        if (shipment === undefined) return [notFound(SHIPMENT_MISSING, TREATMENT_SHIPMENT_NOT_FOUND_MESSAGE(id))];
        const rest = shipment.quantity - getReceived(shipment);
        return quantity > rest ? [badRequest(OVER_THE_REST, SHIPMENT_PENDING_QUANTITY_EXCEEDED_MESSAGE(id, rest))] : [];
      });
    case "deleteShipment": {
      const shipment = shipments.find(({ id }) => id === request.shipment);
      if (shipment === undefined) {
        return [notFound(SHIPMENT_MISSING_TO_DELETE, TREATMENT_SHIPMENT_NOT_FOUND_MESSAGE(request.shipment))];
      }
      return shipment.receptions.length > 0 ? [badRequest(SHIPMENT_RECEIVED, SHIPMENT_WITH_RECEPTIONS_MESSAGE)] : [];
    }
    case "deleteReception":
      return shipments.some(({ receptions }) => receptions.some(({ id }) => id === request.reception))
        ? []
        : [notFound(RECEPTION_MISSING, TREATMENT_RECEPTION_NOT_FOUND_MESSAGE(request.reception))];
    default:
      return [];
  }
}

const getReceptions = ({ shipments }: Pick<TState, "shipments">) =>
  shipments.flatMap(({ id, receptions }) => receptions.map((reception) => ({ ...reception, shipment: id })));

// What a reception or a deletion that was taken left behind. A send is judged by the shipments it writes
function notDoneAsAsked(step: TJudged) {
  const { request, state } = step;
  switch (request.kind) {
    case "receive": {
      const known = new Set(getReceptions({ shipments: step.before?.shipments ?? [] }).map(({ id }) => id));
      const key = ({ shipment, quantity }: TSendReception) => `shipment ${shipment} x${quantity}`;
      const written = getReceptions(state)
        .filter(({ id }) => !known.has(id))
        .map(key)
        .sort()
        .join(", ");
      const asked = request.items.map(key).sort().join(", ");
      return written === asked ? null : `the reception wrote [${written}], not [${asked}]`;
    }
    case "deleteShipment": {
      const earlier = step.before?.shipments ?? [];
      const expected = earlier.filter(({ id }) => id !== request.shipment).map(({ id }) => id);
      const kept = state.shipments.map(({ id }) => id);
      return isDeepStrictEqual(kept, expected) &&
        isDeepStrictEqual(getReceptions(state), getReceptions({ shipments: earlier }))
        ? null
        : `the deletion of shipment ${request.shipment} left the shipments [${kept.join(", ")}], not [${expected.join(", ")}]`;
    }
    case "deleteReception": {
      const earlier = step.before?.shipments ?? [];
      const expected = getReceptions({ shipments: earlier })
        .filter(({ id }) => id !== request.reception)
        .map(({ id }) => id);
      const kept = getReceptions(state).map(({ id }) => id);
      return isDeepStrictEqual(kept, expected) &&
        isDeepStrictEqual(
          state.shipments.map(({ id }) => id),
          earlier.map(({ id }) => id),
        )
        ? null
        : `the deletion of reception ${request.reception} left the receptions [${kept.join(", ")}], not [${expected.join(", ")}]`;
    }
    default:
      return null;
  }
}

function validRequestTaken(step: TJudged) {
  const { request, refusal } = step;
  if (!isRouterRequest(request) || isOutsideSchema(step) || getReasons(step).length > 0) return null;
  return refusal === null
    ? notDoneAsAsked(step)
    : `the valid ${request.kind} was refused with ${refusal.code}: ${refusal.message}`;
}

function refusalNamed(step: TJudged) {
  const { request, refusal } = step;
  if (!isRouterRequest(request) || isOutsideSchema(step)) return null;
  const reasons = getReasons(step);
  if (reasons.length === 0) return null;
  const named = reasons.map(({ message }) => `"${message}"`).join(", ");
  if (refusal === null) return `the ${request.kind} was accepted though it must be refused: ${named}`;
  return reasons.some(({ code, message }) => code === refusal.code && message === refusal.message)
    ? null
    : `refused with ${refusal.code} "${refusal.message}", which is none of: ${named}`;
}

function outsideSchemaRefused(step: TJudged) {
  if (!isOutsideSchema(step)) return null;
  return step.refusal?.code === "BAD_REQUEST"
    ? null
    : `the ${step.request.kind} outside the schema was ${step.refusal === null ? "accepted" : `refused with ${step.refusal.code}`}`;
}

function writesDeclared({ changed, declared }: TJudged) {
  const undeclared = declared === null ? undefined : changed.find((table) => !declared.includes(table));
  return undeclared === undefined ? null : `the request wrote ${undeclared}, which its procedure does not declare`;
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
const DECISION_2026_12_19 = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-19: ";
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

const TAKEN_STATES: TStates = [
  ["a send taken", (step) => step.accepted && step.request.kind === "send"],
  ["a send without Orden taken", (step) => step.accepted && step.request.kind === "sendPart"],
  ["a reception taken", (step) => step.accepted && step.request.kind === "receive"],
  [
    "a reception of a shipment whose Artículo lost its Tratamiento",
    (step) => step.accepted && receives(step, (row) => !getPart(step.state, row.part).coated),
  ],
  ["a shipment deleted", (step) => step.accepted && step.request.kind === "deleteShipment"],
  ["a reception deleted", (step) => step.accepted && step.request.kind === "deleteReception"],
];

const TAKEN_ACTIONS: Array<TAction> = [
  sendOrders(1),
  sendPart(1),
  receive([0, 1]),
  uncoat(1),
  receive([1, 1]),
  deleteReception(0),
  deleteShipment(0),
];

const REFUSED_STATES: TStates = REASONS.map((reason) => [
  reason,
  (step) => step.refusal !== null && !isOutsideSchema(step) && getReasons(step).some((each) => each.reason === reason),
]);

const SEND_REASONS = [
  ORDER_MISSING,
  ORDER_PART_DELETED,
  ORDER_PART_UNCOATED,
  ORDER_DELETED,
  LINE_DELETED,
  SELL_ORDER_DELETED,
  PART_MISSING,
  PART_DELETED,
  PART_UNCOATED,
];

const REFUSED_SEND_ACTIONS: Array<TAction> = [
  sendOrders(5),
  sendPart(4),
  sendPart(2),
  sendOrders(4),
  setDeleted("part", 1),
  sendPart(1),
  sendOrders(1),
  setDeleted("part", 1, false),
  setDeleted("order", 1),
  sendOrders(1),
  setDeleted("order", 1, false),
  setDeleted("line", 1),
  sendOrders(2),
  setDeleted("line", 1, false),
  setDeleted("sellOrder", 2),
  sendOrders(3),
  setDeleted("sellOrder", 2, false),
];

const REFUSED_RECEIVE_ACTIONS: Array<TAction> = [
  deleteReception(0),
  sendPart(1),
  receive([0, "over"]),
  receive([1, 1]),
  receive([0, 1]),
  deleteShipment(0),
  deleteShipment(1),
  deleteReception(1),
];

const REFUSED_HISTORIES = [
  { name: EDGES, enters: [...SEND_REASONS], actions: REFUSED_SEND_ACTIONS },
  {
    name: "refused receptions and deletions",
    enters: REASONS.filter((reason) => !SEND_REASONS.includes(reason)),
    actions: REFUSED_RECEIVE_ACTIONS,
  },
];

const TABLE_NAMES = {
  order: getTableName(schema.dbTableProductionOrder),
  reception: getTableName(schema.dbTableTreatmentReception),
  shipment: getTableName(schema.dbTableTreatmentShipment),
};

const WRITES_STATES: TStates = [
  ["a shipment written", (step) => step.declared !== null && step.changed.includes(TABLE_NAMES.shipment)],
  ["a reception written", (step) => step.declared !== null && step.changed.includes(TABLE_NAMES.reception)],
  ["an Orden written", (step) => step.declared !== null && step.changed.includes(TABLE_NAMES.order)],
  ["a refused request that writes nothing", (step) => step.refusal !== null && step.changed.length === 0],
];

const WRITES_ACTIONS: Array<TAction> = [
  sendOrders(1),
  sendPart(1),
  receive([0, 1]),
  deleteReception(0),
  deleteShipment(0),
  sendOrders(5),
];

const OUTSIDE_STATES: TStates = [
  ["an empty batch sent", (step) => step.request.kind === "send" && step.request.items.length === 0],
  [
    "a quantity of zero sent",
    (step) => step.request.kind === "send" && step.request.items.some((i) => i.quantity === 0),
  ],
  ["an Orden twice in a batch", (step) => hasRepeatedOrder(step)],
  ["a quantity of zero sent without Orden", (step) => step.request.kind === "sendPart" && step.request.quantity === 0],
  ["an empty reception batch", (step) => step.request.kind === "receive" && step.request.items.length === 0],
  [
    "a quantity of zero received",
    (step) => step.request.kind === "receive" && step.request.items.some((i) => i.quantity === 0),
  ],
  [
    "a negative quantity received",
    (step) => step.request.kind === "receive" && step.request.items.some((i) => i.quantity < 0),
  ],
  [
    "a shipment twice in a reception batch",
    (step) => step.request.kind === "receive" && hasRepeats(step.request.items.map(({ shipment }) => shipment)),
  ],
];

const hasRepeatedOrder = ({ request }: TJudged) =>
  request.kind === "send" && hasRepeats(request.items.map(({ order }) => order));

const OUTSIDE_ACTIONS: Array<TAction> = [
  sendOrders(),
  { kind: "send", items: [{ order: 1, quantity: 0 }] },
  sendOrders(1, 1),
  sendPart(1, 0),
  sendPart(1),
  receive(),
  receive([0, 0]),
  receive([0, -1]),
  receive([0, 1], [0, 1]),
];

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
  {
    id: "treatment-valid-request-taken",
    statement:
      "For every request inside the schema that no refusal reason applies to, it is accepted, a reception writes the " +
      "receptions it was asked for, and a deletion removes the row it names and no other.",
    authority:
      DECISION_2026_12_19 +
      "a request that names rows that are there, with a positive quantity, is accepted. src/tests/e2e/treatment.test.ts: " +
      '"more parts than the pending ones can be sent".',
    states: TAKEN_STATES,
    histories: onEdges(TAKEN_STATES, TAKEN_ACTIONS),
    judge: validRequestTaken,
    wrong: [
      {
        name: "a valid send refused as a fault",
        at: 0,
        change: (step) => {
          step.accepted = false;
          step.refusal = { code: "INTERNAL_SERVER_ERROR", message: "a database fault" };
        },
      },
      {
        name: "a reception that wrote nothing",
        at: 2,
        change: ({ state }) => {
          state.shipments[0].receptions = [];
        },
      },
    ],
  },
  {
    id: "treatment-refusal-named",
    statement:
      "For every request inside the schema that a refusal reason applies to, it is refused with the code and message " +
      "of a reason that applies: NOT_FOUND for an Orden, Artículo, shipment or reception that is not there, " +
      "BAD_REQUEST with the message of its reason otherwise.",
    authority:
      DECISION_2026_12_19 +
      'a refusal names its reason. src/tests/e2e/treatment.test.ts: "the server rejects what changed since the page ' +
      'was loaded", which asserts each code and message.',
    states: REFUSED_STATES,
    histories: REFUSED_HISTORIES,
    judge: refusalNamed,
    wrong: [
      {
        name: "a refusal with another message",
        at: 0,
        change: (step) => {
          step.refusal = { code: "NOT_FOUND", message: "not found" };
        },
      },
    ],
  },
  {
    id: "treatment-writes-declared",
    statement: "For every request, the tables it changes are among those its procedure declares in `meta.writes`.",
    authority:
      DECISION_2026_12_19 +
      'README, "Audit checks": "a mutation wrote only the tables it declares with .meta({ writes: [dbTable…] })".',
    states: WRITES_STATES,
    histories: onEdges(WRITES_STATES, WRITES_ACTIONS),
    judge: writesDeclared,
    wrong: [
      {
        name: "a send that writes a table it does not declare",
        at: 0,
        change: (step) => {
          step.declared = [];
        },
      },
    ],
  },
  {
    id: "treatment-outside-schema-refused",
    statement:
      "For every request outside the schema (an empty batch, a quantity of zero or less, an Orden or a shipment named " +
      "twice in a batch), it is refused as a bad request.",
    authority:
      DECISION_2026_12_19 +
      'a batch names each Orden or shipment once. src/schemas/treatment.ts: "Cada Orden de producción se envía una ' +
      'vez", "Cada envío se recibe una vez".',
    states: OUTSIDE_STATES,
    histories: onEdges(OUTSIDE_STATES, OUTSIDE_ACTIONS),
    judge: outsideSchemaRefused,
    wrong: [
      {
        name: "an empty batch refused as a fault",
        at: 0,
        change: (step) => {
          step.refusal = { code: "INTERNAL_SERVER_ERROR", message: "a database fault" };
        },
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

// ---- A reception does not wait for another shipment

const LOCKS = ["a later shipment locked", "an earlier shipment locked"] as const;
type TLock = (typeof LOCKS)[number];

interface TLockObservation {
  blocked: boolean;
  refusal: TRefusal | null;
}

// A second connection holds a lock on one shipment while a reception of the other runs. Whether it waits is read from
// the database, which lists the sessions waiting for a lock, so no clock decides it
async function receiveWhileLocked(name: TLock): Promise<TLockObservation> {
  await createWorld();
  await send({ kind: "sendPart", part: 1, quantity: 3 });
  await send({ kind: "sendPart", part: 3, quantity: 3 });
  const [received, locked] = name === LOCKS[0] ? [1, 2] : [2, 1];
  const holder = new Client({ connectionString: process.env.DATABASE_URL });
  await holder.connect();
  try {
    await holder.query("BEGIN");
    await holder.query(`SELECT id FROM ${TABLE_NAMES.shipment} WHERE id = $1 FOR UPDATE`, [locked]);
    const progress = { settled: false };
    const reception = refusalOf(send({ kind: "receive", items: [{ shipment: received, quantity: 1 }] })).finally(() => {
      progress.settled = true;
    });
    let blocked = false;
    while (!progress.settled && !blocked) {
      const { rowCount } = await holder.query(
        "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      );
      blocked = rowCount !== null && rowCount > 0;
      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await holder.query("COMMIT");
    return { blocked, refusal: await reception };
  } finally {
    await holder.query("ROLLBACK");
    await holder.end();
  }
}

const LOCK_LAW = "treatment-independent-shipments";

oracleProperty({
  id: LOCK_LAW,
  owns: ["src/trpc/treatment.ts"],
  law: {
    statement:
      "For every reception of a shipment while a concurrent request holds a lock on another shipment, the reception does " +
      "not wait for that lock, and it is accepted.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-20: receiving one shipment never waits for work on another. " +
      'src/tests/e2e/treatment.test.ts: "receiving the parts another tab receives meanwhile is rejected".',
    limits:
      "Two shipments, one lock held by a second connection. A reception that waits for a lock the law allows, the one on " +
      "its own shipment, is not run.",
  },
  histories: [...LOCKS],
  model: (): TLockObservation => ({ blocked: false, refusal: null }),
  driver: async (name: TLock, observe: (checkpoint: string, value: unknown) => void) => {
    observe(name, await receiveWhileLocked(name));
  },
  check: (name: TLock, [observation]: ReadonlyArray<Observation>, expected: TLockObservation) =>
    differs(name, LOCK_LAW, observation.value, expected, "the reception waited for a lock on another shipment") ?? pass,
  calibrations: [
    {
      name: "a reception that waited",
      law: LOCK_LAW,
      history: { enumerated: 0 },
      corrupt: (trace: ReadonlyArray<Observation>) => [
        { ...trace[0], value: { blocked: true, refusal: null } satisfies TLockObservation },
      ],
    },
  ],
});
