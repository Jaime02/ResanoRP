/*
This oracle owns what each request on a Cliente, a Transporte, a Forma de pago, a Materia prima, a Material and a
Referencia does: what it saves, what it returns and how it refuses. It is checked on the answer of the real router
(appRouter.createCaller) and on the rows of the real Postgres after every request.

```ts
deliveryMethod.create({ name: " van " }) // → saves and returns "van"
material.create({ rawMaterialId: 1, shapeId: 1, width: "10.0" }) // → restores a deleted Material of width "10"
rawMaterial.delete({ id: 1 }) // → BAD_REQUEST while one of its Materiales has a Lote in stock
```

The easy mistake is to read a request as touching its own row only. A deleted Transporte or Forma de pago leaves every
Cliente that used it, a deleted Cliente loses its invoice emails, a new one gets a folder, and creating a Material may
bring back a deleted one instead. Several requests write before they refuse.

Two parts move. A deletion is a flag that frees the name, which another row may then take, so restoring can clash. A
link to a deleted record is refused only when it is newly picked.

Laws. For every accepted request, the database holds exactly what was sent (a text without its surrounding spaces, an
empty one as none), nothing else changes beyond what the rules above name, the request returns the row it wrote, and
every table it changes is among those its procedure declares in `meta.writes`. For every refused request, it answers
with the code and message of its reason and changes nothing.

The model is a step function over the rows of the six tables. The histories send every request over a few rows of each,
and add directly the invoice emails and the Lotes in stock, which other oracles own, and a live copy of a deleted
Material, which only imported data has. The driver reads the rows, the Cliente folders and which tables changed.

Limits: one request at a time, with the values the forms send. Every Artículo is live. Two names of a Referencia that
differ only in case are not sent.
*/
import fs from "node:fs";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import type { AnyRouter } from "@trpc/server";
import { eq, getTableName } from "drizzle-orm";
import fc from "fast-check";

import type { TProcedureMeta } from "@/trpc";
import { MaterialLotUnit } from "@/types/material-lot";

const { db, getCaller, readTables, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { appRouter } = await import("@/trpc/app-router");
const clientMessages = await import("@/messages/client");
const deliveryMethodMessages = await import("@/messages/delivery-method");
const paymentMethodMessages = await import("@/messages/payment-method");
const materialMessages = await import("@/messages/material");
const partMessages = await import("@/messages/part");

const MISSING = 9;
const DECISION = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-25: ";

type TEntity = "client" | "deliveryMethod" | "paymentMethod" | "rawMaterial" | "material" | "partReference";
type TOperation = "create" | "update" | "delete" | "restore";
type TValues = Record<string, string | number | boolean | null>;
type TRow = TValues & { id: number; deleted: boolean };

interface TRequest {
  kind: "request";
  entity: TEntity;
  operation: TOperation;
  id: number;
  input: number;
}
// What only the database can hold: "twin" is a live copy of a deleted Material, as imported data may have
interface TDirect {
  kind: "email" | "stock" | "twin";
  id: number;
}
type TAction = TRequest | TDirect;

const CLIENT: TValues = {
  address: " Calle 1 ",
  city: "Jaca",
  country: "",
  defaultDeliveryMethodId: null,
  defaultPaymentMethodId: null,
  iban: null,
  legalName: "Acme SA",
  name: " Acme ",
  notes: "",
  phone: null,
  postalCode: "22700",
  prismaAccountingAccountId: "",
  province: " ",
  splitSellOrdersInDeliveryNotes: false,
  taxId: "A1",
};
const OTHER_CLIENT: TValues = {
  address: "Calle 2",
  city: "Huesca",
  country: "ES",
  defaultDeliveryMethodId: 1,
  defaultPaymentMethodId: 1,
  iban: "ES1",
  legalName: "ACME SL",
  name: "ACME",
  notes: "n",
  phone: "9",
  postalCode: "22001",
  prismaAccountingAccountId: "4300001",
  province: "Huesca",
  splitSellOrdersInDeliveryNotes: true,
  taxId: "B2",
};

// Each list has two inputs that clash, and the second differs from the first in every field, so a save overwrites all
const INPUTS: Record<TEntity, Array<TValues>> = {
  client: [CLIENT, OTHER_CLIENT, { ...CLIENT, name: "Bolt", defaultDeliveryMethodId: 2, defaultPaymentMethodId: 2 }],
  deliveryMethod: [{ name: " van " }, { name: "VAN" }, { name: "boat" }],
  paymentMethod: [
    { name: " cash ", generatesReceipt: false, paymentDeadlineDays: null },
    { name: "CASH", generatesReceipt: true, paymentDeadlineDays: 30 },
    { name: "card", generatesReceipt: false, paymentDeadlineDays: 0 },
  ],
  rawMaterial: [
    { name: " steel ", price: "1.500", density: null },
    { name: "STEEL", price: null, density: "7.850" },
    { name: "brass", price: "2", density: "8" },
  ],
  material: [
    { rawMaterialId: 1, shapeId: 1, width: "10" },
    { rawMaterialId: 1, shapeId: 1, width: "10.0" },
    { rawMaterialId: 2, shapeId: 1, width: "20" },
    { rawMaterialId: 1, shapeId: null, width: "10" },
    { rawMaterialId: 2, shapeId: 1, width: "10" },
  ],
  partReference: [
    { partId: 1, clientId: 1, reference: " R1 ", clientDescription: " d " },
    { partId: 2, clientId: 1, reference: "R1", clientDescription: "e" },
    { partId: 2, clientId: 2, reference: "R2", clientDescription: "f" },
    { partId: 1, clientId: null, reference: "R3", clientDescription: "g" },
  ],
};

// ---- The model ----

// A text is kept without its surrounding spaces, and an empty one is none
const normalize = (values: TValues): TValues =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, typeof value === "string" ? value.trim() || null : value]),
  );

