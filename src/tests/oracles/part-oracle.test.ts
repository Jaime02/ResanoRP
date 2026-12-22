/*
This oracle owns the Artículo's promises of src/trpc/part.ts for an edit, a deletion, a restore and a creation with its
Referencia: what an edit saves, which requests on an Artículo that is not there are refused as NOT_FOUND, what a refused
creation leaves behind, which deleted Material or Materia prima a creation may not name, which tables each request
writes, and the Tratamiento that a creation or an edit names. It is checked on the rows after every request to the real
router over a real Postgres.

```ts
part.createWithPartReference(form) // → one new Artículo with the Referencia, Materiales, prices and folder sent
part.update({ id: 1, description: " B ", coatingId: 1, ... }) // → Artículo 1 saves "B" on tratamiento 1, no other Artículo changes
part.update({ id: 1, ... }) // → NOT_FOUND when Artículo 1 is deleted
part.delete({ id: 1 }) // → NOT_FOUND when Artículo 1 is deleted
part.restore({ id: 1 }) // → NOT_FOUND when Artículo 1 is live
part.createWithPartReference(form) // → refused, it leaves no Artículo, Referencia, Material, price or folder
part.update({ id: 1, coatingId: 99, ... }) // → NOT_FOUND "Tratamiento con ID 99 no encontrado"
```

A screen shows a deleted Artículo read-only, but a screen left open while another user deletes it still sends the edit or
the deletion, and a second deletion would overwrite the date the Artículo was deleted. The server is where those are
refused.

An edit has three checks, in this order: the Tratamiento it names must exist, the Artículo must be live, and the
Tratamiento must not be deleted. The first comes before the Artículo is looked at, so a missing Tratamiento is named
even when the Artículo is not there. The Tratamiento a request keeps is read under a lock, so it cannot be deleted while
the request runs.

For every creation inside the schema that names a free Referencia, no missing or deleted Tratamiento and no deleted
Material or Materia prima, it is accepted, it adds one Artículo with its text trimmed and blank optional text as none, its
Tratamiento and its shape, with the Referencia, Material links, prices and folder sent, and nothing else changes. A
Referencia is free when its client has no live one of the same trimmed text. For every edit inside the schema of a live Artículo whose Tratamiento is none or a live one, it is accepted, it saves its
text trimmed with blank optional text as none, and its Tratamiento and shape as sent, and no other Artículo changes. For every edit
or deletion of an Artículo that is deleted or not there, and every restore of one that is live or not there, it is refused
as NOT_FOUND. For every creation that is refused, no Artículo, Referencia, Material link, price or folder is left. For
every creation that names a deleted Material or a deleted Materia prima, it is refused. For every request, the tables it
changes are among those its procedure declares in `meta.writes`, and a request outside the schema is refused as a bad
request and changes nothing. For every creation or edit inside the schema that names a Tratamiento id that does not
exist, it is refused as NOT_FOUND naming that id.

The histories send every request from a grammar over Artículos named by position, two Tratamientos, two shapes, two Materiales
with their Materias primas, and Referencias that repeat, put Órdenes on Artículos straight in the database, and the constructed histories name each state of each law. The model
reads the rows before each request, and each law states what the request must leave.

Limits: the requests run one after another. A creation or an edit that names a deleted Tratamiento is refused by the
code today, but no approved law says what it must leave, so the oracle does not judge it. Blueprint files are not
written. The procedures printTag and copy are not judged here: they are
inline in src/trpc/part.ts, so the file is owned whole and their gaps stay open, as the catalogue oracle already records.
*/
import fs from "node:fs";
import { isDeepStrictEqual } from "node:util";

import { oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import type { AnyRouter } from "@trpc/server";
import { eq, getTableName, sql } from "drizzle-orm";
import fc from "fast-check";

import type { TProcedureMeta } from "@/trpc";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { COATING_NOT_FOUND_MESSAGE } = await import("@/messages/coating");
const { appRouter } = await import("@/trpc/app-router");

const NO_SUCH_ID = 99;
const CLIENT_ID = 1;
const DATE = new Date("2026-01-01T00:00:00Z");
const PRICES = [
  { price: "1", quantity: 1, createdAt: DATE.toISOString(), clientId: CLIENT_ID },
  { price: null, quantity: 5, createdAt: DATE.toISOString(), clientId: null },
];
const SET_DELETED_TABLES = ["coating", "material", "rawMaterial"] as const;
const TABLES = [
  schema.dbTablePart,
  schema.dbTablePartReference,
  schema.dbTablePartMaterial,
  schema.dbTablePartPrice,
  schema.dbTableBlueprint,
  schema.dbTableCoating,
  schema.dbTableMaterial,
  schema.dbTableRawMaterial,
  schema.dbTableProductionOrder,
];
const EDGES = "every edge of the law";
const DECISION = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-22: ";

interface TFields {
  description: string;
  length: string | null;
  width: string | null;
  notes: string | null;
  coatingId: number | null;
  shapeId: number | null;
}
type TTable = (typeof SET_DELETED_TABLES)[number];
// `part` is a position, one past the last row naming a row that is not there, and -1 names the invalid id 0
type TAction =
  | {
      kind: "create";
      fields: TFields;
      reference: string;
      clientDescription: string;
      material: number | null;
      prices: number;
    }
  | { kind: "order"; part: number }
  | { kind: "update"; part: number; fields: TFields }
  | { kind: "delete" | "restore"; part: number }
  | { kind: "setDeleted"; table: TTable; id: number; deleted: boolean };

// The action with its position made into the id it names
type TRequest =
  | Extract<TAction, { kind: "create" | "setDeleted" }>
  | { kind: "order"; id: number }
  | { kind: "update"; id: number; fields: TFields }
  | { kind: "delete" | "restore"; id: number };

interface TPart {
  id: number;
  description: string;
  length: string | null;
  width: string | null;
  notes: string | null;
  coating: number | null;
  shape: number | null;
  deleted: boolean;
}
interface TState {
  parts: Array<TPart>;
  coatings: Array<{ id: number; deleted: boolean }>;
  materials: Array<{ id: number; rawMaterialId: number; deleted: boolean }>;
  raws: Array<{ id: number; deleted: boolean }>;
  folders: Array<string>;
  references: Array<{
    partId: number;
    clientId: number | null;
    reference: string;
    clientDescription: string;
    deleted: boolean;
  }>;
  links: Array<{ partId: number; materialId: number }>;
  prices: Array<{
    partId: number;
    clientId: number | null;
    price: string | null;
    quantity: number | null;
    createdAt: string | null;
  }>;
}
interface TStep {
  request: TRequest;
  refusal: { code: string; message: string } | null;
  before: TState;
  state: TState;
  changed: Array<string>;
  declared: Array<string> | null;
}
type TJudged = TStep & { checkpoint: string };

// ---- The driver ----

const rootPath = () => process.env.BLUEPRINT_ROOT_PATH!;

const pickId = (parts: Array<TPart>, position: number) => parts[position]?.id ?? NO_SUCH_ID;

function toRequest({ parts }: TState, action: TAction): TRequest {
  if (action.kind === "create" || action.kind === "setDeleted") return action;
  const { part, ...rest } = action;
  return { ...rest, id: part < 0 ? part + 1 : pickId(parts, part) };
}

function formOf({ fields, reference, clientDescription, material, prices }: Extract<TRequest, { kind: "create" }>) {
  const form = new FormData();
  const values = {
    clientDescription,
    clientId: CLIENT_ID,
    coatingId: fields.coatingId,
    description: fields.description,
    length: fields.length,
    materialIds: JSON.stringify(material === null ? [] : [material]),
    notes: fields.notes,
    prices: JSON.stringify(PRICES.slice(0, prices)),
    reference,
    shapeId: fields.shapeId,
    width: fields.width,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value !== null) form.append(key, String(value));
  }
  return form;
}

