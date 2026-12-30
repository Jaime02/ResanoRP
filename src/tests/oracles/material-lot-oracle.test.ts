/*
This oracle owns the stock of a Lote: what src/trpc/material-lot.ts lets the receipts, edits, deletions, takes and
returns do to it, and which Lotes a new Orden de producción records as used (getPickableMaterialLotIds), checked on the
rows and certificate files after every request to the real router.

```ts
materialLot.move({ materialLotId, quantity: -4 }) // → never leaves less than 0 when 3 remain
materialLot.update({ id, unit: "package" }) // → the unit stays "bar" once stock moved
materialLot.delete({ id }) // → the Lote stays while it has a movement, also one of quantity 0
materialLot.move({ materialLotId, quantity: +1 }) // → adds nothing when the Material is deleted
materialLot.move({ materialLotId, quantity: -1 }) // → still takes from it
materialLot.move({ materialLotId, quantity: +5 }) // → 15 remain of the 10 received, when nothing was taken
productionOrder.create({ partId }) // → one 0 movement per Lote with stock of its active Materiales
materialLot.removeFromProductionOrder({ materialLotId, productionOrderId }) // → removes only those 0 movements
materialLot.move({ materialLotId: 99, quantity: -1 }) // → NOT_FOUND with the message of that Lote
materialLot.move({ materialLotId, quantity: 0 }) // → BAD_REQUEST: a use of 0 names an Orden
materialLot.create(form with a certificate) // → the file of the Lote holds those bytes, and delete removes it
```

Does a Lote taken to zero and returned still keep its unit? Its movements add up to nothing, but they were counted in it.

What remains of a Lote is never stored: it is the received quantity plus its movements, so an edit of the first and a
movement can each make it negative. A Material is inactive when it or its Materia prima is deleted. A Colada is a Lote,
which is one Colada of a Material received at once. A movement of 0 is the record that an Orden used it.

Never negative: for every sequence of receipts, takes, returns and edits, what remains of each Lote is never below 0.
Fixed by its movements: for every Lote with a movement that moved stock, its unit does not change, and for every Lote
with any movement, it stays. A Lote with only uses of 0 recorded may change its unit (decided, existing behavior). No stock for the inactive: for every inactive Material, what remains of its Lotes never
grows and it gets no new one, while a take within the stock is still accepted. Used Coladas: every new Orden records
with quantity 0, once, each Lote with stock of its active Materiales, no other request takes a movement away, and only
a removal takes away those of quantity 0, never one of an Orden that took from the Lote. Returns add: every return
without an Orden to a Lote of an active Material is accepted and grows what remains by all of it, also past what was
received, as a Lote can hold more than that.

A valid request is taken: for every request to the router inside the schema that no refusal reason applies to, it is
accepted and does what it was asked: a receipt adds that Lote, an edit sets its quantity and unit, a deletion removes it,
a take or a return adds that movement (a use of 0 an Orden already recorded adds none), a removal takes away the 0
movements of that Orden. A refusal names its reason: for every request inside the schema that a reason applies to, it is
refused with NOT_FOUND for a Lote, Orden or Material that is not there, and otherwise BAD_REQUEST, with the code and
message of a reason that applies, whichever of several the server names first. Declared writes: for every request, the
tables it changes are among those its procedure declares in `meta.writes`. Outside the schema: a receipt or an edit of a
quantity of zero or less, and a use of 0 without an Orden, are refused as a bad request. Certificate files: a Lote
received or edited with a certificate has a file with those bytes, deleting the Lote removes it, and any other request,
refused ones included, leaves the files as they were. Failed saves: a receipt whose transaction fails at commit leaves
no Lote and no certificate file. Certificate removal: a certificate that cannot be removed does not stop the deletion of
its Lote and is logged, and a deletion that goes well logs no error.

Each law is a relation between the rows before and after a request, so it holds whatever the server answers where the law
leaves it free. The histories send every request with any quantity, the whole stock included, name Lotes, Órdenes and
Materiales that are not there, and delete Órdenes. The inactive Materiales are written straight to the database, as the
app deletes none with stock. Requests sent at once run from an enumerated list, and only whether the law still holds is
observed, as either may win.

Limits: the laws leave open what a use of quantity 0 does on a Lote that was not recorded at creation, whether an Orden
that is deleted keeps its records, and which reason is named first when several apply. The writes a procedure declares
are only judged to cover the tables a request changes, not to be all written by it, as the CI audit report checks that
across the suite. A change of unit at once with a take is run with the change held at each statement of the take.
*/
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import type { AnyRouter } from "@trpc/server";
import { asc, eq, getTableName, sql } from "drizzle-orm";
import fc from "fast-check";
import { vi } from "vitest";

import type { TProcedureMeta } from "@/trpc";
import { MaterialLotUnit } from "@/types/material-lot";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { interleave } = await import("./interleave");
const {
  MATERIAL_LOT_NOT_FOUND_MESSAGE,
  MATERIAL_LOT_NOT_USED_BY_PRODUCTION_ORDER_MESSAGE,
  MATERIAL_LOT_OF_DELETED_PRODUCTION_ORDER_MESSAGE,
  MATERIAL_LOT_RECEIVED_BELOW_TAKEN_MESSAGE,
  MATERIAL_LOT_STOCK_EXCEEDED_MESSAGE,
  MATERIAL_LOT_TAKEN_BY_PRODUCTION_ORDER_MESSAGE,
  MATERIAL_LOT_UNIT_WITH_MOVEMENTS_MESSAGE,
  MATERIAL_LOT_WITH_MOVEMENTS_MESSAGE,
  MATERIAL_LOT_WITHOUT_STOCK_MESSAGE,
} = await import("@/messages/material-lot");
const { INACTIVE_MATERIAL_DELETED_MESSAGE, INACTIVE_RAW_MATERIAL_DELETED_MESSAGE, MATERIAL_NOT_FOUND_MESSAGE } =
  await import("@/messages/material");
const { PRODUCTION_ORDER_NOT_FOUND_MESSAGE } = await import("@/messages/production-order");
const { appRouter } = await import("@/trpc/app-router");
const { default: logger } = await import("@/logging/logger");
const { LogMessages } = await import("@/logging/types");

const loggedErrors = vi.spyOn(logger, "error").mockImplementation(() => logger);

const UNITS = [MaterialLotUnit.Bar, MaterialLotUnit.Package];
// Material n is of Materia prima n, and these are the Materiales of each Artículo
const PART_MATERIALS: Record<number, Array<number>> = { 1: [1, 2], 2: [1] };
const RECEIVED_AT = "2026-01-01";
const NO_SUCH_ID = 99;

type TTable = "material" | "rawMaterial";
// Requests that name a row that is not there, or an Orden that does not use the Lote
type TStray = "edit" | "deleteLot" | "move" | "remove" | "moveOrder" | "removeOrder" | "removeUnused";
type TAction =
  | { kind: "stray"; request: TStray }
  | { kind: "receive"; material: number; quantity: number; unit: number; certificate: boolean }
  | { kind: "edit"; lot: number; quantity: number; unit: number; certificate: boolean }
  | { kind: "deleteLot"; lot: number }
  | { kind: "move"; lot: number; quantity: number | "all"; order: number | null }
  | { kind: "remove"; movement: number }
  | { kind: "createOrder"; part: number }
  | { kind: "setOrder"; order: number; deleted: boolean }
  | { kind: "setMaterial"; table: TTable; id: number; deleted: boolean };

interface TMovement {
  order: number | null;
  quantity: number;
}
interface TLot {
  id: number;
  material: number;
  unit: MaterialLotUnit;
  received: number;
  certificate: string | null;
  movements: Array<TMovement>;
}
interface TState {
  lots: Array<TLot>;
  orders: Array<{ id: number; deleted: boolean }>;
  inactive: Array<number>;
  // What makes each inactive Material so: itself or its Materia prima
  inactiveBy: Array<{ material: number; by: Array<TTable> }>;
  // Every certificate file on disk, by the Lote it is named after
  files: Array<{ lot: number; text: string }>;
}

// The action with its positions made into the rows they name
type TRequest =
  | Extract<TAction, { kind: "receive" | "createOrder" | "setMaterial" }>
  | { kind: "edit"; lot: number; quantity: number; unit: number; certificate: boolean }
  | { kind: "deleteLot"; lot: number }
  | { kind: "move"; lot: number; quantity: number; order: number | null }
  | { kind: "remove"; lot: number; order: number }
  | { kind: "setOrder"; order: number; deleted: boolean };

interface TRefusal {
  code: string;
  message: string;
}
interface TStep {
  request: TRequest | null;
  accepted: boolean;
  refusal: TRefusal | null;
  // The item the router returned, or null when it returned none
  returned: unknown;
  state: TState;
  // The text of the certificate the request uploaded, or null when it uploaded none
  sent: string | null;
  // The tables the request changed, and the ones its procedure declares it writes; null for a request that is no Lote procedure
  changed: Array<string>;
  declared: Array<string> | null;
}

// ---- The driver ----

const pick = <TItem>(items: Array<TItem>, position: number): TItem | undefined => items[position % items.length];
const remaining = ({ received, movements }: TLot) => movements.reduce((sum, { quantity }) => sum + quantity, received);

function toStrayRequest(state: TState, request: TStray): TRequest {
  const lot = state.lots.at(-1)?.id ?? NO_SUCH_ID;
  const order = state.orders.at(-1)?.id ?? NO_SUCH_ID;
  switch (request) {
    case "edit":
      return { kind: "edit", lot: NO_SUCH_ID, quantity: 1, unit: 0, certificate: false };
    case "deleteLot":
      return { kind: "deleteLot", lot: NO_SUCH_ID };
    case "move":
      return { kind: "move", lot: NO_SUCH_ID, quantity: -1, order: null };
    case "remove":
      return { kind: "remove", lot: NO_SUCH_ID, order: state.orders[0]?.id ?? NO_SUCH_ID };
    case "moveOrder":
      return { kind: "move", lot, quantity: 0, order: NO_SUCH_ID };
    case "removeOrder":
      return { kind: "remove", lot, order: NO_SUCH_ID };
    case "removeUnused":
      return { kind: "remove", lot, order };
  }
}

