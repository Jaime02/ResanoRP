/*
This oracle owns what each request on a Pedido de venta and its Líneas does: what it saves, what it returns and how it
refuses. It is checked on the answer of the real router (appRouter.createCaller) and on the rows and files left after
every request.

```ts
sellOrder.create({ clientReference: " R1 ", ... }) // → saves and returns "R1"
sellOrderLine.update({ id: 1, partPrice: "3" }) // → its Facturas have to be accounted and sent again
sellOrderLine.restore({ id: 1 }) // → BAD_REQUEST while the Pedido is deleted
```

The easy mistake is to read the row the request names only. A new quantity moves what is pending, a new price reaches
the Facturas that bill it, a deletion takes the Órdenes off their Máquina, and a new file keeps the old one.

Two parts move. A deletion is a date that hides the Pedido and freezes its Líneas, and frees its reference, so
restoring can clash. What is pending follows the quantity and what the Albaranes delivered.

Laws. For every accepted request, the database holds exactly what was sent (a text without its surrounding spaces, an
empty one as none), nothing else changes beyond what the rules above name, the request returns the row it wrote, and
every table it changes is among those its procedure declares in `meta.writes`. For every refused request, it answers
with the code and message of its reason and changes nothing. For every save of a Pedido's file that fails as it is
written, no row changes and the folders hold the same files, the current one in its place and nothing half written.

The model is a step function over the Pedidos, the Líneas, the Facturas, the queue of the Máquina and the files. The
histories send every request for two Clientes, and add directly the Albarán lines, the Órdenes in the queue, a sent
Factura and a file date without a file, which only imported data has. The driver reads the rows, the files and which
tables changed, and renames each kept file, so two of them never share a name.

Limits: the failed write is the only failure of the disk run. One request at a time, more than a second apart. Every Cliente, Forma de pago and Referencia is live. A Línea is
not added to a Pedido that does not exist, and the file of a Pedido is not deleted when its folder holds none.
*/
import fs from "node:fs";
import path from "node:path";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import type { AnyRouter } from "@trpc/server";
import { eq, getTableName } from "drizzle-orm";
import fc from "fast-check";
import { vi } from "vitest";

import type { TProcedureMeta } from "@/trpc";

const { db, getCaller, readTables, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { appRouter } = await import("@/trpc/app-router");
const messages = await import("@/messages/sell-order");

const MISSING = 9;
const CLIENTS = ["Acme", "Bolt"];
const DECISION = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-25: ";
const DATE = "2026-12-10T00:00:00.000Z";

type TValues = Record<string, string | number | null>;

// The second differs from the first in every field, so a save overwrites all of them, but its reference clashes
const ORDERS: Array<TValues> = [
  { clientReference: " R1 ", notes: " n ", paymentMethodId: 1, receptionDate: "2026-12-01T00:00:00.000Z" },
  { clientReference: "R1", notes: "other", paymentMethodId: 2, receptionDate: "2026-12-02T00:00:00.000Z" },
  { clientReference: null, notes: null, paymentMethodId: null, receptionDate: "2026-12-03T00:00:00.000Z" },
];

const LINES: Array<TValues> = [
  {
    description: null,
    partReferenceId: 1,
    quantity: 5,
    partPrice: "2",
    notes: " n ",
    requestedDeliveryDate: DATE,
  },
  { description: " Eje ", partReferenceId: null, quantity: -3, partPrice: "", notes: "", requestedDeliveryDate: null },
  {
    description: "Rueda",
    partReferenceId: null,
    quantity: 10,
    partPrice: null,
    notes: null,
    requestedDeliveryDate: null,
  },
];

// What the cells of the table send: only the field that changed
const CHANGES: Array<TValues> = [
  { quantity: 2 },
  { quantity: 9 },
  { quantity: -4 },
  { partPrice: "3" },
  { partPrice: "2.0" },
  { partPrice: "" },
  { notes: " x " },
  { requestedDeliveryDate: DATE },
];

type TAction =
  | { kind: "createOrder"; client: number; input: number; file: boolean }
  | { kind: "updateOrder"; id: number; input: number; file: boolean }
  | { kind: "deleteOrder" | "restoreOrder" | "deleteFile"; id: number }
  | { kind: "createLine"; order: number; input: number }
  | { kind: "updateLine"; id: number; change: number }
  | { kind: "deleteLine" | "restoreLine"; id: number }
  | { kind: "deliver"; id: number; quantity: number; ownPrice: boolean }
  | { kind: "queue" | "imported"; id: number }
  | { kind: "send" };

const PROCEDURES = {
  createOrder: "sellOrder.create",
  updateOrder: "sellOrder.update",
  deleteOrder: "sellOrder.delete",
  restoreOrder: "sellOrder.restore",
  deleteFile: "sellOrder.deleteFile",
  createLine: "sellOrderLine.create",
  updateLine: "sellOrderLine.update",
  deleteLine: "sellOrderLine.delete",
  restoreLine: "sellOrderLine.restore",
} as const;
type TRequest = Extract<TAction, { kind: keyof typeof PROCEDURES }>;
const isRequest = (action: TAction): action is TRequest => action.kind in PROCEDURES;

// ---- The model ----

interface TOrder {
  id: number;
  clientId: number;
  clientReference: string | null;
  notes: string | null;
  paymentMethodId: number | null;
  receptionDate: string;
  deleted: boolean;
  file: boolean;
}
interface TLine {
  id: number;
  sellOrderId: number;
  description: string | null;
  partReferenceId: number | null;
  quantity: number;
  partPrice: string | null;
  notes: string | null;
  requestedDeliveryDate: string | null;
  pendingQuantity: number;
  deleted: boolean;
}
interface TRows {
  orders: Array<TOrder>;
  lines: Array<TLine>;
  invoices: Array<{ id: number; accounted: boolean; sent: boolean }>;
  queued: Array<number>;
  active: number | null;
  folders: Array<number>;
  files: Array<string>;
}
interface TWorld extends TRows {
  nextOrder: number;
  nextLine: number;
  deliveries: Array<{ line: number; quantity: number; ownPrice: boolean }>;
  current: Map<number, string>;
  kept: Array<string>;
}
type TRefusal = [string, string];
interface TExpected {
  refusal: TRefusal | null;
  returned: unknown;
  rows: TRows;
}

const newWorld = (): TWorld => ({
  orders: [],
  lines: [],
  invoices: [1, 2].map((id) => ({ id, accounted: true, sent: true })),
  queued: [],
  active: null,
  folders: [],
  files: [],
  nextOrder: 1,
  nextLine: 1,
  deliveries: [],
  current: new Map(),
  kept: [],
});

const normalize = (values: TValues): TValues =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, typeof value === "string" ? value.trim() || null : value]),
  );