interface TRules {
  taken: string;
  missing: (id: number) => string;
  notDeleted: (id: number) => string;
  // What no two live rows may share
  key: (row: TRow) => string | null;
  links: Array<[string, TEntity, string]>;
}

const byName = ({ name }: TRow) => String(name).toLowerCase();

const RULES: Record<TEntity, TRules> = {
  client: {
    taken: clientMessages.CLIENT_NAME_TAKEN_MESSAGE,
    missing: clientMessages.CLIENT_NOT_FOUND_MESSAGE,
    notDeleted: clientMessages.CLIENT_NOT_DELETED_MESSAGE,
    key: byName,
    links: [
      [
        "defaultDeliveryMethodId",
        "deliveryMethod",
        deliveryMethodMessages.DELETED_DELIVERY_METHOD_NOT_ASSIGNABLE_MESSAGE,
      ],
      ["defaultPaymentMethodId", "paymentMethod", paymentMethodMessages.DELETED_PAYMENT_METHOD_NOT_ASSIGNABLE_MESSAGE],
    ],
  },
  deliveryMethod: {
    taken: deliveryMethodMessages.DELIVERY_METHOD_NAME_TAKEN_MESSAGE,
    missing: deliveryMethodMessages.DELIVERY_METHOD_NOT_FOUND_MESSAGE,
    notDeleted: deliveryMethodMessages.DELIVERY_METHOD_NOT_DELETED_MESSAGE,
    key: byName,
    links: [],
  },
  paymentMethod: {
    taken: paymentMethodMessages.PAYMENT_METHOD_NAME_TAKEN_MESSAGE,
    missing: paymentMethodMessages.PAYMENT_METHOD_NOT_FOUND_MESSAGE,
    notDeleted: paymentMethodMessages.PAYMENT_METHOD_NOT_DELETED_MESSAGE,
    key: byName,
    links: [],
  },
  rawMaterial: {
    taken: materialMessages.RAW_MATERIAL_NAME_TAKEN_MESSAGE,
    missing: materialMessages.RAW_MATERIAL_NOT_FOUND_MESSAGE,
    notDeleted: materialMessages.RAW_MATERIAL_NOT_DELETED_MESSAGE,
    key: byName,
    links: [],
  },
  material: {
    taken: materialMessages.MATERIAL_COMBINATION_TAKEN_MESSAGE,
    missing: materialMessages.MATERIAL_NOT_FOUND_MESSAGE,
    notDeleted: materialMessages.MATERIAL_NOT_DELETED_MESSAGE,
    key: ({ rawMaterialId, shapeId, width }) => `${rawMaterialId} ${shapeId} ${Number(width)}`,
    links: [],
  },
  partReference: {
    taken: partMessages.PART_REFERENCE_TAKEN_MESSAGE,
    missing: partMessages.PART_REFERENCE_NOT_FOUND_MESSAGE,
    notDeleted: partMessages.PART_REFERENCE_NOT_DELETED_MESSAGE,
    // Only a Cliente can have the name already
    key: ({ clientId, reference }) => (clientId === null ? null : `${clientId} ${reference}`),
    links: [["clientId", "client", clientMessages.DELETED_CLIENT_NOT_ASSIGNABLE_MESSAGE]],
  },
};