async function send(request: TRequest) {
  const { part, coating, material, rawMaterial } = getCaller(true);
  switch (request.kind) {
    case "create":
      return part.createWithPartReference(formOf(request));
    case "update":
      return part.update({ ...request.fields, id: request.id });
    case "delete":
      return part.delete({ id: request.id });
    case "restore":
      return part.restore({ id: request.id });
    case "order":
      // Only an Artículo that is there gets an Orden
      return db.insert(schema.dbTableProductionOrder).select(
        db
          .select({
            createdAt: sql`${DATE.toISOString()}::timestamptz`.as("createdAt"),
            partId: schema.dbTablePart.id,
          })
          .from(schema.dbTablePart)
          .where(eq(schema.dbTablePart.id, request.id)),
      );
    case "setDeleted": {
      const endpoint = { coating, material, rawMaterial }[request.table];
      return request.deleted ? endpoint.delete({ id: request.id }) : endpoint.restore({ id: request.id });
    }
  }
}

async function readState(): Promise<TState> {
  const parts = await db.query.dbTablePart.findMany({ orderBy: { id: "asc" } });
  const coatings = await db.query.dbTableCoating.findMany({ orderBy: { id: "asc" } });
  const materials = await db.query.dbTableMaterial.findMany({ orderBy: { id: "asc" } });
  const raws = await db.query.dbTableRawMaterial.findMany({ orderBy: { id: "asc" } });
  const references = await db.query.dbTablePartReference.findMany({ orderBy: { id: "asc" } });
  const links = await db.query.dbTablePartMaterial.findMany({ orderBy: { partId: "asc", materialId: "asc" } });
  const prices = await db.query.dbTablePartPrice.findMany({ orderBy: { id: "asc" } });
  return {
    references: references.map(({ partId, clientId, reference, clientDescription, deletedAt }) => ({
      partId,
      clientId,
      reference,
      clientDescription,
      deleted: deletedAt !== null,
    })),
    links: links.map(({ partId, materialId }) => ({ partId, materialId })),
    prices: prices.map(({ partId, clientId, price, quantity, createdAt }) => ({
      partId,
      clientId,
      price,
      quantity,
      createdAt: createdAt?.toISOString() ?? null,
    })),
    parts: parts.map(({ id, description, length, width, notes, coatingId, shapeId, deletedAt }) => ({
      id,
      description,
      length,
      width,
      notes,
      coating: coatingId,
      shape: shapeId,
      deleted: deletedAt !== null,
    })),
    coatings: coatings.map(({ id, deletedAt }) => ({ id, deleted: deletedAt !== null })),
    materials: materials.map(({ id, rawMaterialId, deletedAt }) => ({
      id,
      rawMaterialId,
      deleted: deletedAt !== null,
    })),
    raws: raws.map(({ id, deletedAt }) => ({ id, deleted: deletedAt !== null })),
    folders: fs.readdirSync(rootPath()).sort(),
  };
}

async function readRows() {
  return Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => [
        getTableName(table),
        (await db.select().from(table)).map((row) => JSON.stringify(row)).sort(),
      ]),
    ),
  );
}

const PROCEDURES = {
  create: "createWithPartReference",
  update: "update",
  delete: "delete",
  restore: "restore",
  setDeleted: null,
  order: null,
} satisfies Record<TRequest["kind"], string | null>;

function getDeclared({ kind }: TRequest) {
  const procedure = PROCEDURES[kind];
  if (procedure === null) return null;
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Record<string, { _def: { meta?: TProcedureMeta } }>;
  return (procedures[`part.${procedure}`]?._def.meta?.writes ?? []).map(getTableName);
}

async function createWorld() {
  await resetDatabase();
  fs.rmSync(rootPath(), { force: true, recursive: true });
  fs.mkdirSync(rootPath(), { recursive: true });
  await db.insert(schema.dbTableClient).values({
    address: "a",
    city: "c",
    legalName: "l",
    name: "n",
    postalCode: "0",
    taxId: "t",
  });
  await db.insert(schema.dbTableShape).values([{ name: "shape 1" }, { name: "shape 2" }]);
  await db.insert(schema.dbTableCoating).values([{ name: "coating 1" }, { name: "coating 2" }]);
  await db.insert(schema.dbTableRawMaterial).values([{ name: "a" }, { name: "b" }]);
  await db.insert(schema.dbTableMaterial).values([
    { rawMaterialId: 1, width: "1" },
    { rawMaterialId: 2, width: "2" },
  ]);
}