// What is left to deliver: between nothing and the whole quantity, whichever sign it has
const pendingOf = (quantity: number, delivered: number) =>
  quantity > 0
    ? Math.min(Math.max(quantity - delivered, 0), quantity)
    : Math.max(Math.min(quantity - delivered, 0), quantity);

const refuse = (code: string, message: string) => ({ refusal: [code, message] as TRefusal });
const notFound = (message: string) => refuse("NOT_FOUND", message);
const badRequest = (message: string) => refuse("BAD_REQUEST", message);

const isTaken = (world: TWorld, order: TOrder) =>
  order.clientReference !== null &&
  world.orders.some(
    (each) =>
      !each.deleted &&
      each.id !== order.id &&
      each.clientId === order.clientId &&
      each.clientReference === order.clientReference,
  );

// The new file takes the place of the current one, which is kept
function upload(world: TWorld, order: TOrder, content: string) {
  const previous = world.current.get(order.id);
  if (previous !== undefined) world.kept.push(`${order.clientId}/${order.id} ${previous}`);
  world.current.set(order.id, content);
  if (!world.folders.includes(order.clientId)) world.folders.push(order.clientId);
}

function dequeue(world: TWorld, lines: Array<number>) {
  world.queued = world.queued.filter((line) => !lines.includes(line));
  if (world.active !== null && lines.includes(world.active)) world.active = null;
}