interface TRows {
  rows: Record<TEntity, Array<TRow>>;
  emails: Array<number>;
  folders: Array<string>;
}
interface TWorld extends TRows {
  next: Record<TEntity, number>;
  stocked: Array<number>;
  // In the order they happened, as creating restores the Material deleted last
  deletions: Array<string>;
}

const live = (values: TValues, id: number): TRow => ({ ...normalize(values), id, deleted: false });

// The rows every history starts with, for the requests to link to
const SEED: Record<TEntity, Array<TRow>> = {
  client: [live({ ...CLIENT, name: "one" }, 1), live({ ...CLIENT, name: "two" }, 2)],
  deliveryMethod: [live({ name: "road" }, 1), live({ name: "air" }, 2)],
  paymentMethod: [
    live({ name: "wire", generatesReceipt: false, paymentDeadlineDays: null }, 1),
    live({ name: "draft", generatesReceipt: true, paymentDeadlineDays: 60 }, 2),
  ],
  rawMaterial: [
    live({ name: "iron", price: null, density: null }, 1),
    live({ name: "tin", price: null, density: null }, 2),
  ],
  material: [],
  partReference: [],
};
const ENTITIES = Object.keys(SEED) as Array<TEntity>;

const newWorld = (): TWorld => ({
  rows: structuredClone(SEED),
  emails: [],
  folders: [],
  next: Object.fromEntries(ENTITIES.map((entity) => [entity, SEED[entity].length + 1])) as Record<TEntity, number>,
  stocked: [],
  deletions: [],
});

type TRefusal = [string, string];
interface TExpected {
  refusal: TRefusal | null;
  returned: unknown;
  rows: TRows;
}

const badRequest = (message: string) => ({ refusal: ["BAD_REQUEST", message] as TRefusal });