async function driver(actions: Array<TAction>, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld();
  let rows = await readRows();
  let state = await readState();
  for (const [index, action] of actions.entries()) {
    const before = state;
    const request = toRequest(before, action);
    let refusal: TStep["refusal"] = null;
    try {
      await send(request);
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
      refusal,
      before,
      state,
      changed,
      declared: getDeclared(request),
    } satisfies TStep);
  }
}

// ---- The model: what each request must leave, read from the rows it met ----

const isPositiveInteger = (value: number) => Number.isInteger(value) && value > 0;
const findPart = ({ parts }: TState, id: number) => parts.find((part) => part.id === id);
const coatingOf = ({ coatings }: TState, id: number) => coatings.find((coating) => coating.id === id);
const materialOf = ({ materials }: TState, id: number) => materials.find((material) => material.id === id);
const rawOf = ({ raws }: TState, id: number) => raws.find((raw) => raw.id === id);

function isUsable(state: TState, id: number) {
  const material = materialOf(state, id);
  return material !== undefined && !material.deleted && rawOf(state, material.rawMaterialId)?.deleted === false;
}

function isOutsideSchema({ request }: TStep) {
  switch (request.kind) {
    case "create":
      return request.fields.description.trim() === "" || request.reference.trim() === "";
    case "update":
      return !isPositiveInteger(request.id) || request.fields.description.trim() === "";
    case "delete":
    case "restore":
      return !isPositiveInteger(request.id);
    case "setDeleted":
    case "order":
      return false;
  }
}

const trimmedOrNone = (text: string | null) => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

const isLiveOrNoCoating = (state: TState, id: number | null) => id === null || coatingOf(state, id)?.deleted === false;

const savedFields = ({ description, length, width, notes, coatingId, shapeId }: TFields) => ({
  description: description.trim(),
  length: trimmedOrNone(length),
  width: trimmedOrNone(width),
  notes: trimmedOrNone(notes),
  coating: coatingId,
  shape: shapeId,
});

function isValidCreation(step: TStep): step is TStep & { request: Extract<TRequest, { kind: "create" }> } {
  const { request, before } = step;
  if (request.kind !== "create" || isOutsideSchema(step)) return false;
  const taken = before.references.some(
    ({ clientId, reference, deleted }) => !deleted && clientId === CLIENT_ID && reference === request.reference.trim(),
  );
  return (
    !taken &&
    isLiveOrNoCoating(before, request.fields.coatingId) &&
    (request.material === null || isUsable(before, request.material))
  );
}

function creationSaved(step: TStep) {
  if (!isValidCreation(step)) return null;
  const { request, refusal, before, state, changed } = step;
  if (refusal !== null) return `the valid creation was refused with ${refusal.code}: ${refusal.message}`;
  // The database picks the id
  const id = state.parts.find((part) => findPart(before, part.id) === undefined)?.id ?? NO_SUCH_ID;
  const owed = {
    parts: [...before.parts, { id, ...savedFields(request.fields), deleted: false }],
    references: [
      ...before.references,
      {
        partId: id,
        clientId: CLIENT_ID,
        reference: request.reference.trim(),
        clientDescription: request.clientDescription.trim(),
        deleted: false,
      },
    ],
    links: [...before.links, ...(request.material === null ? [] : [{ partId: id, materialId: request.material }])],
    prices: [...before.prices, ...PRICES.slice(0, request.prices).map((price) => ({ partId: id, ...price }))],
  };
  const left = { parts: state.parts, references: state.references, links: state.links, prices: state.prices };
  if (!isDeepStrictEqual(left, owed)) return `the creation left ${JSON.stringify(left)}, not ${JSON.stringify(owed)}`;
  const folders = state.folders.filter((folder) => !before.folders.includes(folder));
  if (folders.length !== 1 || (folders[0] !== String(id) && !folders[0].startsWith(`${id} - `))) {
    return `the creation of Artículo ${id} added the folders ${JSON.stringify(folders)}`;
  }
  const others = [
    schema.dbTableCoating,
    schema.dbTableMaterial,
    schema.dbTableRawMaterial,
    schema.dbTableProductionOrder,
  ]
    .map(getTableName)
    .filter((table) => changed.includes(table));
  return others.length === 0 ? null : `the creation also changed ${others.join(", ")}`;
}