function toRequest(state: TState, action: TAction): TRequest | null {
  switch (action.kind) {
    case "stray":
      return toStrayRequest(state, action.request);
    case "receive":
    case "createOrder":
    case "setMaterial":
      return action;
    case "edit":
    case "deleteLot": {
      const lot = pick(state.lots, action.lot);
      return lot ? { ...action, lot: lot.id } : null;
    }
    case "move": {
      const lot = pick(state.lots, action.lot);
      const order = action.order === null ? null : (pick(state.orders, action.order)?.id ?? null);
      return lot ? { ...action, lot: lot.id, order, quantity: getQuantity(lot, action.quantity) } : null;
    }
    case "remove": {
      const records = state.lots.flatMap((lot) =>
        lot.movements.flatMap(({ order }) => (order === null ? [] : [{ lot: lot.id, order }])),
      );
      const record = pick(records, action.movement);
      return record ? { kind: "remove", ...record } : null;
    }
    case "setOrder": {
      const order = pick(state.orders, action.order);
      return order ? { ...action, order: order.id } : null;
    }
  }
}

const getQuantity = (lot: TLot, quantity: number | "all") => (quantity === "all" ? -remaining(lot) : quantity);

const certificatePath = (lotId: number) => path.join(process.env.MATERIAL_CERTIFICATE_ROOT_PATH!, `${lotId}.pdf`);

function lotForm(values: { quantity: number; unit: number; certificate: boolean }, text: string) {
  const form = new FormData();
  form.set("receivedAt", RECEIVED_AT);
  form.set("receivedQuantity", String(values.quantity));
  form.set("unit", UNITS[values.unit]);
  if (values.certificate) form.set("certificate", new File([text], "certificate.pdf"));
  return form;
}

async function send(request: TRequest, step: number) {
  const caller = getCaller(true);
  switch (request.kind) {
    case "receive": {
      const form = lotForm(request, `step ${step}`);
      form.set("materialId", String(request.material));
      return caller.materialLot.create(form);
    }
    case "edit": {
      const form = lotForm(request, `step ${step}`);
      form.set("id", String(request.lot));
      return caller.materialLot.update(form);
    }
    case "deleteLot":
      return caller.materialLot.delete({ id: request.lot });
    case "move":
      return caller.materialLot.move({
        materialLotId: request.lot,
        productionOrderId: request.order,
        quantity: request.quantity,
      });
    case "remove":
      return caller.materialLot.removeFromProductionOrder({
        materialLotId: request.lot,
        productionOrderId: request.order,
      });
    case "createOrder":
      return caller.productionOrder.create({
        partId: request.part,
        quantity: 1,
        sellOrderLineId: null,
        notes: null,
        qualityControl: false,
        urgent: false,
      });
    case "setOrder":
      return request.deleted
        ? caller.productionOrder.delete({ id: request.order })
        : caller.productionOrder.restore({ id: request.order });
    case "setMaterial": {
      const table = request.table === "material" ? schema.dbTableMaterial : schema.dbTableRawMaterial;
      return db
        .update(table)
        .set({ deletedAt: request.deleted ? new Date() : null })
        .where(eq(table.id, request.id));
    }
  }
}

// Whether the router took the request. A refusal is a TRPCError, and anything else is a fault of the driver
async function accepts(request: Promise<unknown>) {
  try {
    await request;
    return true;
  } catch (error) {
    if (!(error instanceof TRPCError)) throw error;
    return false;
  }
}

function readFiles() {
  const root = process.env.MATERIAL_CERTIFICATE_ROOT_PATH!;
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .map((name) => ({ lot: Number.parseInt(name, 10), text: fs.readFileSync(path.join(root, name), "utf8") }))
    .sort((first, second) => first.lot - second.lot);
}

async function readState(): Promise<TState> {
  const lots = await db.query.dbTableMaterialLot.findMany({ orderBy: { id: "asc" } });
  const movements = await db.query.dbTableMaterialLotMovement.findMany({ orderBy: { id: "asc" } });
  const orders = await db.query.dbTableProductionOrder.findMany({ orderBy: { id: "asc" } });
  const materials = await db.query.dbTableMaterial.findMany({ orderBy: { id: "asc" } });
  const rawMaterials = await db.query.dbTableRawMaterial.findMany();
  const inactiveBy = materials
    .map(({ id, deletedAt, rawMaterialId }) => ({
      material: id,
      by: [
        ...(deletedAt !== null ? (["material"] as const) : []),
        ...(rawMaterials.find((raw) => raw.id === rawMaterialId)!.deletedAt !== null ? (["rawMaterial"] as const) : []),
      ],
    }))
    .filter(({ by }) => by.length > 0);
  return {
    lots: lots.map((lot) => ({
      id: lot.id,
      material: lot.materialId,
      unit: lot.unit,
      received: lot.receivedQuantity,
      certificate:
        lot.hasCertificate && fs.existsSync(certificatePath(lot.id))
          ? fs.readFileSync(certificatePath(lot.id), "utf8")
          : null,
      movements: movements
        .filter(({ materialLotId }) => materialLotId === lot.id)
        .map(({ productionOrderId, quantity }) => ({ order: productionOrderId, quantity })),
    })),
    orders: orders.map(({ id, deletedAt }) => ({ id, deleted: deletedAt !== null })),
    inactive: inactiveBy.map(({ material }) => material),
    inactiveBy,
    files: readFiles(),
  };
}

async function createWorld() {
  await resetDatabase();
  fs.rmSync(process.env.MATERIAL_CERTIFICATE_ROOT_PATH!, { force: true, recursive: true });
  await db.insert(schema.dbTableRawMaterial).values([{ name: "a" }, { name: "b" }]);
  await db.insert(schema.dbTableMaterial).values([
    { rawMaterialId: 1, width: "1" },
    { rawMaterialId: 2, width: "2" },
  ]);
  await db.insert(schema.dbTablePart).values([{ description: "a" }, { description: "b" }]);
  await db
    .insert(schema.dbTablePartMaterial)
    .values(
      Object.entries(PART_MATERIALS).flatMap(([part, materials]) =>
        materials.map((materialId) => ({ partId: Number(part), materialId })),
      ),
    );
}

// The fields of the row a request returns that the laws read, as plain data
function plainItem(request: TRequest, value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("item" in value)) return null;
  const { item } = value;
  if (request.kind === "receive" || request.kind === "edit" || request.kind === "deleteLot") {
    const { id, materialId, unit, receivedQuantity, hasCertificate } = item as {
      id: number;
      materialId: number;
      unit: MaterialLotUnit;
      receivedQuantity: number;
      hasCertificate: boolean;
    };
    return { id, materialId, unit, receivedQuantity, hasCertificate };
  }
  if (request.kind === "move" || request.kind === "remove") {
    const { materialLotId, productionOrderId, quantity } = item as {
      materialLotId: number;
      productionOrderId: number | null;
      quantity: number;
    };
    return { materialLotId, productionOrderId, quantity };
  }
  return null;
}

type TLotRequest = Extract<TRequest, { kind: "receive" | "edit" | "deleteLot" | "move" | "remove" }>;
const isLotRequest = (request: TRequest | null): request is TLotRequest =>
  request !== null && ["receive", "edit", "deleteLot", "move", "remove"].includes(request.kind);

// A refusal is a TRPCError. Anything else a Lote request throws is observed as a fault, which no law accepts
const FAULT_CODE = "UNEXPECTED_ERROR";

async function settle(request: TRequest, step: number) {
  try {
    return { refusal: null, returned: plainItem(request, await send(request, step)) };
  } catch (error) {
    if (!(error instanceof TRPCError) && !isLotRequest(request)) throw error;
    const refusal =
      error instanceof TRPCError
        ? { code: error.code, message: error.message }
        : { code: FAULT_CODE, message: String(error) };
    return { refusal, returned: null };
  }
}

const TABLES = [
  schema.dbTableMaterialLot,
  schema.dbTableMaterialLotMovement,
  schema.dbTableMaterial,
  schema.dbTableRawMaterial,
  schema.dbTableProductionOrder,
];

// Every row of the tables a request may write, by table name
async function readRows() {
  return Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => [getTableName(table), await db.select().from(table).orderBy(asc(table.id))]),
    ),
  );
}

const PROCEDURES = {
  receive: "create",
  edit: "update",
  deleteLot: "delete",
  move: "move",
  remove: "removeFromProductionOrder",
} satisfies Record<TLotRequest["kind"], string>;

// The tables the procedure of a request declares in its `writes` meta, or null for a request that is no Lote procedure
function getDeclared(request: TRequest | null) {
  if (!isLotRequest(request)) return null;
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Partial<
    Record<string, { _def: { meta?: TProcedureMeta } }>
  >;
  return (procedures[`materialLot.${PROCEDURES[request.kind]}`]?._def.meta?.writes ?? []).map(getTableName);
}

async function driver(actions: Array<TAction>, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld();
  let state = await readState();
  let rows = await readRows();
  for (const [index, action] of actions.entries()) {
    const request = toRequest(state, action);
    const { refusal, returned } =
      request === null ? { refusal: null, returned: null } : await settle(request, index + 1);
    state = await readState();
    const rowsAfter = await readRows();
    const changed = Object.keys(rows).filter((table) => !isDeepStrictEqual(rows[table], rowsAfter[table]));
    rows = rowsAfter;
    observe(`after action ${index + 1} (${action.kind})`, {
      request,
      accepted: request !== null && refusal === null,
      refusal,
      returned,
      state,
      sent: request !== null && "certificate" in request && request.certificate ? `step ${index + 1}` : null,
      changed,
      declared: getDeclared(request),
    } satisfies TStep);
  }
}

// ---- The laws, each a relation between the rows before and after a request ----