// What one request owes, and the rows it leaves. A refused one returns before it changes them
function step(world: TWorld, action: TAction): { refusal?: TRefusal; returned?: TRow } {
  if (action.kind === "twin") {
    const materials = world.rows.material;
    const original = materials.find(({ id, deleted }) => id === action.id && deleted);
    if (original === undefined) return {};
    // Postgres spends the id even when the combination is already live
    const copy = { ...original, id: world.next.material++, deleted: false };
    if (!materials.some((each) => !each.deleted && RULES.material.key(each) === RULES.material.key(original)))
      materials.push(copy);
    return {};
  }
  if (action.kind !== "request") {
    const isThere = world.rows[action.kind === "email" ? "client" : "material"].some(({ id }) => id === action.id);
    const list = action.kind === "email" ? world.emails : world.stocked;
    if (isThere && !list.includes(action.id)) list.push(action.id);
    return {};
  }
  const { entity, operation } = action;
  const rules = RULES[entity];
  const rows = world.rows[entity];
  const row = rows.find(({ id, deleted }) => id === action.id && deleted === (operation === "restore"));
  const isTaken = (candidate: TRow) => {
    const key = rules.key(candidate);
    return key !== null && rows.some((o) => !o.deleted && o.id !== candidate.id && rules.key(o) === key);
  };
  const isRawMaterialDeleted = ({ rawMaterialId }: TRow) =>
    world.rows.rawMaterial.some(({ id, deleted }) => id === rawMaterialId && deleted);
  const conflict = { refusal: ["CONFLICT", rules.taken] as TRefusal };
  const sent = normalize(operation === "create" || operation === "update" ? INPUTS[entity][action.input] : {});
  // A Referencia keeps its Artículo when it is saved
  if (operation === "update") delete sent.partId;

  const previous = operation === "update" ? rows.find(({ id }) => id === action.id) : undefined;
  for (const [field, target, message] of rules.links) {
    const id = sent[field];
    if (id !== previous?.[field] && world.rows[target].some((each) => each.id === id && each.deleted))
      return badRequest(message);
  }

  switch (operation) {
    case "create": {
      const lastDeleted = [...world.deletions]
        .reverse()
        .map((deletion) => rows.find((each) => each.deleted && deletion === `${entity} ${each.id}`));
      const twin =
        entity === "material"
          ? lastDeleted.find((each) => each !== undefined && rules.key(each) === rules.key(live(sent, 0)))
          : undefined;
      // Postgres spends the id of an insert that is then refused
      const created: TRow = twin === undefined ? live(sent, world.next[entity]++) : { ...twin, deleted: false };
      if (isTaken(created)) return conflict;
      if (entity === "material" && isRawMaterialDeleted(created))
        return badRequest(materialMessages.INACTIVE_RAW_MATERIAL_DELETED_MESSAGE);
      if (twin === undefined) rows.push(created);
      else Object.assign(twin, created);
      if (entity === "client") world.folders.push(`${created.id} - ${created.name}`);
      return { returned: { ...created } };
    }
    case "update": {
      if (row === undefined) return { refusal: ["NOT_FOUND", rules.missing(action.id)] };
      const updated = { ...row, ...sent };
      if (isTaken(updated)) return conflict;
      return { returned: { ...Object.assign(row, updated) } };
    }
    case "delete": {
      if (row === undefined) return { refusal: ["NOT_FOUND", rules.missing(action.id)] };
      const isStocked = (material: TRow) => world.stocked.includes(material.id);
      if (entity === "material" && isStocked(row))
        return badRequest(materialMessages.MATERIAL_NOT_DELETED_STOCK_MESSAGE);
      if (
        entity === "rawMaterial" &&
        world.rows.material.some((each) => each.rawMaterialId === row.id && isStocked(each))
      )
        return badRequest(materialMessages.RAW_MATERIAL_NOT_DELETED_STOCK_MESSAGE);
      row.deleted = true;
      world.deletions.push(`${entity} ${row.id}`);
      if (entity === "client") world.emails = world.emails.filter((id) => id !== row.id);
      for (const [field, target] of RULES.client.links) {
        if (target !== entity) continue;
        for (const client of world.rows.client) if (client[field] === row.id) client[field] = null;
      }
      return { returned: { ...row } };
    }
    case "restore": {
      if (row === undefined) return { refusal: ["NOT_FOUND", rules.notDeleted(action.id)] };
      const restored = { ...row, deleted: false };
      if (isTaken(restored)) return conflict;
      if (entity === "material" && isRawMaterialDeleted(row))
        return badRequest(materialMessages.INACTIVE_RAW_MATERIAL_DELETED_MESSAGE);
      row.deleted = false;
      return { returned: { ...row } };
    }
  }
}

const byId = <T extends { id: number }>(rows: Array<T>) => [...rows].sort((a, b) => a.id - b.id);
const rowsOf = ({ rows, emails, folders }: TRows): TRows =>
  structuredClone({
    rows: Object.fromEntries(ENTITIES.map((entity) => [entity, byId(rows[entity])])) as TRows["rows"],
    emails: [...emails].sort((a, b) => a - b),
    folders: [...folders].sort(),
  });

function run(actions: Array<TAction>): Array<TExpected> {
  const world = newWorld();
  return actions.map((action) => {
    const { refusal = null, returned = null } = step(world, action);
    return { refusal, returned, rows: rowsOf(world) };
  });
}

// ---- The driver ----

const TABLES = {
  client: schema.dbTableClient,
  deliveryMethod: schema.dbTableDeliveryMethod,
  paymentMethod: schema.dbTablePaymentMethod,
  rawMaterial: schema.dbTableRawMaterial,
  material: schema.dbTableMaterial,
  partReference: schema.dbTablePartReference,
};