// What one action owes, and the rows it leaves. A refused one returns before it changes them
function step(world: TWorld, action: TAction, index: number): { refusal?: TRefusal; returned?: TOrder | TLine } {
  const orderAt = (id: number) => world.orders.find((each) => each.id === id);
  const lineAt = (id: number) => world.lines.find((each) => each.id === id);
  const taken = refuse("CONFLICT", messages.SELL_ORDER_REFERENCE_TAKEN_MESSAGE);
  const frozen = badRequest(messages.DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE);
  switch (action.kind) {
    case "createOrder": {
      const values = normalize(ORDERS[action.input]) as unknown as TOrder;
      // Postgres spends the id of an insert that the reference rejects
      const order = { ...values, id: world.nextOrder++, clientId: action.client, deleted: false, file: action.file };
      if (isTaken(world, order)) return taken;
      world.orders.push(order);
      if (action.file) upload(world, order, `upload ${index}`);
      return { returned: { ...order } };
    }
    case "updateOrder": {
      const order = orderAt(action.id);
      if (order === undefined || order.deleted) return notFound(messages.SELL_ORDER_NOT_FOUND_MESSAGE(action.id));
      const values = normalize(ORDERS[action.input]) as unknown as TOrder;
      const updated = { ...order, ...values, file: order.file || action.file };
      if (isTaken(world, updated)) return taken;
      Object.assign(order, updated);
      if (action.file) upload(world, order, `upload ${index}`);
      return { returned: { ...order } };
    }
    case "deleteOrder": {
      const order = orderAt(action.id);
      if (order === undefined || order.deleted) return notFound(messages.SELL_ORDER_NOT_FOUND_MESSAGE(action.id));
      order.deleted = true;
      dequeue(
        world,
        world.lines.filter((line) => line.sellOrderId === order.id).map(({ id }) => id),
      );
      return { returned: { ...order } };
    }
    case "restoreOrder": {
      const order = orderAt(action.id);
      if (order === undefined || !order.deleted) return notFound(messages.SELL_ORDER_NOT_DELETED_MESSAGE(action.id));
      if (isTaken(world, order)) return taken;
      order.deleted = false;
      return { returned: { ...order } };
    }
    case "deleteFile": {
      const order = orderAt(action.id);
      if (order === undefined || order.deleted) return notFound(messages.SELL_ORDER_NOT_FOUND_MESSAGE(action.id));
      if (!world.folders.includes(order.clientId))
        return notFound(messages.SELL_ORDER_FILE_PATH_NOT_FOUND_MESSAGE(order.id));
      const content = world.current.get(order.id);
      if (content === undefined) return {};
      world.kept.push(`${order.clientId}/${order.id} ${content}`);
      world.current.delete(order.id);
      order.file = false;
      return { returned: { ...order } };
    }
    case "createLine": {
      const order = orderAt(action.order);
      if (order === undefined) return {};
      if (order.deleted) return frozen;
      const values = normalize(LINES[action.input]) as unknown as TLine;
      const line = {
        ...values,
        id: world.nextLine++,
        sellOrderId: order.id,
        pendingQuantity: values.quantity,
        deleted: false,
      };
      world.lines.push(line);
      return { returned: { ...line } };
    }
    case "updateLine": {
      const line = lineAt(action.id);
      if (line === undefined || line.deleted) return notFound(messages.SELL_ORDER_LINE_NOT_FOUND_MESSAGE(action.id));
      if (orderAt(line.sellOrderId)!.deleted) return frozen;
      const changes = normalize(CHANGES[action.change]) as unknown as Partial<TLine>;
      if (changes.quantity !== undefined && Math.sign(changes.quantity) !== Math.sign(line.quantity))
        return badRequest(messages.SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE(line.id));
      const price = (value: string | null) => (value === null ? null : Number(value));
      const isRepriced = changes.partPrice !== undefined && price(changes.partPrice) !== price(line.partPrice);
      const deliveries = world.deliveries.filter((delivery) => delivery.line === line.id);
      Object.assign(line, changes);
      if (changes.quantity !== undefined) {
        line.pendingQuantity = pendingOf(
          line.quantity,
          deliveries.reduce((total, { quantity }) => total + quantity, 0),
        );
      }
      // The Albarán lines without their own price take the new one
      if (isRepriced && deliveries.some(({ ownPrice }) => !ownPrice)) {
        const invoice = world.invoices[orderAt(line.sellOrderId)!.clientId - 1];
        invoice.accounted = false;
        invoice.sent = false;
      }
      return { returned: { ...line } };
    }
    case "deleteLine": {
      const line = lineAt(action.id);
      if (line === undefined || line.deleted) return notFound(messages.SELL_ORDER_LINE_NOT_FOUND_MESSAGE(action.id));
      if (orderAt(line.sellOrderId)!.deleted) return frozen;
      line.deleted = true;
      dequeue(world, [line.id]);
      return { returned: { ...line } };
    }
    case "restoreLine": {
      const line = lineAt(action.id);
      if (line === undefined || !line.deleted) return notFound(messages.SELL_ORDER_LINE_NOT_DELETED_MESSAGE(action.id));
      if (orderAt(line.sellOrderId)!.deleted) return frozen;
      line.deleted = false;
      return { returned: { ...line } };
    }
    case "deliver": {
      if (lineAt(action.id) !== undefined)
        world.deliveries.push({ line: action.id, quantity: action.quantity, ownPrice: action.ownPrice });
      return {};
    }
    case "queue": {
      if (lineAt(action.id) !== undefined && !world.queued.includes(action.id)) {
        world.queued.push(action.id);
        world.active = action.id;
      }
      return {};
    }
    case "imported": {
      const order = orderAt(action.id);
      if (order !== undefined) order.file = true;
      return {};
    }
    case "send": {
      world.invoices = world.invoices.map(({ id }) => ({ id, accounted: true, sent: true }));
      return {};
    }
  }
}