const EMPTY: TState = { lots: [], orders: [], inactive: [], inactiveBy: [], files: [] };
const getSteps = (observations: ReadonlyArray<Observation>) =>
  observations.map(({ checkpoint, value }, index) => ({
    ...(value as TStep),
    checkpoint,
    before: index === 0 ? EMPTY : (observations[index - 1].value as TStep).state,
  }));
type TJudged = ReturnType<typeof getSteps>[number];

const getLot = (state: TState, id: number) => state.lots.find((lot) => lot.id === id);
const movedStock = (lot: TLot) => lot.movements.some(({ quantity }) => quantity !== 0);
const getRecords = (state: TState) =>
  state.lots.flatMap((lot) => lot.movements.map((movement) => ({ lot: lot.id, ...movement })));

function neverNegative({ state }: TJudged) {
  const lot = state.lots.find((each) => remaining(each) < 0);
  return lot ? `Lote ${lot.id} has ${remaining(lot)} left` : null;
}

function fixedByItsMovements({ before, state }: TJudged) {
  for (const lot of before.lots) {
    if (lot.movements.length === 0) continue;
    const after = getLot(state, lot.id);
    if (!after) return `Lote ${lot.id} was deleted with movements`;
    if (movedStock(lot) && after.unit !== lot.unit) return `Lote ${lot.id} changed unit after its stock moved`;
    if (lot.certificate !== null && after.certificate === null) return `Lote ${lot.id} lost its certificate`;
  }
  return null;
}

function noStockForTheInactive({ request, accepted, before, state }: TJudged) {
  for (const lot of state.lots) {
    if (!before.inactive.includes(lot.material)) continue;
    const was = getLot(before, lot.id);
    if (!was) return `the inactive Material ${lot.material} got the new Lote ${lot.id}`;
    if (remaining(lot) > remaining(was)) return `Lote ${lot.id} of an inactive Material got stock`;
  }
  if (request?.kind !== "move" || request.quantity >= 0) return null;
  const lot = getLot(before, request.lot);
  if (lot === undefined || !before.inactive.includes(lot.material) || remaining(lot) + request.quantity < 0)
    return null;
  const left = remaining(getLot(state, lot.id)!);
  return accepted && left === remaining(lot) + request.quantity
    ? null
    : `the take of ${-request.quantity} of the ${remaining(lot)} of an inactive Material did not happen`;
}

const isDirectReturn = (step: TJudged) =>
  isMove(step, (lot, quantity, order) => quantity > 0 && order === null && !isInactive(step, lot));

function returnsAdd(step: TJudged) {
  const { request, accepted, before, state } = step;
  if (request?.kind !== "move" || !isDirectReturn(step)) return null;
  const lot = getLot(before, request.lot)!;
  return accepted && remaining(getLot(state, lot.id)!) === remaining(lot) + request.quantity
    ? null
    : `the return of ${request.quantity} to the ${remaining(lot)} of ${lot.received} received did not happen`;
}

// The movements of rows that are in first and not in second, one for one
function without(first: ReturnType<typeof getRecords>, second: ReturnType<typeof getRecords>) {
  const left = second.map((record) => JSON.stringify(record));
  return first.filter((record) => {
    const index = left.indexOf(JSON.stringify(record));
    if (index >= 0) left.splice(index, 1);
    return index < 0;
  });
}

const getNewOrder = ({ before, state }: TJudged) =>
  state.orders.find(({ id }) => !before.orders.some((order) => order.id === id))!.id;

function getExpectedUses({ before }: TJudged, part: number, order: number) {
  return before.lots
    .filter(
      (lot) =>
        remaining(lot) > 0 && PART_MATERIALS[part].includes(lot.material) && !before.inactive.includes(lot.material),
    )
    .map((lot) => ({ lot: lot.id, order, quantity: 0 }));
}

function usedColadas(recorded: Set<string>, step: TJudged) {
  const { request, accepted, before, state } = step;
  const [had, has] = [getRecords(before), getRecords(state)];
  const gone = without(had, has);
  const isOfRemoval = (record: { lot: number; order: number | null; quantity: number }) =>
    request?.kind === "remove" && record.lot === request.lot && record.order === request.order && record.quantity === 0;
  if (!gone.every(isOfRemoval)) return `a movement that no removal of it names was taken away: ${JSON.stringify(gone)}`;

  if (request?.kind === "createOrder") {
    if (!accepted) return "the Orden was not created";
    const order = getNewOrder(step);
    const expected = getExpectedUses(step, request.part, order);
    const added = without(has, had);
    if (without(added, expected).length > 0 || without(expected, added).length > 0) {
      return `Orden ${order} recorded ${JSON.stringify(added)}, not ${JSON.stringify(expected)}`;
    }
    for (const use of expected) recorded.add(`${use.lot}:${use.order}`);
  }
  if (request?.kind === "remove") {
    const ofPair = had.filter(({ lot, order }) => lot === request.lot && order === request.order);
    const isTaken = ofPair.some(({ quantity }) => quantity !== 0);
    const isDeletedOrder = before.orders.some(({ id, deleted }) => id === request.order && deleted);
    if (isTaken && gone.length > 0) return "the record of an Orden that took from the Lote was removed";
    if (ofPair.length > 0 && !isTaken && !isDeletedOrder && (!accepted || gone.length !== ofPair.length)) {
      return "the unused record was not removed";
    }
  }
  const twice = [...recorded].find(
    (pair) => has.filter(({ lot, order, quantity }) => `${lot}:${order}` === pair && quantity === 0).length > 1,
  );
  return twice === undefined ? null : `the Lote:Orden ${twice} is recorded twice`;
}

const INACTIVE_MESSAGES = {
  material: INACTIVE_MATERIAL_DELETED_MESSAGE,
  rawMaterial: INACTIVE_RAW_MATERIAL_DELETED_MESSAGE,
} satisfies Record<TTable, string>;

// A quantity of zero or less is no receipt, and a use of 0 needs an Orden
function isOutsideSchema({ request }: TJudged) {
  switch (request?.kind) {
    case "receive":
    case "edit":
      return request.quantity <= 0;
    case "move":
      return request.quantity === 0 && request.order === null;
    default:
      return false;
  }
}

const RECEIVE_MATERIAL_MISSING = "a receipt of a Material that is not there";
const RECEIVE_MATERIAL_INACTIVE = "a receipt of an inactive Material";
const EDIT_LOT_MISSING = "an edit of a Lote that is not there";
const EDIT_UNIT = "a unit change of a Lote taken from";
const EDIT_MATERIAL_INACTIVE = "more received on an inactive Material";
const EDIT_BELOW_TAKEN = "a received quantity below what was taken";
const DELETE_LOT_MISSING = "a deletion of a Lote that is not there";
const DELETE_WITH_MOVEMENTS = "a deletion of a Lote with movements";
const MOVE_LOT_MISSING = "a movement of a Lote that is not there";
const MOVE_MATERIAL_INACTIVE = "a return to an inactive Material";
const MOVE_WITHOUT_STOCK = "a movement of a Lote with nothing left";
const MOVE_STOCK_EXCEEDED = "a take of more than what remains";
const MOVE_ORDER_MISSING = "a movement for an Orden that is not there";
const REMOVE_LOT_MISSING = "a removal from a Lote that is not there";
const REMOVE_ORDER_MISSING = "a removal for an Orden that is not there";
const REMOVE_ORDER_DELETED = "a removal for a deleted Orden";
const REMOVE_NOT_USED = "a removal for an Orden that does not use the Lote";
const REMOVE_TAKEN = "a removal for an Orden that took from the Lote";
const REASONS = [
  RECEIVE_MATERIAL_MISSING,
  RECEIVE_MATERIAL_INACTIVE,
  EDIT_LOT_MISSING,
  EDIT_UNIT,
  EDIT_MATERIAL_INACTIVE,
  EDIT_BELOW_TAKEN,
  DELETE_LOT_MISSING,
  DELETE_WITH_MOVEMENTS,
  MOVE_LOT_MISSING,
  MOVE_MATERIAL_INACTIVE,
  MOVE_WITHOUT_STOCK,
  MOVE_STOCK_EXCEEDED,
  MOVE_ORDER_MISSING,
  REMOVE_LOT_MISSING,
  REMOVE_ORDER_MISSING,
  REMOVE_ORDER_DELETED,
  REMOVE_NOT_USED,
  REMOVE_TAKEN,
] as const;

interface TReason extends TRefusal {
  reason: (typeof REASONS)[number];
}

const badRequest = (reason: TReason["reason"], message: string): TReason => ({ code: "BAD_REQUEST", message, reason });
const notFound = (reason: TReason["reason"], message: string): TReason => ({ code: "NOT_FOUND", message, reason });