const toRow = ({ deletedAt, ...row }: Record<string, unknown>) => ({ ...row, deleted: deletedAt !== null }) as TRow;

async function createWorld() {
  await resetDatabase();
  fs.rmSync(process.env.SELL_ORDER_ROOT_PATH!, { force: true, recursive: true });
  // The method each Cliente links to has to be there before it
  for (const entity of ["deliveryMethod", "paymentMethod", "rawMaterial", "client"] as const) {
    const table: typeof schema.dbTableDeliveryMethod = TABLES[entity] as typeof schema.dbTableDeliveryMethod;
    // Without the id and the flag, which the database sets
    await db.insert(table).values(SEED[entity].map(({ id: _id, deleted: _deleted, ...values }) => values as never));
  }
  await db.insert(schema.dbTableShape).values({ name: "round" });
  await db.insert(schema.dbTablePart).values([{ description: "a" }, { description: "b" }]);
}

async function readRows(): Promise<TRows> {
  const [tables, emails] = await Promise.all([
    Promise.all(ENTITIES.map(async (entity) => [entity, (await db.select().from(TABLES[entity])).map(toRow)])),
    db.select().from(schema.dbTableClientInvoiceEmail),
  ]);
  const root = process.env.SELL_ORDER_ROOT_PATH!;
  return rowsOf({
    rows: Object.fromEntries(tables) as TRows["rows"],
    emails: emails.map(({ clientId }) => clientId),
    folders: fs.existsSync(root) ? fs.readdirSync(root) : [],
  });
}

const pathOf = ({ entity, operation }: TRequest) => `${entity}.${operation}`;

function declaredBy(action: TRequest) {
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Partial<
    Record<string, { _def: { meta?: Partial<TProcedureMeta> } }>
  >;
  return procedures[pathOf(action)]?._def.meta?.writes?.map(getTableName) ?? [];
}

async function send(action: TRequest) {
  const { entity, operation, id } = action;
  const procedures = getCaller(true)[entity] as unknown as Record<string, (input: object) => Promise<unknown>>;
  const values = INPUTS[entity][action.input];
  const saved = { ...values };
  delete saved.partId;
  const inputs = { create: values, update: { ...saved, id }, delete: { id }, restore: { id } };
  return (await procedures[operation](inputs[operation])) as { item: Record<string, unknown> };
}

async function addDirectly({ kind, id }: TDirect) {
  if (kind === "email") {
    const client = await db.select().from(schema.dbTableClient).where(eq(schema.dbTableClient.id, id));
    if (client.length > 0) {
      await db.insert(schema.dbTableClientInvoiceEmail).values({ clientId: id, email: "a@b.es" }).onConflictDoNothing();
    }
    return;
  }
  const material = await db.select().from(schema.dbTableMaterial).where(eq(schema.dbTableMaterial.id, id));
  if (kind === "twin") {
    if (material.length > 0 && material[0].deletedAt !== null) {
      const { rawMaterialId, shapeId, width } = material[0];
      await db.insert(schema.dbTableMaterial).values({ rawMaterialId, shapeId, width }).onConflictDoNothing();
    }
    return;
  }
  if (material.length > 0) {
    await db
      .insert(schema.dbTableMaterialLot)
      .values({ materialId: id, receivedAt: new Date(), receivedQuantity: 1, unit: MaterialLotUnit.Bar });
  }
}

interface TStep {
  refusal: TRefusal | null;
  returned: unknown;
  rows: TRows;
  undeclared: Array<string>;
}

async function perform(action: TAction) {
  if (action.kind !== "request") {
    await addDirectly(action);
    return { refusal: null, returned: null };
  }
  try {
    return { refusal: null, returned: toRow((await send(action)).item) };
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
    const { refusal, returned } = await perform(action);
    const after = await readTables();
    const declared = action.kind === "request" ? declaredBy(action) : null;
    const undeclared =
      declared === null
        ? []
        : Object.keys(after).filter((name) => after[name] !== before[name] && !declared.includes(name));
    observe(`after action ${index + 1} (${action.kind === "request" ? pathOf(action) : action.kind})`, {
      refusal,
      returned,
      rows: await readRows(),
      undeclared,
    } satisfies TStep);
    before = after;
  }
}