const sorted = <T>(values: Array<T>, key: (value: T) => string | number) =>
  [...values].sort((a, b) => String(key(a)).localeCompare(String(key(b))));
const rowsOf = ({ orders, lines, invoices, queued, active, folders, files }: TRows): TRows =>
  structuredClone({
    orders: sorted(orders, ({ id }) => id),
    lines: sorted(lines, ({ id }) => id),
    invoices: sorted(invoices, ({ id }) => id),
    queued: sorted(queued, (line) => line),
    active,
    folders: sorted(folders, (client) => client),
    files: sorted(files, (file) => file),
  });

const filesOf = ({ current, kept, orders }: TWorld) => [
  ...[...current].map(([id, content]) => `${orders.find((order) => order.id === id)!.clientId}/${id}.pdf ${content}`),
  ...kept,
];

function run(actions: Array<TAction>): Array<TExpected> {
  const world = newWorld();
  return actions.map((action, index) => {
    const { refusal = null, returned = null } = step(world, action, index);
    return { refusal, returned, rows: rowsOf({ ...world, files: filesOf(world) }) };
  });
}

// ---- The driver ----

// A date as text, and the two that only say whether there is one as flags
function toRow(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      if (key === "deletedAt") return ["deleted", value !== null];
      if (key === "fileUploadedAt") return ["file", value !== null];
      return [key, value instanceof Date ? value.toISOString() : value];
    }),
  );
}

const root = () => process.env.SELL_ORDER_ROOT_PATH!;
const folderOf = (client: number) => path.join(root(), `${client} - ${CLIENTS[client - 1]}`);

let keptFiles = 0;

// Each file as the Cliente of its folder, its name and its content. A kept one, named after its date, is renamed apart
function readFiles() {
  return fs.readdirSync(root()).flatMap((folder) =>
    fs.readdirSync(path.join(root(), folder)).map((name) => {
      const client = folder.split(" ")[0];
      let file = path.join(root(), folder, name);
      const kept = /^DELETED_\d{2}_\d{2}_\d{4}__\d{2}_\d{2}_\d{2}\.(\d+)\.pdf$/.exec(name);
      if (kept) {
        const apart = path.join(root(), folder, `kept${++keptFiles}.${kept[1]}.pdf`);
        fs.renameSync(file, apart);
        file = apart;
      }
      const id = /^kept\d+\.(\d+)\.pdf$/.exec(path.basename(file))?.[1];
      const content = fs.readFileSync(file, "utf8");
      return id === undefined ? `${client}/${name} ${content}` : `${client}/${id} ${content}`;
    }),
  );
}

async function createWorld() {
  await resetDatabase();
  fs.rmSync(root(), { force: true, recursive: true });
  fs.mkdirSync(root(), { recursive: true });
  const at = new Date(DATE);
  await db
    .insert(schema.dbTableClient)
    .values(CLIENTS.map((name) => ({ name, legalName: name, address: "a", city: "c", postalCode: "1", taxId: "t" })));
  await db.insert(schema.dbTablePaymentMethod).values([{ name: "wire" }, { name: "draft" }]);
  await db.insert(schema.dbTablePart).values({ description: "a" });
  await db.insert(schema.dbTablePartReference).values({ partId: 1, reference: "p", clientDescription: "d" });
  await db.insert(schema.dbTableMachine).values({ name: "lathe" });
  await db
    .insert(schema.dbTableInvoice)
    .values([1, 2].map((clientId) => ({ clientId, createdAt: at, dueDate: at, accounted: true, sent: true })));
  await db
    .insert(schema.dbTableDeliveryNote)
    .values([1, 2].map((clientId) => ({ clientId, invoiceId: clientId, createdAt: at, deliveryDate: at })));
}