// Every reason the request may be refused for, over the rows before it. Which of several the server names first is not
// promised, so a refusal may carry the message of any of them
function getReasons({ request, before }: TJudged): Array<TReason> {
  if (!isLotRequest(request)) return [];
  const inactive = (reason: TReason["reason"], materialId: number) =>
    (before.inactiveBy.find(({ material }) => material === materialId)?.by ?? []).map((cause) =>
      badRequest(reason, INACTIVE_MESSAGES[cause]),
    );
  if (request.kind === "receive") {
    return request.material === NO_SUCH_ID
      ? [notFound(RECEIVE_MATERIAL_MISSING, MATERIAL_NOT_FOUND_MESSAGE(request.material))]
      : inactive(RECEIVE_MATERIAL_INACTIVE, request.material);
  }
  const lot = getLot(before, request.lot);
  const missing = (reason: TReason["reason"]) =>
    lot === undefined ? [notFound(reason, MATERIAL_LOT_NOT_FOUND_MESSAGE(request.lot))] : [];
  switch (request.kind) {
    case "edit": {
      if (lot === undefined) return missing(EDIT_LOT_MISSING);
      const taken = lot.received - remaining(lot);
      return [
        ...(UNITS[request.unit] !== lot.unit && movedStock(lot)
          ? [badRequest(EDIT_UNIT, MATERIAL_LOT_UNIT_WITH_MOVEMENTS_MESSAGE)]
          : []),
        ...(request.quantity > lot.received ? inactive(EDIT_MATERIAL_INACTIVE, lot.material) : []),
        ...(request.quantity < taken
          ? [badRequest(EDIT_BELOW_TAKEN, MATERIAL_LOT_RECEIVED_BELOW_TAKEN_MESSAGE(taken))]
          : []),
      ];
    }
    case "deleteLot":
      if (lot === undefined) return missing(DELETE_LOT_MISSING);
      return lot.movements.length > 0 ? [badRequest(DELETE_WITH_MOVEMENTS, MATERIAL_LOT_WITH_MOVEMENTS_MESSAGE)] : [];
    case "move": {
      if (lot === undefined) return missing(MOVE_LOT_MISSING);
      return [
        ...(request.quantity > 0 ? inactive(MOVE_MATERIAL_INACTIVE, lot.material) : []),
        ...(request.quantity <= 0 && remaining(lot) === 0
          ? [badRequest(MOVE_WITHOUT_STOCK, MATERIAL_LOT_WITHOUT_STOCK_MESSAGE)]
          : []),
        ...(remaining(lot) + request.quantity < 0
          ? [badRequest(MOVE_STOCK_EXCEEDED, MATERIAL_LOT_STOCK_EXCEEDED_MESSAGE(remaining(lot)))]
          : []),
        ...(request.order !== null && !before.orders.some(({ id }) => id === request.order)
          ? [notFound(MOVE_ORDER_MISSING, PRODUCTION_ORDER_NOT_FOUND_MESSAGE(request.order))]
          : []),
      ];
    }
    case "remove": {
      const order = before.orders.find(({ id }) => id === request.order);
      const absent = [
        ...missing(REMOVE_LOT_MISSING),
        ...(order === undefined
          ? [notFound(REMOVE_ORDER_MISSING, PRODUCTION_ORDER_NOT_FOUND_MESSAGE(request.order))]
          : []),
      ];
      // A row that is not there is named as such, not as unused by the other
      if (absent.length > 0) return absent;
      const pair = (lot?.movements ?? []).filter(({ order: of }) => of === request.order);
      return [
        ...(order?.deleted === true
          ? [badRequest(REMOVE_ORDER_DELETED, MATERIAL_LOT_OF_DELETED_PRODUCTION_ORDER_MESSAGE)]
          : []),
        ...(pair.length === 0 ? [notFound(REMOVE_NOT_USED, MATERIAL_LOT_NOT_USED_BY_PRODUCTION_ORDER_MESSAGE)] : []),
        ...(pair.some(({ quantity }) => quantity !== 0)
          ? [badRequest(REMOVE_TAKEN, MATERIAL_LOT_TAKEN_BY_PRODUCTION_ORDER_MESSAGE)]
          : []),
      ];
    }
  }
}

const withoutCertificates = (lots: Array<TLot>) => lots.map(({ certificate: _certificate, ...lot }) => lot);
// -0 and 0 are the same quantity, as the database stores one
const same = (first: unknown, second: unknown) => JSON.stringify(first) === JSON.stringify(second);

// What a request that was taken left behind in the Lotes and their movements
function notDoneAsAsked({ request, before, state }: TJudged) {
  if (!isLotRequest(request)) return null;
  const had = withoutCertificates(before.lots);
  const has = withoutCertificates(state.lots);
  const change = (id: number, update: (lot: (typeof had)[number]) => (typeof had)[number]) =>
    had.map((lot) => (lot.id === id ? update(lot) : lot));
  let expected: typeof had;
  switch (request.kind) {
    case "receive": {
      const added = has.filter(({ id }) => !had.some((lot) => lot.id === id));
      const [lot] = added;
      const holds =
        added.length === 1 &&
        lot.material === request.material &&
        lot.unit === UNITS[request.unit] &&
        lot.received === request.quantity &&
        lot.movements.length === 0;
      return holds &&
        same(
          has.filter(({ id }) => id !== lot.id),
          had,
        )
        ? null
        : `the receipt wrote the Lotes ${JSON.stringify(added)}, not one of ${request.quantity} of Material ${request.material}`;
    }
    case "edit":
      expected = change(request.lot, (lot) => ({ ...lot, received: request.quantity, unit: UNITS[request.unit] }));
      break;
    case "deleteLot":
      expected = had.filter(({ id }) => id !== request.lot);
      break;
    case "move": {
      const recorded =
        request.quantity === 0 && getLot(before, request.lot)!.movements.some(({ order }) => order === request.order);
      expected = recorded
        ? had
        : change(request.lot, (lot) => ({
            ...lot,
            movements: [...lot.movements, { order: request.order, quantity: request.quantity }],
          }));
      break;
    }
    case "remove":
      expected = change(request.lot, (lot) => ({
        ...lot,
        movements: lot.movements.filter(({ order }) => order !== request.order),
      }));
      break;
  }
  return same(has, expected)
    ? null
    : `the ${request.kind} left ${JSON.stringify(has)}, not ${JSON.stringify(expected)}`;
}

function validRequestTaken(step: TJudged) {
  const { request, refusal } = step;
  if (!isLotRequest(request) || isOutsideSchema(step) || getReasons(step).length > 0) return null;
  return refusal === null
    ? notDoneAsAsked(step)
    : `the valid ${request.kind} was refused with ${refusal.code}: ${refusal.message}`;
}

function refusalNamed(step: TJudged) {
  const { request, refusal } = step;
  if (!isLotRequest(request) || isOutsideSchema(step)) return null;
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
    : `the ${step.request?.kind} outside the schema was ${step.refusal === null ? "accepted" : `refused with ${step.refusal.code}`}`;
}

function writesDeclared({ changed, declared }: TJudged) {
  const undeclared = declared === null ? undefined : changed.find((table) => !declared.includes(table));
  return undeclared === undefined ? null : `the request wrote ${undeclared}, which its procedure does not declare`;
}

// The files after a request: those before, with the one an accepted receipt or edit uploaded, less that of a deleted Lote
function certificateFiles({ request, accepted, returned, sent, before, state }: TJudged) {
  let expected = before.files;
  if (accepted && request?.kind === "deleteLot") expected = expected.filter(({ lot }) => lot !== request.lot);
  if (accepted && sent !== null && (request?.kind === "receive" || request?.kind === "edit")) {
    const lot = request.kind === "edit" ? request.lot : (returned as { id: number } | null)?.id;
    if (lot === undefined) return "an accepted receipt returned no Lote";
    expected = [...expected.filter((file) => file.lot !== lot), { lot, text: sent }].sort(
      (first, second) => first.lot - second.lot,
    );
  }
  if (!isDeepStrictEqual(state.files, expected)) {
    return `the files are ${JSON.stringify(state.files)}, not ${JSON.stringify(expected)}`;
  }
  // The screen offers the file of a Lote only when the Lote says it has one
  const hidden = state.lots.find(
    ({ id, certificate }) => certificate !== (state.files.find((file) => file.lot === id)?.text ?? null),
  );
  return hidden === undefined ? null : `Lote ${hidden.id} does not say it has its certificate file`;
}

// ---- The histories ----

const position = fc.nat({ max: 5 });
const material = fc.constantFrom(1, 2);
const unit = fc.nat({ max: UNITS.length - 1 });
const action = <TKind extends TAction["kind"]>(kind: TKind) => ({ kind: fc.constant(kind) });
const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      ...action("receive"),
      material: fc.oneof({ weight: 8, arbitrary: material }, { weight: 1, arbitrary: fc.constant(NO_SUCH_ID) }),
      quantity: fc.integer({ min: -1, max: 4 }),
      unit,
      certificate: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      ...action("edit"),
      lot: position,
      quantity: fc.integer({ min: -1, max: 5 }),
      unit,
      certificate: fc.boolean(),
    }),
  },
  { weight: 1, arbitrary: fc.record({ ...action("deleteLot"), lot: position }) },
  {
    weight: 5,
    arbitrary: fc.record({
      ...action("move"),
      lot: position,
      quantity: fc.oneof(fc.integer({ min: -4, max: 4 }), fc.constant("all" as const)),
      order: fc.option(position, { nil: null }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ ...action("remove"), movement: position }) },
  {
    weight: 2,
    arbitrary: fc.record({
      ...action("stray"),
      request: fc.constantFrom<TStray>(
        "edit",
        "deleteLot",
        "move",
        "remove",
        "moveOrder",
        "removeOrder",
        "removeUnused",
      ),
    }),
  },
  { weight: 2, arbitrary: fc.record({ ...action("createOrder"), part: material }) },
  { weight: 1, arbitrary: fc.record({ ...action("setOrder"), order: position, deleted: fc.boolean() }) },
  {
    weight: 2,
    arbitrary: fc.record({
      ...action("setMaterial"),
      table: fc.constantFrom<TTable>("material", "rawMaterial"),
      id: material,
      deleted: fc.boolean(),
    }),
  },
);

const receive = (of: number, quantity = 3, certificate = false): TAction => ({
  kind: "receive",
  material: of,
  quantity,
  unit: 0,
  certificate,
});
const edit = (lot: number, quantity: number, unitIndex = 0, certificate = false): TAction => ({
  kind: "edit",
  lot,
  quantity,
  unit: unitIndex,
  certificate,
});
const move = (lot: number, quantity: number | "all", order: number | null = null): TAction => ({
  kind: "move",
  lot,
  quantity,
  order,
});

type TStates = Array<[string, (step: TJudged) => boolean]>;

const isMove = (step: TJudged, predicate: (lot: TLot, quantity: number, order: number | null) => boolean) => {
  const lot = step.request?.kind === "move" ? getLot(step.before, step.request.lot) : undefined;
  return (
    lot !== undefined && step.request?.kind === "move" && predicate(lot, step.request.quantity, step.request.order)
  );
};
const isEdit = (step: TJudged, predicate: (lot: TLot, request: Extract<TRequest, { kind: "edit" }>) => boolean) => {
  const lot = step.request?.kind === "edit" ? getLot(step.before, step.request.lot) : undefined;
  return lot !== undefined && step.request?.kind === "edit" && predicate(lot, step.request);
};
const isInactive = (step: TJudged, lot: TLot) => step.before.inactive.includes(lot.material);