// ---- The histories ----

const request = (entity: TEntity, operation: TOperation, id: number, input = 0): TRequest => ({
  kind: "request",
  entity,
  operation,
  id,
  input,
});
const create = (entity: TEntity, input = 0) => request(entity, "create", 0, input);
const update = (entity: TEntity, id: number, input = 0) => request(entity, "update", id, input);
const remove = (entity: TEntity, id: number) => request(entity, "delete", id);
const restore = (entity: TEntity, id: number) => request(entity, "restore", id);
const email = (id: number): TAction => ({ kind: "email", id });
const stock = (id: number): TAction => ({ kind: "stock", id });
const twin = (id: number): TAction => ({ kind: "twin", id });

// A Material is never saved, only created, deleted and restored
const OPERATIONS = ENTITIES.flatMap((entity) =>
  (["create", "update", "delete", "restore"] as const)
    .filter((operation) => entity !== "material" || operation !== "update")
    .map((operation) => [entity, operation] as const),
);
const id = fc.constantFrom(1, 2, 3, 4, MISSING);

const requestOf = ([entity, operation]: (typeof OPERATIONS)[number]) =>
  fc.record({
    kind: fc.constant("request" as const),
    entity: fc.constant(entity),
    operation: fc.constant(operation),
    id: operation === "create" ? fc.constant(0) : id,
    input: operation === "create" || operation === "update" ? fc.nat(INPUTS[entity].length - 1) : fc.constant(0),
  });

const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  { weight: 10, arbitrary: fc.oneof(...OPERATIONS.map(requestOf)) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constantFrom("email" as const, "stock" as const, "twin" as const), id }),
  },
);

const ACCEPTED: Array<TAction> = [
  create("client"),
  update("client", 3, 1),
  update("client", 3, 2),
  email(1),
  email(3),
  remove("client", 3),
  restore("client", 3),
  create("deliveryMethod"),
  update("deliveryMethod", 3, 2),
  create("paymentMethod"),
  update("paymentMethod", 3, 1),
  update("client", 1, 1),
  remove("deliveryMethod", 1),
  remove("paymentMethod", 1),
  restore("deliveryMethod", 1),
  restore("paymentMethod", 1),
  create("rawMaterial"),
  update("rawMaterial", 3, 2),
  create("material"),
  remove("material", 1),
  // The same width written otherwise brings the deleted Material back
  create("material", 1),
  create("material", 2),
  remove("material", 1),
  remove("material", 2),
  restore("material", 1),
  create("material", 3),
  remove("material", 3),
  create("material", 3),
  // A deleted Material comes back only for its own Forma, Materia prima and width, though others were deleted later
  remove("material", 3),
  remove("material", 1),
  create("material", 3),
  remove("material", 3),
  create("material"),
  remove("material", 1),
  create("material", 4),
  remove("rawMaterial", 2),
  restore("rawMaterial", 2),
  // Of two deleted rows, only the one asked for comes back
  create("rawMaterial"),
  remove("rawMaterial", 3),
  remove("rawMaterial", 4),
  restore("rawMaterial", 4),
  create("partReference"),
  create("partReference", 3),
  create("partReference", 3),
  update("partReference", 1, 2),
  update("partReference", 1, 3),
  remove("partReference", 1),
  restore("partReference", 1),
  remove("partReference", 2),
  remove("partReference", 3),
  restore("partReference", 3),
];