async function readRows(): Promise<TRows> {
  const [orders, lines, invoices, queue, machines] = await Promise.all([
    db.select().from(schema.dbTableSellOrder),
    db.select().from(schema.dbTableSellOrderLine),
    db.select().from(schema.dbTableInvoice),
    db
      .select({ line: schema.dbTableProductionOrder.sellOrderLineId })
      .from(schema.dbTableMachineProductionOrderQueue)
      .innerJoin(
        schema.dbTableProductionOrder,
        eq(schema.dbTableProductionOrder.id, schema.dbTableMachineProductionOrderQueue.productionOrderId),
      ),
    db
      .select({ line: schema.dbTableProductionOrder.sellOrderLineId })
      .from(schema.dbTableMachine)
      .innerJoin(
        schema.dbTableProductionOrder,
        eq(schema.dbTableProductionOrder.id, schema.dbTableMachine.activeProductionOrderId),
      ),
  ]);
  const files = readFiles();
  return rowsOf({
    orders: orders.map(toRow) as unknown as Array<TOrder>,
    lines: lines.map(toRow) as unknown as Array<TLine>,
    invoices: invoices.map(({ id, accounted, sent }) => ({ id, accounted, sent })),
    queued: queue.map(({ line }) => line!),
    active: machines[0]?.line ?? null,
    folders: fs.readdirSync(root()).map((folder) => Number(folder.split(" ")[0])),
    files,
  });
}

function declaredBy(action: TRequest) {
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Partial<
    Record<string, { _def: { meta?: Partial<TProcedureMeta> } }>
  >;
  return procedures[PROCEDURES[action.kind]]?._def.meta?.writes?.map(getTableName) ?? [];
}

// The values as the form sends them: FormData leaves out what has no value
function formData(values: Record<string, string | number | null>, file: boolean, index: number) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) if (value !== null) data.append(key, String(value));
  if (file) data.append("sellOrderFile", new File([`upload ${index}`], "order.pdf", { type: "application/pdf" }));
  return data;
}

const dated = (values: TValues) =>
  "requestedDeliveryDate" in values && values.requestedDeliveryDate !== null
    ? { ...values, requestedDeliveryDate: new Date(values.requestedDeliveryDate) }
    : values;

async function send(action: TRequest, index: number) {
  const caller = getCaller(true);
  switch (action.kind) {
    case "createOrder": {
      const values = { ...ORDERS[action.input], clientId: action.client };
      return caller.sellOrder.create(formData(values, action.file, index));
    }
    case "updateOrder": {
      const values = { ...ORDERS[action.input], id: action.id };
      return caller.sellOrder.update(formData(values, action.file, index));
    }
    case "deleteOrder":
      return caller.sellOrder.delete({ id: action.id });
    case "restoreOrder":
      return caller.sellOrder.restore(action.id);
    case "deleteFile":
      return caller.sellOrder.deleteFile(action.id);
    case "createLine":
      return caller.sellOrderLine.create({ ...dated(LINES[action.input]), sellOrderId: action.order } as never);
    case "updateLine":
      return caller.sellOrderLine.update({ ...dated(CHANGES[action.change]), id: action.id });
    case "deleteLine":
      return caller.sellOrderLine.delete({ id: action.id });
    case "restoreLine":
      return caller.sellOrderLine.restore({ id: action.id });
  }
}

async function addDirectly(action: Exclude<TAction, TRequest>) {
  if (action.kind === "send") {
    await db.update(schema.dbTableInvoice).set({ accounted: true, sent: true });
    return;
  }
  if (action.kind === "imported") {
    await db
      .update(schema.dbTableSellOrder)
      .set({ fileUploadedAt: new Date(DATE) })
      .where(eq(schema.dbTableSellOrder.id, action.id));
    return;
  }
  const line = await db.query.dbTableSellOrderLine.findFirst({
    where: { id: action.id },
    with: { sellOrder: true },
  });
  if (line === undefined) return;
  if (action.kind === "deliver") {
    await db.insert(schema.dbTableDeliveryNoteLine).values({
      deliveryNoteId: line.sellOrder.clientId,
      description: "d",
      quantity: action.quantity,
      sellOrderLineId: action.id,
      unitPrice: action.ownPrice ? "1" : null,
      vatPercentage: 21,
    });
    return;
  }
  const orders = await db
    .select()
    .from(schema.dbTableProductionOrder)
    .where(eq(schema.dbTableProductionOrder.sellOrderLineId, action.id));
  const queued = await db.select().from(schema.dbTableMachineProductionOrderQueue);
  if (queued.some((each) => orders.some((order) => order.id === each.productionOrderId))) return;
  const [order] = await db
    .insert(schema.dbTableProductionOrder)
    .values({ createdAt: new Date(DATE), partId: 1, sellOrderLineId: action.id })
    .returning();
  await db
    .insert(schema.dbTableMachineProductionOrderQueue)
    .values({ machineId: 1, productionOrderId: order.id, timestamp: new Date() });
  await db.update(schema.dbTableMachine).set({ activeProductionOrderId: order.id });
}