interface TLawProperty {
  id: string;
  statement: string;
  authority: string;
  states: TStates;
  history: Array<TAction>;
  // The states the history enters, all of them unless said, and other histories that enter the rest
  enters?: Array<string>;
  others?: Array<{ name: string; enters: Array<string>; history: Array<TAction> }>;
  judge: () => (step: TJudged) => string | null;
  // Wrong answers the law must reject: one step of the constructed history, changed
  wrong: TWrong | Array<TWrong>;
}
interface TWrong {
  name: string;
  at: number;
  change: (step: TStep) => void;
}

const EDGES = "every edge of the law";

const getOptions = (property: TLawProperty, law: string) => ({
  histories: {
    arbitrary: fc.array(actionArbitrary, { maxLength: 24, size: "max" }),
    states: property.states.map(([name]) => name),
    runs: 4,
    bases: 1,
    fixedSeeds: [20261214],
    constructed: [
      { name: EDGES, enters: property.enters ?? property.states.map(([name]) => name), build: () => property.history },
      ...(property.others ?? []).map(({ name, enters, history }) => ({ name, enters, build: () => history })),
    ],
  },
  model: () => null,
  reached: (_actions: Array<TAction>, trace: ReadonlyArray<Observation>) => {
    const steps = getSteps(trace);
    return property.states.filter(([, entered]) => steps.some(entered)).map(([name]) => name);
  },
  driver,
  check: (_actions: Array<TAction>, observations: ReadonlyArray<Observation>) => {
    const judge = property.judge();
    for (const step of getSteps(observations)) {
      const broken = judge(step);
      if (broken !== null) return violation(step.checkpoint, broken, law);
    }
    return pass;
  },
  calibrations: [property.wrong].flat().map((wrong) => ({
    name: wrong.name,
    law,
    history: { constructed: EDGES },
    corrupt: (trace: ReadonlyArray<Observation>) => {
      const copy = structuredClone(trace) as Array<Observation>;
      wrong.change(copy[wrong.at].value as TStep);
      return copy;
    },
  })),
});

const PLAN = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T8): the law above. ";

const NEVER_NEGATIVE: TLawProperty = {
  id: "material-lot-never-negative",
  statement:
    "For every sequence of receipts, takes, returns and edits, the remaining stock of every Lote is never negative.",
  authority:
    PLAN + 'src/messages/material-lot.ts: "El Lote se quedaría con menos de 0" and "no se puede recibir menos".',
  judge: () => neverNegative,
  states: [
    ["the whole stock taken", (step) => isMove(step, (lot, quantity) => quantity < 0 && quantity === -remaining(lot))],
    ["more than the stock taken", (step) => isMove(step, (lot, quantity) => remaining(lot) + quantity < 0)],
    ["a take from an empty Lote", (step) => isMove(step, (lot, quantity) => remaining(lot) === 0 && quantity < 0)],
    ["a return", (step) => isMove(step, (_lot, quantity) => quantity > 0)],
    [
      "received lowered below what was taken",
      (step) =>
        isEdit(step, (lot, request) => request.quantity > 0 && request.quantity < lot.received - remaining(lot)),
    ],
    [
      "received lowered to what was taken",
      (step) => isEdit(step, (lot, request) => request.quantity === lot.received - remaining(lot)),
    ],
    ["a receipt of nothing", (step) => step.request?.kind === "receive" && step.request.quantity <= 0],
  ],
  // Lote 1 holds more than Lote 2, so a check that reads the wrong one shows
  history: [
    receive(2, 4),
    move(0, 4),
    receive(1, 0),
    receive(1, 3),
    { kind: "createOrder", part: 2 },
    move(1, -4),
    move(1, -2),
    edit(1, 1),
    edit(1, 2),
    move(1, -1),
    move(1, 4),
    move(1, "all"),
    move(1, -1),
  ],
  wrong: {
    name: "a take that leaves less than nothing",
    at: 3,
    change: ({ state }) => state.lots[0].movements.push({ order: null, quantity: -9 }),
  },
};

const FIXED_BY_MOVEMENTS: TLawProperty = {
  id: "material-lot-fixed-by-movements",
  statement:
    "For every Lote with a movement that moved stock, its unit cannot change, but a Lote with only uses of 0 recorded " +
    "can change it; with any movement it cannot be deleted.",
  authority:
    PLAN +
    'src/messages/material-lot.ts: "No se puede cambiar la unidad de un Lote del que se ha utilizado o devuelto ' +
    'material" and "No se puede eliminar un Lote con movimientos". A Lote with only uses of 0 recorded may change its ' +
    'unit: src/trpc/material-lot.ts "A use without taking stock is 0 in any unit", decided by Jaime Resano (GitHub ' +
    "Jaime02), 2026-12-21 (existing behavior).",
  judge: () => fixedByItsMovements,
  states: [
    [
      "a unit change of a Lote taken from",
      (step) => isEdit(step, (lot, request) => movedStock(lot) && UNITS[request.unit] !== lot.unit),
    ],
    [
      "a unit change of a Lote whose movements add up to nothing",
      (step) =>
        isEdit(
          step,
          (lot, request) => movedStock(lot) && remaining(lot) === lot.received && UNITS[request.unit] !== lot.unit,
        ),
    ],
    [
      "a unit change of a Lote only recorded as used",
      (step) =>
        step.accepted &&
        isEdit(
          step,
          (lot, request) => lot.movements.length > 0 && !movedStock(lot) && UNITS[request.unit] !== lot.unit,
        ),
    ],
    [
      "a deletion of a Lote only recorded as used",
      (step) => {
        if (step.request?.kind !== "deleteLot") return false;
        const lot = getLot(step.before, step.request.lot);
        return lot !== undefined && lot.movements.length > 0 && !movedStock(lot) && lot.certificate !== null;
      },
    ],
    [
      "an edit with a certificate of a Lote with one",
      (step) => isEdit(step, (lot, request) => request.certificate && lot.certificate !== null),
    ],
    [
      "a refused edit with a certificate",
      (step) => !step.accepted && step.request?.kind === "edit" && step.request.certificate,
    ],
    [
      "a deletion of a Lote without movements",
      (step) => step.accepted && step.request?.kind === "deleteLot" && step.before.lots.length > 0,
    ],
  ],
  history: [
    receive(1, 3, true),
    { kind: "createOrder", part: 2 },
    { kind: "deleteLot", lot: 0 },
    edit(0, 3, 1),
    move(0, -1),
    edit(0, 3, 0, true),
    edit(0, 3, 1, true),
    move(0, 1),
    edit(0, 3, 0),
    receive(2),
    { kind: "deleteLot", lot: 1 },
    receive(2),
    edit(1, 3),
    receive(2, 3, true),
    { kind: "deleteLot", lot: 2 },
    move(1, 0, 0),
    edit(1, 3, 1),
  ],
  wrong: {
    name: "the unit changed after a take",
    at: 5,
    change: ({ state }) => (state.lots[0].unit = MaterialLotUnit.Bar),
  },
};

const NO_STOCK_FOR_INACTIVE: TLawProperty = {
  id: "material-lot-no-stock-for-inactive",
  statement: "For every inactive Material, no stock is added; taking is still allowed.",
  authority:
    PLAN +
    'src/tests/e2e/material-lot.test.ts: "a Material in stock is not deleted, and a deleted one gains no stock". ' +
    'src/db/functions/material.ts: "so the Material or its Materia prima cannot be deleted while it is being used".',
  judge: () => noStockForTheInactive,
  states: [
    [
      "a receipt for a deleted Material",
      (step) => step.request?.kind === "receive" && step.before.inactive.includes(step.request.material),
    ],
    [
      "a return to an inactive Material",
      (step) => isMove(step, (lot, quantity) => quantity > 0 && isInactive(step, lot)),
    ],
    [
      "more received on an inactive Material",
      (step) => isEdit(step, (lot, request) => request.quantity > lot.received && isInactive(step, lot)),
    ],
    [
      "part of an inactive Material taken",
      (step) => isMove(step, (lot, quantity) => quantity < 0 && remaining(lot) + quantity > 0 && isInactive(step, lot)),
    ],
    [
      "all of an inactive Material taken",
      (step) =>
        isMove(step, (lot, quantity) => quantity < 0 && remaining(lot) + quantity === 0 && isInactive(step, lot)),
    ],
    [
      "a take for an Orden from an inactive Material",
      (step) => isMove(step, (lot, quantity, order) => quantity < 0 && order !== null && isInactive(step, lot)),
    ],
    [
      "a take for a deleted Orden from an inactive Material",
      (step) =>
        isMove(
          step,
          (lot, quantity, order) =>
            quantity < 0 &&
            isInactive(step, lot) &&
            step.before.orders.some(({ id, deleted }) => id === order && deleted),
        ),
    ],
  ],
  history: [
    receive(1),
    receive(2),
    { kind: "createOrder", part: 1 },
    { kind: "setMaterial", table: "material", id: 1, deleted: true },
    { kind: "setMaterial", table: "rawMaterial", id: 2, deleted: true },
    receive(1),
    receive(2),
    move(0, 1),
    move(1, 1),
    edit(0, 4),
    move(0, -1),
    move(1, -1, 0),
    move(1, "all"),
    { kind: "setOrder", order: 0, deleted: true },
    move(0, -1, 0),
    edit(0, 3, 1),
  ],
  wrong: {
    name: "stock added to a deleted Material",
    at: 9,
    change: ({ state }) => (state.lots[0].received += 1),
  },
};