function isValidEdit(step: TStep): step is TStep & { request: Extract<TRequest, { kind: "update" }> } {
  if (step.request.kind !== "update" || isOutsideSchema(step)) return false;
  const part = findPart(step.before, step.request.id);
  return part !== undefined && !part.deleted && isLiveOrNoCoating(step.before, step.request.fields.coatingId);
}

function editSaved(step: TStep) {
  if (!isValidEdit(step)) return null;
  const { request, refusal, before, state } = step;
  if (refusal !== null) return `the valid edit was refused with ${refusal.code}: ${refusal.message}`;
  const saved = savedFields(request.fields);
  const owed = before.parts.map((part) => (part.id === request.id ? { ...part, ...saved } : part));
  return isDeepStrictEqual(state.parts, owed)
    ? null
    : `the edit left ${JSON.stringify(state.parts)}, not ${JSON.stringify(owed)}`;
}

function notThereRefused(step: TJudged) {
  const { before, refusal, request } = step;
  if (request.kind !== "update" && request.kind !== "delete" && request.kind !== "restore") return null;
  if (isOutsideSchema(step)) return null;
  const part = findPart(before, request.id);
  const notThere = request.kind === "restore" ? part?.deleted !== true : part === undefined || part.deleted;
  if (!notThere) return null;
  if (refusal === null) return `${request.kind} of an Artículo that is not there was accepted`;
  return refusal.code === "NOT_FOUND"
    ? null
    : `${request.kind} of an Artículo that is not there was refused with ${refusal.code}: ${refusal.message}`;
}

function refusedCreationLeft({ request, refusal, before, state, changed }: TJudged) {
  if (request.kind !== "create" || refusal === null) return null;
  const folderChanged = !isDeepStrictEqual(state.folders, before.folders);
  return changed.length === 0 && !folderChanged
    ? null
    : `the refused creation changed ${JSON.stringify(changed)} and folders ${JSON.stringify(state.folders)}`;
}

function unusableCreationRefused(step: TJudged) {
  const { request, refusal, before } = step;
  if (request.kind !== "create" || refusal !== null) return null;
  if (request.material === null || isUsable(before, request.material)) return null;
  return `a creation naming the deleted Material or Materia prima ${request.material} was accepted`;
}

function writesDeclared(step: TJudged) {
  const { request, refusal, changed, declared } = step;
  if (isOutsideSchema(step)) {
    return refusal?.code === "BAD_REQUEST" && changed.length === 0
      ? null
      : `the ${request.kind} outside the schema was ${refusal === null ? "accepted" : `refused with ${refusal.code}`} and changed ${JSON.stringify(changed)}`;
  }
  if (declared === null) return null;
  const undeclared = changed.filter((table) => !declared.includes(table));
  return undeclared.length === 0
    ? null
    : `the ${request.kind} wrote ${undeclared.join(", ")}, which its procedure does not declare`;
}

function missingTratamientoNamed(step: TJudged) {
  const { request, refusal, before } = step;
  if (request.kind !== "create" && request.kind !== "update") return null;
  const { coatingId } = request.fields;
  if (coatingId === null || isOutsideSchema(step) || coatingOf(before, coatingId) !== undefined) return null;
  if (refusal === null) return `a request naming the missing tratamiento ${coatingId} was accepted`;
  return refusal.code === "NOT_FOUND" && refusal.message === COATING_NOT_FOUND_MESSAGE(coatingId)
    ? null
    : `a request naming the missing tratamiento ${coatingId} was refused with ${refusal.code}: ${refusal.message}`;
}

// ---- The histories ----

const position = fc.integer({ min: -1, max: 4 });
const description = fc.constantFrom("a", " A ", "b", "c", " c ", "d", "  ");
const text = fc.constantFrom(null, "", " ", "x", " y ");
const fields = fc.record({
  description,
  length: text,
  width: text,
  notes: text,
  coatingId: fc.constantFrom(null, 1, 2, 3),
  shapeId: fc.constantFrom(null, 1, 2),
});
const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  fc.record({
    kind: fc.constant("create" as const),
    fields,
    reference: fc.constantFrom("R1", " R1 ", "R2", "R3", "  "),
    clientDescription: fc.constantFrom("x", " y "),
    material: fc.constantFrom(null, 1, 2),
    prices: fc.constantFrom(0, 1, 2),
  }),
  fc.record({ kind: fc.constant("order" as const), part: position }),
  fc.record({ kind: fc.constant("update" as const), part: position, fields }),
  fc.record({ kind: fc.constantFrom("delete" as const, "restore" as const), part: position }),
  fc.record({
    kind: fc.constant("setDeleted" as const),
    table: fc.constantFrom(...SET_DELETED_TABLES),
    id: fc.constantFrom(1, 2),
    deleted: fc.boolean(),
  }),
);