// The app offers to delete a file it can not find only for a file date without a file, which fails as it finds
async function isFileMissing(id: number) {
  const order = await db.query.dbTableSellOrder.findFirst({ where: { id } });
  if (order === undefined || order.deletedAt !== null) return false;
  return fs.existsSync(folderOf(order.clientId)) && !fs.existsSync(path.join(folderOf(order.clientId), `${id}.pdf`));
}

async function isThere(action: TRequest) {
  if (action.kind === "deleteFile") return !(await isFileMissing(action.id));
  if (action.kind !== "createLine") return true;
  return (await db.query.dbTableSellOrder.findFirst({ where: { id: action.order } })) !== undefined;
}

interface TStep {
  refusal: TRefusal | null;
  returned: unknown;
  rows: TRows;
  undeclared: Array<string>;
}

async function perform(action: TAction, index: number) {
  if (!isRequest(action)) {
    await addDirectly(action);
    return { refusal: null, returned: null };
  }
  if (!(await isThere(action))) return { refusal: null, returned: null };
  try {
    const { item } = (await send(action, index)) as { item: Record<string, unknown> };
    return { refusal: null, returned: toRow(item) };
  } catch (error) {
    // A request that fails any other way is compared too, and matches no refusal of the model
    const { code, name, message } = error as Error & { code?: string };
    return { refusal: [code ?? name, message] as TRefusal, returned: null };
  }
}

async function driver(actions: Array<TAction>, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld();
  let before = await readTables();
  for (const [index, action] of actions.entries()) {
    const { refusal, returned } = await perform(action, index);
    const after = await readTables();
    const declared = isRequest(action) ? declaredBy(action) : null;
    const undeclared =
      declared === null
        ? []
        : Object.keys(after).filter((name) => after[name] !== before[name] && !declared.includes(name));
    observe(`after action ${index + 1} (${action.kind})`, {
      refusal,
      returned,
      rows: await readRows(),
      undeclared,
    } satisfies TStep);
    before = after;
  }
}

// ---- The histories ----

const createOrder = (client: number, input = 0, file = false): TAction => ({
  kind: "createOrder",
  client,
  input,
  file,
});
const updateOrder = (id: number, input = 0, file = false): TAction => ({ kind: "updateOrder", id, input, file });
const deleteOrder = (id: number): TAction => ({ kind: "deleteOrder", id });
const restoreOrder = (id: number): TAction => ({ kind: "restoreOrder", id });
const deleteFile = (id: number): TAction => ({ kind: "deleteFile", id });
const createLine = (order: number, input = 0): TAction => ({ kind: "createLine", order, input });
const updateLine = (id: number, change: number): TAction => ({ kind: "updateLine", id, change });
const deleteLine = (id: number): TAction => ({ kind: "deleteLine", id });
const restoreLine = (id: number): TAction => ({ kind: "restoreLine", id });
const deliver = (id: number, quantity: number, ownPrice = false): TAction => ({
  kind: "deliver",
  id,
  quantity,
  ownPrice,
});
const queue = (id: number): TAction => ({ kind: "queue", id });
const imported = (id: number): TAction => ({ kind: "imported", id });
const sendInvoices: TAction = { kind: "send" };

const id = fc.constantFrom(1, 2, 3, 4, MISSING);
const input = fc.nat(ORDERS.length - 1);

const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  fc.record({ kind: fc.constant("createOrder" as const), client: fc.constantFrom(1, 2), input, file: fc.boolean() }),
  fc.record({ kind: fc.constant("updateOrder" as const), id, input, file: fc.boolean() }),
  fc.record({ kind: fc.constant("deleteOrder" as const), id }),
  fc.record({ kind: fc.constant("restoreOrder" as const), id }),
  fc.record({ kind: fc.constant("deleteFile" as const), id }),
  fc.record({ kind: fc.constant("createLine" as const), order: id, input: fc.nat(LINES.length - 1) }),
  fc.record({ kind: fc.constant("updateLine" as const), id, change: fc.nat(CHANGES.length - 1) }),
  fc.record({ kind: fc.constant("deleteLine" as const), id }),
  fc.record({ kind: fc.constant("restoreLine" as const), id }),
  fc.record({
    kind: fc.constant("deliver" as const),
    id,
    quantity: fc.constantFrom(-2, 2, 7),
    ownPrice: fc.boolean(),
  }),
  fc.record({ kind: fc.constant("queue" as const), id }),
  fc.record({ kind: fc.constant("imported" as const), id }),
  fc.record({ kind: fc.constant("send" as const) }),
);