const USED_COLADAS: TLawProperty = {
  id: "material-lot-used-coladas",
  statement:
    "For every new Orden, each in-stock Colada of its active Materiales is recorded once with quantity 0; only such a " +
    "record can be removed.",
  authority:
    PLAN +
    'src/tests/e2e/material-lot.test.ts: "a new Orden de producción records the Lotes with stock of its active ' +
    'Materiales, which any user removes until it takes from them" and "recording again a Colada the order already ' +
    'moved stores no new movement".',
  judge: () => {
    const recorded = new Set<string>();
    return (step) => usedColadas(recorded, step);
  },
  states: [
    [
      "an Orden with a used up Lote and an inactive Material around",
      (step) =>
        step.request?.kind === "createOrder" &&
        step.before.lots.some((lot) => remaining(lot) === 0) &&
        step.before.lots.some((lot) => remaining(lot) > 0 && isInactive(step, lot)) &&
        step.before.lots.some((lot) => remaining(lot) > 0 && !isInactive(step, lot)),
    ],
    [
      "an Orden of an Artículo that leaves out a Material",
      (step) =>
        step.request?.kind === "createOrder" &&
        step.before.lots.some((lot) => !PART_MATERIALS[(step.request as { part: number }).part].includes(lot.material)),
    ],
    [
      "a recorded Colada used again with 0",
      (step) =>
        isMove(step, (lot, quantity, order) => quantity === 0 && lot.movements.some((each) => each.order === order)),
    ],
    [
      "a use of 0 without an Orden",
      (step) => isMove(step, (_lot, quantity, order) => quantity === 0 && order === null),
    ],
    [
      "an unused record removed",
      (step) =>
        step.accepted &&
        step.request?.kind === "remove" &&
        getRecords(step.before).length - getRecords(step.state).length === 1,
    ],
    [
      "a removal of a Lote taken from",
      (step) => {
        const lot = step.request?.kind === "remove" ? getLot(step.before, step.request.lot) : undefined;
        return lot !== undefined && movedStock(lot) && !step.accepted;
      },
    ],
    [
      "a removal for a deleted Orden",
      (step) =>
        step.request?.kind === "remove" &&
        step.before.orders.some(({ id, deleted }) => deleted && id === (step.request as { order: number }).order),
    ],
  ],
  history: [
    receive(1),
    receive(1),
    receive(2),
    receive(2),
    move(1, "all"),
    { kind: "setMaterial", table: "material", id: 2, deleted: true },
    { kind: "createOrder", part: 1 },
    { kind: "setMaterial", table: "material", id: 2, deleted: false },
    { kind: "createOrder", part: 2 },
    { kind: "createOrder", part: 1 },
    move(0, 0, 0),
    move(0, 0),
    // The records are listed by Lote and then in order: Lote 1 of Órdenes 1, 2 and 3, then Lote 2, 3 and 4
    { kind: "remove", movement: 1 },
    move(0, -1, 0),
    { kind: "remove", movement: 0 },
    { kind: "setOrder", order: 2, deleted: true },
    { kind: "remove", movement: 1 },
    { kind: "setOrder", order: 2, deleted: false },
    // Removals of one Orden of a Lote while another took from it, and while it took from another Lote
    { kind: "remove", movement: 1 },
    move(3, -1, 2),
    { kind: "remove", movement: 2 },
    { kind: "setMaterial", table: "rawMaterial", id: 2, deleted: true },
    { kind: "createOrder", part: 1 },
  ],
  wrong: {
    name: "a Colada recorded twice",
    at: 8,
    change: ({ state }) => state.lots[0].movements.push({ order: 2, quantity: 0 }),
  },
};

const RETURNS_ADD: TLawProperty = {
  id: "material-lot-returns-add",
  statement:
    "For every return without an Orden to a Lote of an active Material, what remains grows by all of it, also past " +
    "what was received.",
  authority:
    "Decision by Jaime Resano (GitHub Jaime02), 2026-12-15: a Lote can hold more than it was received with. " +
    'src/tests/e2e/material-lot.test.ts: "A Lote can hold more than it was received with".',
  judge: () => returnsAdd,
  states: [
    [
      "a return to a Lote without movements",
      (step) =>
        isDirectReturn(step) && getLot(step.before, (step.request as { lot: number }).lot)!.movements.length === 0,
    ],
    [
      "a return of what was taken",
      (step) =>
        isDirectReturn(step) &&
        isMove(step, (lot, quantity) => remaining(lot) < lot.received && remaining(lot) + quantity === lot.received),
    ],
    [
      "a return past what was received",
      (step) => isDirectReturn(step) && isMove(step, (lot, quantity) => remaining(lot) + quantity > lot.received),
    ],
  ],
  history: [receive(1), move(0, 1), move(0, -2), move(0, 1), move(0, 4)],
  wrong: {
    name: "a return past what was received that adds nothing",
    at: 1,
    change: ({ state }) => state.lots[0].movements.pop(),
  },
};

function returnedWritten({ request, accepted, returned, before, state }: TJudged): string | null {
  if (!accepted || !isLotRequest(request)) return null;
  if (returned === null) return "an accepted request returned no row";
  if (request.kind === "receive" || request.kind === "edit" || request.kind === "deleteLot") {
    const row = returned as {
      id: number;
      materialId: number;
      unit: MaterialLotUnit;
      receivedQuantity: number;
      hasCertificate: boolean;
    };
    const lot = getLot(request.kind === "deleteLot" ? before : state, row.id);
    const holds =
      lot !== undefined &&
      lot.material === row.materialId &&
      lot.unit === row.unit &&
      lot.received === row.receivedQuantity &&
      (lot.certificate !== null) === row.hasCertificate;
    return holds ? null : `returned ${JSON.stringify(returned)} but the Lote is ${JSON.stringify(lot)}`;
  }
  const row = returned as { materialLotId: number; productionOrderId: number | null; quantity: number };
  const lot = getLot(request.kind === "move" ? state : before, row.materialLotId);
  const holds = lot?.movements.some(
    ({ order, quantity }) => order === row.productionOrderId && quantity === row.quantity,
  );
  return holds === true ? null : `returned ${JSON.stringify(returned)} which its Lote does not hold`;
}

const RETURNS_WRITTEN: TLawProperty = {
  id: "material-lot-returns-written",
  statement:
    "For every accepted receipt, edit, deletion, movement or removal, the item it returns is the row the database holds " +
    "after it, or held before a deletion: the Lote's Material, unit, received quantity and certificate, or the " +
    "movement's Lote, Orden and quantity.",
  authority:
    "Decision by Jaime Resano (GitHub Jaime02), 2026-12-16: the returns are promised, and 2026-12-20: also the one of a " +
    "deletion. src/trpc/material-lot.ts returns the row it writes, or deletes, as its item.",
  judge: () => returnedWritten,
  states: [
    [
      "an accepted receipt or edit",
      (step) => step.accepted && (step.request?.kind === "receive" || step.request?.kind === "edit"),
    ],
    ["an accepted deletion", (step) => step.accepted && step.request?.kind === "deleteLot"],
    [
      "an accepted movement",
      (step) => step.accepted && (step.request?.kind === "move" || step.request?.kind === "remove"),
    ],
  ],
  history: [
    receive(1),
    edit(0, 2),
    move(0, 1),
    move(0, -1),
    { kind: "createOrder", part: 1 },
    move(0, 0, 0),
    receive(2, 1, true),
    { kind: "deleteLot", lot: 1 },
  ],
  wrong: {
    name: "a returned unit the Lote does not hold",
    at: 0,
    change: ({ state }) => {
      state.lots[0].unit = MaterialLotUnit.Package;
    },
  },
};

const DECISION_2026_12_20 = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-20: ";

const stray = (request: TStray): TAction => ({ kind: "stray", request });
const removeAt = (movement: number): TAction => ({ kind: "remove", movement });
const deleteLot = (lot: number): TAction => ({ kind: "deleteLot", lot });
const setMaterial = (table: TTable, id: number, deleted = true): TAction => ({
  kind: "setMaterial",
  table,
  id,
  deleted,
});

const isValid = (step: TJudged) =>
  isLotRequest(step.request) && !isOutsideSchema(step) && getReasons(step).length === 0;
const takes = (kind: TLotRequest["kind"]) => (step: TJudged) => isValid(step) && step.request?.kind === kind;

const TAKEN_STATES: TStates = [
  ["a receipt", takes("receive")],
  ["an edit", takes("edit")],
  ["a deletion", takes("deleteLot")],
  ["a take", (step) => isValid(step) && isMove(step, (_lot, quantity) => quantity < 0)],
  ["a return", (step) => isValid(step) && isMove(step, (_lot, quantity) => quantity > 0)],
  [
    "a use of 0 recorded",
    (step) =>
      isValid(step) &&
      isMove(step, (lot, quantity, order) => quantity === 0 && !lot.movements.some((each) => each.order === order)),
  ],
  [
    "a use of 0 recorded again",
    (step) =>
      isValid(step) &&
      isMove(step, (lot, quantity, order) => quantity === 0 && lot.movements.some((each) => each.order === order)),
  ],
  ["a removal", takes("remove")],
];

const TAKEN_ACTIONS: Array<TAction> = [
  receive(1, 3, true),
  receive(2, 2),
  { kind: "createOrder", part: 1 },
  // Its Artículo leaves out Material 2, so it does not record Lote 2
  { kind: "createOrder", part: 2 },
  move(0, 0, 0),
  move(0, -1, 0),
  edit(0, 1),
  move(0, 1),
  edit(0, 4),
  move(1, 0, 1),
  // Lote 2 only has uses of 0 while Lote 1 has moved stock, so its unit may change
  edit(1, 2, 1),
  setMaterial("material", 2),
  edit(1, 2, 1),
  move(1, 0, 0),
  // The records are listed by Lote and then in order: Lote 1 of Órdenes 1, 2 and 1 again, then Lote 2 of Órdenes 1 and 2
  removeAt(4),
  receive(1, 1, true),
  deleteLot(2),
];

const REFUSED_STATES: TStates = REASONS.map((reason) => [
  reason,
  (step) => !isOutsideSchema(step) && getReasons(step).some((each) => each.reason === reason),
]);