const fieldsOf = (overrides: Partial<TFields> = {}): TFields => ({
  description: "a",
  length: null,
  width: null,
  notes: null,
  coatingId: null,
  shapeId: null,
  ...overrides,
});
const create = (
  fieldOverrides: Partial<TFields> = {},
  reference = "R1",
  material: number | null = null,
  prices = 0,
  clientDescription = "x",
): TAction => ({
  kind: "create",
  fields: fieldsOf(fieldOverrides),
  reference,
  clientDescription,
  material,
  prices,
});
const order = (part: number): TAction => ({ kind: "order", part });
const update = (part: number, fieldOverrides: Partial<TFields> = {}): TAction => ({
  kind: "update",
  part,
  fields: fieldsOf(fieldOverrides),
});
const remove = (part: number): TAction => ({ kind: "delete", part });
const restore = (part: number): TAction => ({ kind: "restore", part });
const setDeleted = (table: TTable, id: number, deleted: boolean): TAction => ({
  kind: "setDeleted",
  table,
  id,
  deleted,
});

// ---- The laws, each a relation between the rows before and after one request ----

type TStates = Array<[string, (step: TJudged) => boolean]>;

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

const PROPERTIES: Array<TLawProperty> = [
  {
    id: "part-creation-saves-sent",
    statement:
      "For every creation inside the schema that names a free Referencia, no missing or deleted tratamiento and no " +
      "deleted Material or Materia prima, it is accepted, it adds one Artículo with its text trimmed with blank " +
      "optional text as none, its tratamiento and shape, with the Referencia, Material links, prices and folder sent, " +
      "and nothing else changes.",
    authority: DECISION + "a valid creation saves what was sent.",
    states: [
      ["a valid creation", (step) => isValidCreation(step)],
      [
        "a valid creation with a Material and two prices",
        (step) => isValidCreation(step) && step.request.material !== null && step.request.prices === 2,
      ],
      [
        "a valid creation with a shape, a tratamiento and blank text",
        (step) =>
          isValidCreation(step) &&
          step.request.fields.shapeId !== null &&
          step.request.fields.coatingId !== null &&
          step.request.fields.notes?.trim() === "",
      ],
    ],
    actions: [
      create({ description: " A ", length: " y ", notes: " ", coatingId: 1, shapeId: 2 }, " R1 ", 2, 2, " y "),
      create({ description: "b" }, "R2"),
    ],
    judge: creationSaved,
    wrong: { name: "a creation that saved no price", at: 0, change: ({ state }) => state.prices.pop() },
  },
  {
    id: "part-edit-saves-sent",
    statement:
      "For every edit inside the schema of a live Artículo whose tratamiento is none or a live one, it is accepted, it " +
      "saves its text trimmed with blank optional text as none and its tratamiento and shape as sent, and no other " +
      "Artículo changes.",
    authority: DECISION + "a valid edit saves exactly what was sent, to that Artículo only.",
    states: [
      ["a live Artículo edited", (step) => isValidEdit(step)],
      ["an edit that sets a shape", (step) => isValidEdit(step) && step.request.fields.shapeId !== null],
      ["an edit that clears the tratamiento", (step) => isValidEdit(step) && step.request.fields.coatingId === null],
      [
        "an edit that blanks optional text",
        (step) =>
          isValidEdit(step) &&
          [step.request.fields.length, step.request.fields.width, step.request.fields.notes].some(
            (value) => value !== null && value.trim() === "",
          ),
      ],
    ],
    actions: [
      create({ description: "a", length: "x", coatingId: 1 }),
      update(0, { description: " A ", length: " y ", notes: "", coatingId: 2, shapeId: 1 }),
      update(0, { description: "b", width: "x", coatingId: null }),
    ],
    judge: editSaved,
    wrong: {
      name: "an edit that changed the description of another value",
      at: 1,
      change: ({ state }) => {
        state.parts[0].description = "wrong";
      },
    },
  },
  {
    id: "part-not-there-refused",
    statement:
      "For every edit or deletion of an Artículo that is deleted or not there, and every restore of one that is live or " +
      "not there, it is refused as NOT_FOUND.",
    authority:
      DECISION +
      "an Artículo that is deleted is not there for an edit or a deletion, and one that is live is not there for a restore; " +
      "each is refused as NOT_FOUND.",
    states: [
      [
        "an edit of a deleted Artículo",
        (step) => step.request.kind === "update" && findPart(step.before, step.request.id)?.deleted === true,
      ],
      [
        "a deletion of a deleted Artículo",
        (step) => step.request.kind === "delete" && findPart(step.before, step.request.id)?.deleted === true,
      ],
      [
        "a restore of a live Artículo",
        (step) => step.request.kind === "restore" && findPart(step.before, step.request.id)?.deleted === false,
      ],
      [
        "a request for an Artículo that is not there",
        (step) =>
          (step.request.kind === "update" || step.request.kind === "delete" || step.request.kind === "restore") &&
          findPart(step.before, step.request.id) === undefined,
      ],
    ],
    actions: [
      create(),
      remove(0),
      remove(0),
      update(0, { description: "b" }),
      restore(0),
      restore(0),
      update(1),
      remove(1),
      restore(1),
    ],
    judge: notThereRefused,
    wrong: {
      name: "a deletion of a deleted Artículo accepted",
      at: 2,
      change: (step) => {
        step.refusal = null;
      },
    },
  },
  {
    id: "part-refused-creation-leaves-nothing",
    statement: "For every creation that is refused, no Artículo, Referencia, Material link, price or folder is left.",
    authority: DECISION + "a refused creation leaves no Artículo, reference, material link, price or folder.",
    states: [
      ["a refused creation", (step) => step.request.kind === "create" && step.refusal !== null],
      [
        "a refused creation that names Materials and prices",
        (step) =>
          step.request.kind === "create" &&
          step.refusal !== null &&
          step.request.material !== null &&
          step.request.prices > 0,
      ],
      [
        "a refused creation that names a missing tratamiento",
        (step) =>
          step.request.kind === "create" &&
          step.refusal !== null &&
          step.request.fields.coatingId !== null &&
          coatingOf(step.before, step.request.fields.coatingId) === undefined,
      ],
    ],
    actions: [
      create({ description: "a", coatingId: 1 }, "R1", 1, 1),
      create({ description: "b" }, "R1", 1, 1),
      create({ description: "c", coatingId: 3 }, "R2", 2, 1),
      setDeleted("rawMaterial", 2, true),
      create({ description: "d" }, "R3", 2, 1),
    ],
    judge: refusedCreationLeft,
    wrong: {
      name: "a refused creation that wrote an Artículo",
      at: 1,
      change: (step) => {
        step.changed.push("part");
      },
    },
  },
  {
    id: "part-unusable-material-creation-refused",
    statement: "For every creation that names a deleted Material or a deleted Materia prima, it is refused.",
    authority: DECISION + "a deleted Material or Materia prima cannot be used when creating.",
    states: [
      [
        "a creation naming a deleted Material",
        (step) =>
          step.request.kind === "create" &&
          step.request.material !== null &&
          materialOf(step.before, step.request.material)?.deleted === true,
      ],
      [
        "a creation naming a deleted Materia prima",
        (step) => {
          if (step.request.kind !== "create" || step.request.material === null) return false;
          const material = materialOf(step.before, step.request.material);
          return material !== undefined && rawOf(step.before, material.rawMaterialId)?.deleted === true;
        },
      ],
    ],
    actions: [
      setDeleted("material", 1, true),
      create({ description: "a" }, "R1", 1),
      setDeleted("material", 1, false),
      setDeleted("rawMaterial", 1, true),
      create({ description: "b" }, "R2", 1),
      create({ description: "c" }, "R3", 2),
    ],
    judge: unusableCreationRefused,
    wrong: {
      name: "a creation naming a deleted Material accepted",
      at: 1,
      change: (step) => {
        step.refusal = null;
      },
    },
  },
  {
    id: "part-writes-declared",
    statement:
      "For every request, the tables it changes are among those its procedure declares in `meta.writes`, and a request " +
      "outside the schema is refused as a bad request and changes nothing.",
    authority:
      DECISION +
      'each request writes only the tables it declares, and one outside the schema is a bad request. README, "Audit checks".',
    states: [
      ["a request outside the schema", (step) => isOutsideSchema(step)],
      [
        "a request writing the Orden table",
        (step) => step.request.kind === "update" && step.changed.includes(getTableName(schema.dbTableProductionOrder)),
      ],
      [
        "a request writing the Artículo table",
        (step) => step.request.kind !== "setDeleted" && step.changed.includes(getTableName(schema.dbTablePart)),
      ],
      [
        "a request writing the Referencia table",
        (step) =>
          step.request.kind !== "setDeleted" && step.changed.includes(getTableName(schema.dbTablePartReference)),
      ],
    ],
    actions: [
      create({ description: "a" }, "R1", 1, 1),
      order(0),
      update(0, { description: " A ", coatingId: 2 }),
      update(-1, { description: "c" }),
      create({ description: "  " }),
      create({ description: "d" }, "  "),
      remove(-1),
      remove(0),
      restore(0),
      setDeleted("coating", 2, true),
    ],
    judge: writesDeclared,
    wrong: {
      name: "a request outside the schema accepted",
      at: 3,
      change: (step) => {
        step.refusal = null;
      },
    },
  },
  {
    id: "part-missing-tratamiento-named",
    statement:
      "For every creation or edit inside the schema that names a tratamiento id that does not exist, it is refused as " +
      "NOT_FOUND naming that id.",
    authority:
      DECISION + "an edit or creation naming a tratamiento id that does not exist is refused NOT_FOUND naming it.",
    states: [
      [
        "a creation naming a missing tratamiento",
        (step) =>
          step.request.kind === "create" &&
          step.request.fields.coatingId !== null &&
          coatingOf(step.before, step.request.fields.coatingId) === undefined,
      ],
      [
        "an edit naming a missing tratamiento",
        (step) =>
          step.request.kind === "update" &&
          step.request.fields.coatingId !== null &&
          coatingOf(step.before, step.request.fields.coatingId) === undefined,
      ],
      [
        "an edit of a deleted Artículo naming a missing tratamiento",
        (step) =>
          step.request.kind === "update" &&
          findPart(step.before, step.request.id)?.deleted === true &&
          step.request.fields.coatingId !== null &&
          coatingOf(step.before, step.request.fields.coatingId) === undefined,
      ],
    ],
    actions: [
      create({ description: "a", coatingId: 3 }),
      create({ description: "a", coatingId: 1 }, "R1"),
      update(0, { description: "b", coatingId: 3 }),
      remove(0),
      update(0, { description: "b", coatingId: 3 }),
      update(0, { description: "b", coatingId: 2 }),
    ],
    judge: missingTratamientoNamed,
    wrong: {
      name: "a creation naming a missing tratamiento accepted",
      at: 0,
      change: (step) => {
        step.refusal = null;
      },
    },
  },
];

const getSteps = (observations: ReadonlyArray<Observation>): Array<TJudged> =>
  observations.map(({ checkpoint, value }) => ({ ...(value as TStep), checkpoint }));

for (const property of PROPERTIES) {
  oracleProperty({
    id: property.id,
    owns: [
      "src/trpc/part.ts",
      "src/db/functions/coating.ts#lockCoating",
      "src/db/functions/coating.ts#assertCoatingIsNotDeleted",
      "src/schemas/part.ts#createPartFormDataSchema",
      "src/schemas/part.ts#updatePartSchema",
    ],
    law: {
      statement: property.statement,
      authority: property.authority,
      limits:
        "Requests one after another, over a few Artículos, one client, two Tratamientos, two shapes, two Materiales " +
        "with their Materias primas, and three Referencias. The procedures printTag and copy are not judged.",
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