const ACCEPTED: Array<TAction> = [
  createOrder(1),
  createOrder(2),
  createOrder(1, 2, true),
  updateOrder(1, 1, true),
  updateOrder(1),
  updateOrder(1, 2, true),
  updateOrder(1),
  updateOrder(2, 0, true),
  deleteFile(2),
  updateOrder(2, 0, true),
  createLine(1),
  createLine(1, 1),
  createLine(2, 2),
  createLine(1, 2),
  queue(1),
  queue(3),
  queue(4),
  deliver(1, 2),
  deliver(2, -2),
  updateLine(1, 1),
  updateLine(1, 0),
  updateLine(1, 3),
  sendInvoices,
  updateLine(1, 3),
  updateLine(1, 4),
  updateLine(1, 5),
  updateLine(2, 2),
  updateLine(3, 6),
  updateLine(3, 7),
  deliver(3, 7, true),
  updateLine(3, 3),
  sendInvoices,
  updateLine(4, 3),
  deleteLine(2),
  deleteLine(1),
  // Of two deleted Líneas, only the one asked for comes back
  restoreLine(1),
  queue(1),
  deleteOrder(1),
  restoreOrder(1),
  deleteOrder(2),
  restoreOrder(2),
  deleteFile(1),
];

const REFUSED: Array<TAction> = [
  createOrder(1),
  createOrder(1, 1),
  createOrder(1, 2),
  updateOrder(3, 1),
  updateOrder(MISSING),
  deleteOrder(MISSING),
  restoreOrder(1),
  restoreOrder(MISSING),
  deleteFile(MISSING),
  deleteFile(1),
  imported(1),
  deleteFile(1),
  createLine(1),
  createLine(1, 1),
  updateLine(1, 2),
  updateLine(2, 1),
  updateLine(MISSING, 0),
  deleteLine(MISSING),
  restoreLine(1),
  restoreLine(MISSING),
  deleteLine(2),
  updateLine(2, 6),
  deleteLine(2),
  deleteOrder(1),
  createOrder(1),
  restoreOrder(1),
  deleteOrder(1),
  updateOrder(1),
  deleteFile(1),
  createLine(1),
  updateLine(1, 0),
  deleteLine(1),
  restoreLine(2),
];

// ---- The properties ----

const KINDS = Object.keys(PROCEDURES);

function reachedStates(actions: Array<TAction>) {
  const expected = run(actions);
  return actions.flatMap((action, index) =>
    isRequest(action) ? [`${action.kind} ${expected[index].refusal ? "refused" : "accepted"}`] : [],
  );
}

const getOptions = (id: string, states: Array<string>, history: Array<TAction>, refused: boolean) => ({
  histories: {
    arbitrary: fc.array(actionArbitrary, { maxLength: 60, size: "max" }),
    states,
    runs: 4,
    bases: 1,
    fixedSeeds: [20261225],
    constructed: [{ name: "every request", enters: states, build: (): Array<TAction> => history }],
  },
  model: (actions: Array<TAction>) => run(actions),
  reached: (actions: Array<TAction>) => reachedStates(actions).filter((state) => states.includes(state)),
  driver,
  check: (actions: Array<TAction>, observations: ReadonlyArray<Observation>, expected: Array<TExpected>) => {
    for (const [index, { checkpoint, value }] of observations.entries()) {
      const owed = expected[index];
      if ((owed.refusal !== null) !== refused) continue;
      const seen = value as TStep;
      const difference = differs(
        checkpoint,
        id,
        { refusal: seen.refusal, returned: seen.returned, rows: seen.rows, undeclared: seen.undeclared },
        { ...owed, undeclared: [] },
      );
      if (difference) return difference;
    }
    return observations.length === actions.length
      ? pass
      : violation("the end", `${observations.length} of ${actions.length} actions were observed`, id);
  },
});

const corrupted = (change: (step: TStep) => void, at: number) => (trace: ReadonlyArray<Observation>) => {
  const copy = structuredClone(trace) as Array<Observation>;
  change(copy[at].value as TStep);
  return copy;
};