const REFUSED_ACTIONS: Array<TAction> = [
  receive(1, 3),
  stray("edit"),
  stray("deleteLot"),
  stray("move"),
  { kind: "createOrder", part: 1 },
  stray("remove"),
  stray("moveOrder"),
  receive(NO_SUCH_ID),
  move(0, -2),
  edit(0, 3, 1),
  edit(0, 1),
  deleteLot(0),
  move(0, -4),
  move(0, "all"),
  move(0, -1),
  move(0, 0, 0),
  setMaterial("material", 1),
  receive(1),
  move(0, 1),
  edit(0, 5),
  setMaterial("rawMaterial", 2),
  receive(2),
  stray("removeOrder"),
];

const REFUSED_REMOVALS: Array<TAction> = [
  receive(1, 3),
  receive(2, 3),
  { kind: "createOrder", part: 1 },
  { kind: "createOrder", part: 2 },
  move(0, -1, 0),
  // The records are listed by Lote and then in order: Lote 1 of Órdenes 1, 2 and 1 again, then Lote 2 of Orden 1
  removeAt(0),
  { kind: "setOrder", order: 1, deleted: true },
  removeAt(1),
  { kind: "setOrder", order: 1, deleted: false },
  removeAt(1),
  stray("removeUnused"),
];

const NOT_REACHED_BY_REMOVALS = [REMOVE_ORDER_DELETED, REMOVE_NOT_USED, REMOVE_TAKEN] as const;

const OUTSIDE_STATES: TStates = [
  ["a receipt of nothing", (step) => step.request?.kind === "receive" && step.request.quantity === 0],
  ["a receipt of less than nothing", (step) => step.request?.kind === "receive" && step.request.quantity < 0],
  ["an edit to nothing", (step) => step.request?.kind === "edit" && step.request.quantity === 0],
  ["an edit to less than nothing", (step) => step.request?.kind === "edit" && step.request.quantity < 0],
  ["a use of 0 without an Orden", (step) => step.request?.kind === "move" && isOutsideSchema(step)],
];

const WRITES_STATES: TStates = [
  ["a receipt", takes("receive")],
  ["an edit", takes("edit")],
  ["a deletion", takes("deleteLot")],
  ["a movement", takes("move")],
  ["a removal", takes("remove")],
  ["a request a reason applies to", (step) => isLotRequest(step.request) && getReasons(step).length > 0],
];

const CERTIFICATE_STATES: TStates = [
  ["a receipt with a certificate", (step) => step.request?.kind === "receive" && step.sent !== null],
  ["a receipt without one", (step) => step.request?.kind === "receive" && step.sent === null],
  [
    "a certificate added to a Lote without one",
    (step) => step.sent !== null && isEdit(step, (lot) => lot.certificate === null),
  ],
  [
    "a certificate sent for a Lote with one",
    (step) => step.sent !== null && isEdit(step, (lot) => lot.certificate !== null),
  ],
  [
    "an edit without a certificate of a Lote with one",
    (step) => step.sent === null && isEdit(step, (lot) => lot.certificate !== null),
  ],
  [
    "a deletion of a Lote with a certificate",
    (step) =>
      step.request?.kind === "deleteLot" && (getLot(step.before, step.request.lot)?.certificate ?? null) !== null,
  ],
  [
    "a deletion of a Lote without one",
    (step) =>
      step.request?.kind === "deleteLot" && (getLot(step.before, step.request.lot)?.certificate ?? null) === null,
  ],
  [
    "a request with a certificate that a reason applies to",
    (step) => step.sent !== null && getReasons(step).length > 0,
  ],
  [
    "a deletion that a reason applies to of a Lote with a certificate",
    (step) =>
      step.request?.kind === "deleteLot" &&
      getReasons(step).length > 0 &&
      (getLot(step.before, step.request.lot)?.certificate ?? null) !== null,
  ],
];

const FAULT = { code: "INTERNAL_SERVER_ERROR", message: "a database fault" };

const DONE_AS_ASKED: TLawProperty = {
  id: "material-lot-valid-request-taken",
  statement:
    "For every request inside the schema that no refusal reason applies to, it is accepted and does what it was asked: " +
    "a receipt adds the Lote, an edit sets its quantity and unit, a deletion removes it, a movement adds that " +
    "movement, a removal takes away the 0 movements of the Orden.",
  authority:
    DECISION_2026_12_20 +
    "a request that names rows that are there, within the stock, is accepted. src/tests/e2e/material-lot.test.ts: " +
    '"recording again a Colada the order already moved stores no new movement".',
  judge: () => validRequestTaken,
  states: TAKEN_STATES,
  history: TAKEN_ACTIONS,
  wrong: [
    {
      name: "a valid receipt refused as a fault",
      at: 0,
      change: (step) => {
        step.accepted = false;
        step.refusal = FAULT;
      },
    },
    {
      name: "a take that wrote no movement",
      at: 3,
      change: ({ state }) => state.lots[0].movements.pop(),
    },
  ],
};

const REFUSAL_NAMED: TLawProperty = {
  id: "material-lot-refusal-named",
  statement:
    "For every request inside the schema that a refusal reason applies to, it is refused with the code and message of " +
    "a reason that applies: NOT_FOUND for a Lote, Orden or Material that is not there, BAD_REQUEST with the message " +
    "of its reason otherwise.",
  authority:
    DECISION_2026_12_20 +
    'a refusal names its reason. src/messages/material-lot.ts: "El Lote se quedaría con menos de 0", "El Lote no tiene ' +
    'material restante", "No se puede eliminar un Lote con movimientos".',
  judge: () => refusalNamed,
  states: REFUSED_STATES,
  history: REFUSED_ACTIONS,
  enters: REASONS.filter((reason) => !(NOT_REACHED_BY_REMOVALS as ReadonlyArray<string>).includes(reason)),
  others: [{ name: "removals", enters: [...NOT_REACHED_BY_REMOVALS], history: REFUSED_REMOVALS }],
  wrong: {
    name: "a refusal with another message",
    at: 1,
    change: (step) => {
      step.refusal = { code: "NOT_FOUND", message: "not found" };
    },
  },
};

const WRITES_DECLARED: TLawProperty = {
  id: "material-lot-writes-declared",
  statement: "For every request, the tables it changes are among those its procedure declares in `meta.writes`.",
  authority:
    DECISION_2026_12_20 +
    'README, "Audit checks": "a mutation wrote only the tables it declares with .meta({ writes: [dbTable…] })".',
  judge: () => writesDeclared,
  states: WRITES_STATES,
  history: [...TAKEN_ACTIONS, stray("move")],
  wrong: {
    name: "a receipt that writes a table it does not declare",
    at: 0,
    change: (step) => {
      step.declared = [];
    },
  },
};

const OUTSIDE_SCHEMA: TLawProperty = {
  id: "material-lot-outside-schema-refused",
  statement:
    "For every receipt or edit of a quantity of zero or less, and every use of 0 without an Orden, it is refused as a " +
    "bad request.",
  authority:
    DECISION_2026_12_20 +
    'src/schemas/material-lot.ts: "Una cantidad de 0 necesita una Orden de producción" and the quantity of a Lote ' +
    "above 0.",
  judge: () => outsideSchemaRefused,
  states: OUTSIDE_STATES,
  history: [receive(1, 3), receive(1, 0), receive(1, -1), edit(0, 0), edit(0, -1), move(0, 0)],
  wrong: {
    name: "a receipt of nothing refused as a fault",
    at: 1,
    change: (step) => {
      step.refusal = FAULT;
    },
  },
};

const CERTIFICATE_FILES: TLawProperty = {
  id: "material-lot-certificate-files",
  statement:
    "For every Lote received or edited with a certificate, a file holds those bytes, deleting the Lote removes it, and " +
    "any other request, a refused one included, leaves the files as they were.",
  authority:
    DECISION_2026_12_20 +
    "a Lote's certificate is the file it was uploaded with. src/trpc/material-lot.ts: \"After the commit, as a " +
    'rollback could not bring the certificate back".',
  judge: () => certificateFiles,
  states: CERTIFICATE_STATES,
  history: [
    receive(1, 3, true),
    receive(1, 3),
    edit(1, 3, 0, true),
    edit(0, 3, 0, true),
    edit(0, 4),
    move(0, -1),
    deleteLot(0),
    edit(0, 4, 1, true),
    setMaterial("material", 1),
    receive(1, 3, true),
    deleteLot(1),
    receive(2, 2),
    deleteLot(1),
  ],
  wrong: {
    name: "a file with other bytes",
    at: 0,
    change: ({ state }) => {
      state.files[0].text = "other";
    },
  },
};

for (const property of [
  NEVER_NEGATIVE,
  FIXED_BY_MOVEMENTS,
  NO_STOCK_FOR_INACTIVE,
  USED_COLADAS,
  RETURNS_ADD,
  RETURNS_WRITTEN,
  DONE_AS_ASKED,
  REFUSAL_NAMED,
  WRITES_DECLARED,
  OUTSIDE_SCHEMA,
  CERTIFICATE_FILES,
]) {
  oracleProperty({
    id: property.id,
    owns: [
      "src/trpc/material-lot.ts",
      "src/db/functions/material.ts#assertMaterialIsActive",
      "src/trpc/production-order.ts#getPickableMaterialLotIds",
      "src/db/functions/material.ts#MATERIAL_LOT_IN_STOCK_CONDITION",
    ],
    law: {
      statement: property.statement,
      authority: property.authority,
      limits: "Requests one after another, over two Materiales, two Artículos and small quantities.",
    },
    ...getOptions(property, property.id),
  });
}

// ---- The same laws for requests sent at once ----

const AT_ONCE = [
  "two takes of the whole stock",
  "a take and an edit that lowers the received",
  "a return while its Material is deleted",
  "a receipt while its Materia prima is deleted",
  "a take and the removal of the record of its Orden",
  "a take and a unit change",
] as const;
type TCase = (typeof AT_ONCE)[number];