const REFUSED: Array<TAction> = [
  create("client"),
  create("client", 1),
  update("client", 1, 1),
  update("client", MISSING),
  remove("client", MISSING),
  restore("client", 1),
  remove("client", 3),
  create("client"),
  restore("client", 3),
  remove("deliveryMethod", 1),
  create("client", 1),
  update("client", 2, 1),
  remove("paymentMethod", 2),
  create("client", 2),
  create("deliveryMethod"),
  create("deliveryMethod", 1),
  update("deliveryMethod", 2, 1),
  update("deliveryMethod", 1),
  remove("deliveryMethod", 1),
  restore("deliveryMethod", 2),
  remove("deliveryMethod", 3),
  create("deliveryMethod"),
  restore("deliveryMethod", 3),
  create("paymentMethod"),
  create("paymentMethod", 1),
  update("paymentMethod", 1, 1),
  update("paymentMethod", MISSING),
  remove("paymentMethod", MISSING),
  restore("paymentMethod", 1),
  remove("paymentMethod", 3),
  create("paymentMethod"),
  restore("paymentMethod", 3),
  create("rawMaterial"),
  create("rawMaterial", 1),
  update("rawMaterial", 1, 1),
  update("rawMaterial", MISSING),
  remove("rawMaterial", MISSING),
  restore("rawMaterial", 1),
  remove("rawMaterial", 3),
  create("rawMaterial"),
  restore("rawMaterial", 3),
  create("material"),
  create("material", 1),
  create("material", 2),
  create("material", 3),
  create("material", 3),
  remove("material", MISSING),
  restore("material", 1),
  remove("material", 4),
  twin(4),
  restore("material", 4),
  stock(1),
  remove("material", 1),
  remove("rawMaterial", 1),
  remove("material", 3),
  remove("rawMaterial", 2),
  create("material", 2),
  restore("material", 3),
  create("material", 4),
  create("partReference"),
  create("partReference", 1),
  update("partReference", MISSING),
  remove("partReference", MISSING),
  restore("partReference", 1),
  remove("partReference", 1),
  create("partReference"),
  restore("partReference", 1),
  create("partReference", 2),
  update("partReference", 4),
  remove("client", 2),
  create("partReference", 2),
  update("partReference", 3, 2),
];

// ---- The properties ----

const statesOf = (outcome: string) => OPERATIONS.map(([entity, operation]) => `${entity}.${operation} ${outcome}`);

function reachedStates(actions: Array<TAction>) {
  const expected = run(actions);
  return actions.flatMap((action, index) =>
    action.kind === "request" ? [`${pathOf(action)} ${expected[index].refusal ? "refused" : "accepted"}`] : [],
  );
}

const getOptions = (id: string, states: Array<string>, history: Array<TAction>, refused: boolean) => ({
  histories: {
    arbitrary: fc.array(actionArbitrary, { maxLength: 80, size: "max" }),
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

const OWNS = [
  "src/trpc/client.ts",
  "src/trpc/delivery-method.ts",
  "src/trpc/material.ts",
  "src/trpc/part-reference.ts",
  "src/trpc/payment-method.ts",
  "src/trpc/raw-material.ts",
];

oracleProperty({
  id: "maintenance-request-saves-sent",
  owns: OWNS,
  law: {
    statement:
      "For every accepted request, the database holds exactly what was sent, nothing else changes beyond what the " +
      "request is defined to take with it, the request returns the row it wrote, and every table it changes is among " +
      "those its procedure declares.",
    authority:
      DECISION +
      "the law approved for Tratamientos holds for every other request. What a request takes with it is in its router: " +
      "a deleted method leaves the Clientes, a deleted Cliente loses its invoice emails, a new one gets a folder, and " +
      "a Material created again is the deleted one.",
    limits: "One request at a time.",
  },
  ...getOptions("maintenance-request-saves-sent", statesOf("accepted"), ACCEPTED, false),
  calibrations: [
    {
      name: "a name saved untrimmed",
      law: "maintenance-request-saves-sent",
      history: { constructed: "every request" },
      corrupt: corrupted((seen) => (seen.rows.rows.client[2].name = " Acme "), 0),
    },
  ],
});

oracleProperty({
  id: "maintenance-request-refusal-named",
  owns: [...OWNS, "src/db/functions/material.ts#hasMaterialStock"],
  law: {
    statement: "For every refused request, it answers with the code and message of its reason and changes nothing.",
    authority:
      DECISION +
      "the law approved for Tratamientos holds for every other request, and two Materiales without Forma of the same " +
      "Materia prima and width are refused.",
    limits: "One request at a time, with the values the forms send.",
  },
  ...getOptions("maintenance-request-refusal-named", statesOf("refused"), REFUSED, true),
  calibrations: [
    {
      name: "another reason named",
      law: "maintenance-request-refusal-named",
      history: { constructed: "every request" },
      corrupt: corrupted((seen) => (seen.refusal = ["CONFLICT", "other"]), 1),
    },
  ],
});