const OWNS = ["src/trpc/sell-order.ts", "src/trpc/sell-order-line.ts"];

oracleProperty({
  id: "sales-request-saves-sent",
  owns: OWNS,
  law: {
    statement:
      "For every accepted request, the database holds exactly what was sent, nothing else changes beyond what the " +
      "request is defined to take with it, the request returns the row it wrote, and every table it changes is among " +
      "those its procedure declares.",
    authority:
      DECISION +
      "the law approved for Tratamientos holds for every other request. What a request takes with it is in its router: " +
      "the pending quantity follows the quantity, a new price resets the Facturas that bill it, a deletion takes the " +
      "Órdenes off their Máquina, and a replaced or deleted file is kept.",
    limits: "One request at a time, more than a second apart.",
  },
  ...getOptions(
    "sales-request-saves-sent",
    KINDS.map((kind) => `${kind} accepted`),
    ACCEPTED,
    false,
  ),
  calibrations: [
    {
      name: "a reference saved untrimmed",
      law: "sales-request-saves-sent",
      history: { constructed: "every request" },
      corrupt: corrupted((seen) => (seen.rows.orders[0].clientReference = " R1 "), 0),
    },
  ],
});

oracleProperty({
  id: "sales-request-refusal-named",
  owns: OWNS,
  law: {
    statement: "For every refused request, it answers with the code and message of its reason and changes nothing.",
    authority:
      DECISION +
      "the law approved for Tratamientos holds for every other request, and a Línea of a deleted Pedido is neither " +
      "edited, deleted nor restored.",
    limits: "One request at a time, with the values the forms send.",
  },
  ...getOptions(
    "sales-request-refusal-named",
    KINDS.map((kind) => `${kind} refused`),
    REFUSED,
    true,
  ),
  calibrations: [
    {
      name: "another reason named",
      law: "sales-request-refusal-named",
      history: { constructed: "every request" },
      corrupt: corrupted((seen) => (seen.refusal = ["CONFLICT", "other"]), 1),
    },
  ],
});

// ---- A file that fails as it is written ----

const FAILED_UPLOAD_LAW = "sales-failed-upload";
const SAVES = ["a new Pedido", "a Pedido with a file", "a Pedido without a file"] as const;
type TSave = (typeof SAVES)[number];

interface TFailedSave {
  isRefused: boolean;
  before: TRows;
  after: TRows;
}

oracleProperty({
  id: FAILED_UPLOAD_LAW,
  owns: ["src/trpc/sell-order.ts"],
  law: {
    statement:
      "For every save of a Pedido's file that fails as it is written, no row changes and the folders hold the same " +
      "files, the current one in its place and nothing half written.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-29: this law.",
    limits: "The disk takes half of the file and fails; other failures of the disk are not run.",
  },
  histories: [...SAVES],
  model: () => true,
  driver: async (save: TSave, observe: (checkpoint: string, value: unknown) => void) => {
    await createWorld();
    const caller = getCaller(true);
    const order = { ...ORDERS[0], clientId: 1 };
    if (save !== "a new Pedido") {
      await caller.sellOrder.create(formData(order, save === "a Pedido with a file", 0));
    }
    const before = await readRows();
    const disk = vi.spyOn(fs.promises, "writeFile").mockImplementationOnce(async (location) => {
      fs.writeFileSync(location as string, "half");
      throw new Error("no space left on device");
    });
    let isRefused = false;
    try {
      await (save === "a new Pedido"
        ? caller.sellOrder.create(formData(order, true, 1))
        : caller.sellOrder.update(formData({ ...ORDERS[0], id: 1 }, true, 1)));
    } catch {
      isRefused = true;
    }
    disk.mockRestore();
    observe(save, { isRefused, before, after: await readRows() });
  },
  check: (save: TSave, [observation]: ReadonlyArray<Observation>) => {
    const { isRefused, before, after } = observation.value as TFailedSave;
    if (!isRefused) return violation(save, "the save was taken", FAILED_UPLOAD_LAW);
    // Only files count: the Cliente's folder is made before the write, so it can be left, empty
    return (
      differs(
        save,
        FAILED_UPLOAD_LAW,
        { ...after, folders: before.folders },
        before,
        "the failed save left something",
      ) ?? pass
    );
  },
  calibrations: [
    {
      name: "a half written file left",
      law: FAILED_UPLOAD_LAW,
      history: { enumerated: 0 },
      corrupt: corrupted((seen) => (seen as unknown as TFailedSave).after.files.push("1/1.pdf.upload half"), 0),
    },
  ],
});