// Each is repeated, as the requests only collide in some of the runs. The unit change is run with the unit change
// held at every statement of the take instead
const ATTEMPTS = 6;
const UNIT_CHANGE = "a take and a unit change";
const attemptsOf = (name: TCase) => (name === UNIT_CHANGE ? 1 : ATTEMPTS);

// The unit of a Lote must not change after stock moved in it, whichever of the two requests ends first
async function holdsWithUnitChange() {
  for (let pause = 0; ; pause++) {
    await createWorld();
    await send({ kind: "receive", material: 1, quantity: 3, unit: 0, certificate: false }, 0);
    const ended: Array<string> = [];
    const noting = async (name: string, request: Promise<unknown>) => {
      const accepted = await accepts(request);
      ended.push(name);
      return accepted;
    };
    const {
      outcomes: [tookStock, changedUnit],
      statements,
    } = await interleave(
      async () => noting("take", send({ kind: "move", lot: 1, quantity: -1, order: null }, 0)),
      async () => noting("edit", send({ kind: "edit", lot: 1, quantity: 3, unit: 1, certificate: false }, 0)),
      pause,
    );
    const { lots } = await readState();
    if (tookStock && changedUnit && ended[0] === "take") return false;
    if (lots[0].unit !== UNITS[changedUnit ? 1 : 0]) return false;
    if (pause >= statements) return true;
  }
}

async function holdsAtOnce(name: TCase, attempt: number) {
  await createWorld();
  const caller = getCaller(true);
  const take = async (quantity: number, order: number | null = null) =>
    send({ kind: "move", lot: 1, quantity, order }, 0);
  await send({ kind: "receive", material: 1, quantity: 3, unit: 0, certificate: false }, 0);
  if (name === UNIT_CHANGE) return holdsWithUnitChange();
  if (name === "a take and the removal of the record of its Orden") {
    await send({ kind: "createOrder", part: 2 }, 0);
    const removal = async () => {
      // The removal is the shorter of the two, so it starts later each time to land inside the take
      await new Promise((resolve) => setTimeout(resolve, attempt * 2));
      return accepts(send({ kind: "remove", lot: 1, order: 1 }, 0));
    };
    const [accepted] = await Promise.all([accepts(take(-1, 1)), removal()]);
    return !accepted || getRecords(await readState()).some(({ quantity }) => quantity === -1);
  }
  if (name === "a return while its Material is deleted") {
    await take(-3);
    await Promise.all([accepts(take(1)), accepts(caller.material.delete({ id: 1 }))]);
  } else if (name === "a receipt while its Materia prima is deleted") {
    await take(-3);
    const receipt = send({ kind: "receive", material: 1, quantity: 3, unit: 0, certificate: false }, 0);
    await Promise.all([accepts(receipt), accepts(caller.rawMaterial.delete({ id: 1 }))]);
  } else if (name === "two takes of the whole stock") {
    await Promise.all([accepts(take(-3)), accepts(take(-3))]);
  } else {
    await Promise.all([
      accepts(take(-3)),
      accepts(send({ kind: "edit", lot: 1, quantity: 1, unit: 0, certificate: false }, 0)),
    ]);
  }
  const { lots, inactive } = await readState();
  // A deletion only goes through without stock, so stock in a deleted Material was added to it
  return lots.every((lot) => remaining(lot) >= 0 && !(inactive.includes(lot.material) && remaining(lot) > 0));
}

const AT_ONCE_LAW = "material-lot-at-once";

oracleProperty({
  id: AT_ONCE_LAW,
  owns: ["src/trpc/material-lot.ts", "src/db/functions/material.ts#assertMaterialIsActive"],
  law: {
    statement:
      "For requests sent at once: what remains of a Lote is never negative, an inactive Material gets no stock, the " +
      "record of a take is not removed, and the unit of a Lote does not change after a take, whichever ends first.",
    authority:
      PLAN +
      'src/trpc/material-lot.ts: "Locked, so two movements of the same Lote at once cannot both pass the stock check".',
    limits:
      "Six pairs of requests, five of them run a few times: a collision that needs a narrower window may not happen. " +
      "The unit change is held at every statement of the take, and the one that ends first is the one that came first.",
  },
  histories: [...AT_ONCE],
  model: (name: TCase) => Array<boolean>(attemptsOf(name)).fill(true),
  driver: async (name: TCase, observe: (checkpoint: string, value: unknown) => void) => {
    const held: Array<boolean> = [];
    for (let attempt = 0; attempt < attemptsOf(name); attempt++) held.push(await holdsAtOnce(name, attempt));
    observe(name, held);
  },
  check: (name: TCase, [observation]: ReadonlyArray<Observation>, expected: Array<boolean>) =>
    differs(name, AT_ONCE_LAW, observation.value, expected, "the law broke when the requests ran at once") ?? pass,
  calibrations: [
    {
      name: "both takes passing the stock check",
      law: AT_ONCE_LAW,
      history: { enumerated: 0 },
      corrupt: (trace: ReadonlyArray<Observation>) => [{ ...trace[0], value: Array<boolean>(ATTEMPTS).fill(false) }],
    },
    {
      name: "a unit changed after the take",
      law: AT_ONCE_LAW,
      history: { enumerated: AT_ONCE.indexOf(UNIT_CHANGE) },
      corrupt: (trace: ReadonlyArray<Observation>) => [{ ...trace[0], value: [false] }],
    },
  ],
});

// ---- A receipt that fails at commit ----

// A deferred trigger fails the transaction after every statement of the request has run
async function failAtCommit(run: () => Promise<unknown>) {
  const table = sql.identifier(getTableName(schema.dbTableMaterialLot));
  await db.execute(
    sql`CREATE OR REPLACE FUNCTION fail_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'commit fault'; END $$`,
  );
  await db.execute(
    sql`CREATE CONSTRAINT TRIGGER fail_commit AFTER INSERT ON ${table} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail_commit()`,
  );
  try {
    return await accepts(run());
  } finally {
    await db.execute(sql`DROP TRIGGER fail_commit ON ${table}`);
  }
}

const RECEIPTS = ["with a certificate", "without a certificate"] as const;
const FAILED_SAVE_LAW = "material-lot-failed-save";
const NOTHING_SAVED = { accepted: false, lots: 0, files: 0 };

oracleProperty({
  id: FAILED_SAVE_LAW,
  owns: ["src/trpc/material-lot.ts"],
  law: {
    statement: "For every receipt whose transaction fails at commit, no Lote and no certificate file are left.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-24: this law.",
    limits: "A receipt only, with one failure at commit.",
  },
  histories: [...RECEIPTS],
  model: () => NOTHING_SAVED,
  driver: async (name: (typeof RECEIPTS)[number], observe: (checkpoint: string, value: unknown) => void) => {
    await createWorld();
    const certificate = name === "with a certificate";
    let accepted = true;
    try {
      accepted = await failAtCommit(async () =>
        send({ kind: "receive", material: 1, quantity: 3, unit: 0, certificate }, 1),
      );
    } catch {
      accepted = false;
    }
    observe(name, { accepted, lots: (await readState()).lots.length, files: readFiles().length });
  },
  check: (name: string, [observation]: ReadonlyArray<Observation>, expected: typeof NOTHING_SAVED) =>
    differs(name, FAILED_SAVE_LAW, observation.value, expected, "the failed receipt left something") ?? pass,
  calibrations: [
    {
      name: "a certificate left behind",
      law: FAILED_SAVE_LAW,
      history: { enumerated: 0 },
      corrupt: (trace: ReadonlyArray<Observation>) => [{ ...trace[0], value: { ...NOTHING_SAVED, files: 1 } }],
    },
  ],
});

// ---- The removal of the certificate of a deleted Lote ----

const REMOVALS = ["a certificate", "no certificate", "a certificate that cannot be removed"] as const;
type TRemoval = (typeof REMOVALS)[number];
const STUCK: TRemoval = "a certificate that cannot be removed";
const REMOVAL_LAW = "material-lot-certificate-removal";

oracleProperty({
  id: REMOVAL_LAW,
  owns: ["src/trpc/material-lot.ts"],
  law: {
    statement:
      "For every deletion of a Lote, a certificate that cannot be removed does not stop it and is logged with its file " +
      "and the error, and a deletion that goes well logs no error.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-24: this law.",
    limits: "The removal fails as the path holds a folder; other failures of the disk are not run.",
  },
  histories: [...REMOVALS],
  model: (name: TRemoval) => ({
    accepted: true,
    lots: 0,
    errors: name === STUCK ? [{ message: LogMessages.fileRemoveFailed, file: "1.pdf", failed: true }] : [],
  }),
  driver: async (name: TRemoval, observe: (checkpoint: string, value: unknown) => void) => {
    await createWorld();
    const certificate = name !== "no certificate";
    await send({ kind: "receive", material: 1, quantity: 3, unit: 0, certificate }, 1);
    if (name === STUCK) {
      fs.rmSync(certificatePath(1));
      fs.mkdirSync(certificatePath(1));
    }
    loggedErrors.mockClear();
    const accepted = await accepts(send({ kind: "deleteLot", lot: 1 }, 2));
    const errors = loggedErrors.mock.calls.map((call) => {
      const [message, details] = call as unknown as [string, { filePath?: string; rmError?: unknown }];
      return {
        message,
        file: details.filePath === undefined ? null : path.basename(details.filePath),
        failed: details.rmError instanceof Error,
      };
    });
    const lots = await db.query.dbTableMaterialLot.findMany();
    observe(name, { accepted, lots: lots.length, errors });
  },
  check: (name: TRemoval, [observation]: ReadonlyArray<Observation>, expected: unknown) =>
    differs(name, REMOVAL_LAW, observation.value, expected, "the deletion or its log differs") ?? pass,
  calibrations: [
    {
      name: "a failed removal that is not logged",
      law: REMOVAL_LAW,
      history: { enumerated: REMOVALS.indexOf(STUCK) },
      corrupt: (trace: ReadonlyArray<Observation>) => [{ ...trace[0], value: { accepted: true, lots: 0, errors: [] } }],
    },
  ],
});
