/*
This oracle owns the Artículo's promises of src/trpc/part.ts for a creation with its Referencia, an edit, a deletion, a
restore and the copy: what is saved, how a request is refused, what happens to the Plano files and what the copy returns.
It is checked on the rows, the files and the answer after every request to the real router over a real Postgres.

```ts
part.createWithPartReference(form) // → one new Artículo with the Referencia, Materiales, prices and folder sent
part.update({ id: 1, description: " B ", coatingId: 1, ... }) // → Artículo 1 saves "B" on tratamiento 1, no other Artículo changes
part.update({ id: 1, ... }) // → NOT_FOUND when Artículo 1 is deleted
part.delete({ id: 1 }) // → NOT_FOUND when Artículo 1 is deleted
part.restore({ id: 1 }) // → NOT_FOUND when Artículo 1 is live
part.createWithPartReference(form) // → refused, it leaves no Artículo, Referencia, Material, price or folder
part.update({ id: 1, coatingId: 99, ... }) // → NOT_FOUND "Tratamiento con ID 99 no encontrado"
part.delete({ id: 2 }) // → BAD_REQUEST naming the Conjuntos, when a live one holds Artículo 2
part.createWithPartReference(formWithPlano) // → the Plano in the folder "1 - <name>"
part.copy({ filters: [] }) // → the live Artículos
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
as NOT_FOUND. For every deleted Artículo whose components are all live, its restore is accepted and it is no longer
deleted. For every accepted creation, the request returns the Artículo it saved. For every creation that is refused, no Artículo, Referencia, Material link, price or folder is left. For
every creation that names a deleted Material or a deleted Materia prima, it is refused. For every request, the tables it
changes are among those its procedure declares in `meta.writes`, and a request outside the schema is refused as a bad
request and changes nothing. For every creation or edit inside the schema that names a Tratamiento id that does not
exist, it is refused as NOT_FOUND naming that id.

For every refused request inside the schema, the code is NOT_FOUND when what it names is not there and BAD_REQUEST when
it breaks a rule, and the message is that rule's, naming the Artículos or the Tratamiento involved. For every accepted
creation, its folder is its id, followed when its description allows a folder name by " - " and that name without the
characters a file name cannot have and without trailing dots and spaces, and a Plano sent with it is in that folder with
the bytes sent. For every accepted deletion, its Plano files are kept renamed DELETED_<date>_<name> and no Plano row
stays, and a deletion whose Plano file is missing is refused and changes nothing. For every copy with no filter, it
returns the live Artículos by id, and with "show deleted" all of them, each with its description, Tratamiento,
Referencias with their Cliente and Materiales.

The histories send every request from a grammar over Artículos named by position, two Tratamientos, two shapes, two Materiales
with their Materias primas, and Referencias that repeat, put Órdenes on Artículos straight in the database, and the constructed histories name each state of each law. The model
reads the rows before each request, and each law states what the request must leave.

Limits: the requests run one after another. A taken Referencia is refused by the database as a conflict, which the
refusal law leaves out. The copy is judged only without filters and with "show deleted", with no deleted Cliente and no
stock movements. printTag is judged by the print tag oracle.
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
const { COATING_NOT_FOUND_MESSAGE, DELETED_COATING_NOT_ASSIGNABLE_MESSAGE } = await import("@/messages/coating");
const { BLUEPRINT_FILE_MISSING_MESSAGE } = await import("@/messages/blueprint");
const {
  PART_IN_ACTIVE_SETS_ERROR_MESSAGE,
  PART_NOT_DELETED_MESSAGE,
  PART_NOT_FOUND_MESSAGE,
  PART_SET_HOLDS_DELETED_PARTS_ERROR_MESSAGE,
} = await import("@/messages/part");
const { formatInactiveMaterialMessage } = await import("@/lib/formatters");
const { appRouter } = await import("@/trpc/app-router");

const NO_SUCH_ID = 99;
const CLIENT_NAME = "n";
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
  schema.dbTablePartComponent,
];
const EDGES = "every edge of the law";
const DECISION = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-22: ";
const DECISION_23 = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-23: ";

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
type TPlano = "none" | "sent" | "unreadable" | "name";
type TAction =
  | {
      kind: "create";
      fields: TFields;
      reference: string;
      clientDescription: string;
      material: number | null;
      prices: number;
      // "unreadable" is a file that fails while it is being written, after the folder is made, and "name" a file name
      // sent with no file
      plano: TPlano;
      fileName: string;
    }
  | { kind: "component"; part: number; child: number }
  | { kind: "loseFile"; part: number }
  | { kind: "copy"; deleted: boolean | null }
  | { kind: "order"; part: number }
  | { kind: "update"; part: number; fields: TFields }
  | { kind: "delete" | "restore"; part: number }
  | { kind: "setDeleted"; table: TTable; id: number; deleted: boolean };

// The action with its position made into the id it names
type TRequest =
  | Extract<TAction, { kind: "create" | "setDeleted" | "copy" }>
  | { kind: "component"; id: number; childId: number }
  | { kind: "order" | "loseFile"; id: number }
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
  coatings: Array<{ id: number; name: string; deleted: boolean }>;
  materials: Array<{ id: number; rawMaterialId: number; width: string | null; deleted: boolean }>;
  raws: Array<{ id: number; name: string; deleted: boolean }>;
  folders: Array<string>;
  // The content of each file, by its path under the Plano root
  files: Record<string, string>;
  planos: Array<{ id: number; partId: number; fileName: string }>;
  components: Array<{ parentId: number; childId: number }>;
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
  // null for a request with no procedure of its own, "missing" for one that declares nothing
  declared: Array<string> | "missing" | null;
  returned: unknown;
}
type TJudged = TStep & { checkpoint: string };

// ---- The driver ----

const rootPath = () => process.env.BLUEPRINT_ROOT_PATH!;

const pickId = (parts: Array<TPart>, position: number) => parts[position]?.id ?? NO_SUCH_ID;

function toRequest({ parts }: TState, action: TAction): TRequest {
  if (action.kind === "create" || action.kind === "setDeleted" || action.kind === "copy") return action;
  const id = action.part < 0 ? action.part + 1 : pickId(parts, action.part);
  switch (action.kind) {
    case "component":
      return { kind: action.kind, id, childId: pickId(parts, action.child) };
    case "update":
      return { kind: action.kind, id, fields: action.fields };
    default:
      return { kind: action.kind, id };
  }
}

const planoContent = ({ fileName, reference }: { fileName: string; reference: string }) =>
  `%PDF ${fileName} ${reference}`;

function planoOf(request: Extract<TRequest, { kind: "create" }>) {
  const file = new File([planoContent(request)], "plan.pdf", { type: "application/pdf" });
  if (request.plano === "unreadable") {
    file.arrayBuffer = async () => Promise.reject(new Error("the upload was cut"));
  }
  return file;
}

function formOf(request: Extract<TRequest, { kind: "create" }>) {
  const { fields, reference, clientDescription, material, prices } = request;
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
  if (request.plano !== "none") {
    form.append("fileName", request.fileName);
  }
  if (request.plano === "sent" || request.plano === "unreadable") {
    const file = planoOf(request);
    // FormData copies the file it is given, so the faulty one is handed over as it is
    const get = form.getAll.bind(form);
    form.append("blueprint", file);
    form.getAll = (key) => (key === "blueprint" ? [file] : get(key));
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
    case "component":
      return getCaller(true).partComponent.create({
        parentPartId: request.id,
        componentPartId: request.childId,
        quantity: 1,
      });
    case "copy":
      return part.copy({
        filters: request.deleted === null ? [] : [{ id: "deletedAt", value: request.deleted }],
      });
    case "loseFile":
      for (const { partId, fileName } of await db.select().from(schema.dbTableBlueprint)) {
        if (partId !== request.id) continue;
        for (const file of Object.keys(readFiles()).filter((path) => path.endsWith(`/${fileName}.pdf`))) {
          if (Number.parseInt(file, 10) === partId) fs.rmSync(`${rootPath()}/${file}`);
        }
      }
      return undefined;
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

function readFiles() {
  return Object.fromEntries(
    fs
      .readdirSync(rootPath(), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = `${entry.parentPath}/${entry.name}`;
        const name = file.slice(rootPath().length + 1).replaceAll("\\", "/");
        // The date of a deletion differs between two runs of a history
        return [
          name.replace(/DELETED_\d{2}_\d{2}_\d{4}__\d{2}_\d{2}_\d{2}_/, "DELETED_date_"),
          fs.readFileSync(file, "utf8"),
        ];
      })
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

async function readState(): Promise<TState> {
  // All at once, as a mutant has little time to be caught
  const [parts, coatings, materials, raws, references, links, prices, planos, components] = await Promise.all([
    db.query.dbTablePart.findMany({ orderBy: { id: "asc" } }),
    db.query.dbTableCoating.findMany({ orderBy: { id: "asc" } }),
    db.query.dbTableMaterial.findMany({ orderBy: { id: "asc" } }),
    db.query.dbTableRawMaterial.findMany({ orderBy: { id: "asc" } }),
    db.query.dbTablePartReference.findMany({ orderBy: { id: "asc" } }),
    db.query.dbTablePartMaterial.findMany({ orderBy: { partId: "asc", materialId: "asc" } }),
    db.query.dbTablePartPrice.findMany({ orderBy: { id: "asc" } }),
    db.query.dbTableBlueprint.findMany({ orderBy: { id: "asc" } }),
    db
      .select()
      .from(schema.dbTablePartComponent)
      .orderBy(schema.dbTablePartComponent.parentPartId, schema.dbTablePartComponent.componentPartId),
  ]);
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
    coatings: coatings.map(({ id, name, deletedAt }) => ({ id, name, deleted: deletedAt !== null })),
    materials: materials.map(({ id, rawMaterialId, width, deletedAt }) => ({
      id,
      rawMaterialId,
      width,
      deleted: deletedAt !== null,
    })),
    raws: raws.map(({ id, name, deletedAt }) => ({ id, name, deleted: deletedAt !== null })),
    planos: planos.map(({ id, partId, fileName }) => ({ id, partId, fileName })),
    components: components.map(({ parentPartId, componentPartId }) => ({
      parentId: parentPartId,
      childId: componentPartId,
    })),
    folders: fs.readdirSync(rootPath()).sort(),
    files: readFiles(),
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
  component: null,
  loseFile: null,
  copy: "copy",
} satisfies Record<TRequest["kind"], string | null>;

function getDeclared({ kind }: TRequest) {
  const procedure = PROCEDURES[kind];
  if (procedure === null) return null;
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Partial<
    Record<string, { _def: { meta?: Partial<TProcedureMeta> } }>
  >;
  return procedures[`part.${procedure}`]?._def.meta?.writes?.map(getTableName) ?? "missing";
}

async function createWorld() {
  await resetDatabase();
  fs.rmSync(rootPath(), { force: true, recursive: true });
  fs.mkdirSync(rootPath(), { recursive: true });
  await db.insert(schema.dbTableClient).values({
    address: "a",
    city: "c",
    legalName: "l",
    name: CLIENT_NAME,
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
    let returned: unknown = null;
    try {
      const answer = await send(request);
      // As plain data, which leaves out the keys with no value
      if (request.kind === "copy" || request.kind === "create") {
        returned = JSON.parse(JSON.stringify(answer ?? null));
      }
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
      returned,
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
    case "component":
    case "loseFile":
    case "copy":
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
    request.plano !== "unreadable" &&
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
  const folderChanged =
    !isDeepStrictEqual(state.folders, before.folders) || !isDeepStrictEqual(state.files, before.files);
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
  if (declared === "missing") return `the procedure of the ${request.kind} declares no tables`;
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

interface TOwedRefusal {
  code: "NOT_FOUND" | "BAD_REQUEST";
  says: (message: string) => boolean;
}

const owed = (code: TOwedRefusal["code"], message: string): TOwedRefusal => ({
  code,
  says: (said) => said === message,
});

// The Artículos are named in no particular order
function owedNaming(prefix: string, parts: Array<TPart>): TOwedRefusal {
  const names = (list: Array<string>) => `${prefix} ${list.sort().join(", ")}`;
  const expected = names(parts.map((part) => `"${part.description}"`));
  return {
    code: "BAD_REQUEST",
    says: (said) => names(said.slice(prefix.length + 1).split(", ")) === expected,
  };
}

const isMissingFile = ({ files, folders }: TState, { partId, fileName }: TState["planos"][number]) =>
  !folders.some((folder) => Number.parseInt(folder, 10) === partId && `${folder}/${fileName}.pdf` in files);

// Every rule the request breaks, any of which may be the one that refuses it
function owedRefusals(step: TStep): Array<TOwedRefusal> {
  const { request, before } = step;
  if (isOutsideSchema(step)) return [];
  const refusals: Array<TOwedRefusal> = [];
  if (request.kind === "create" || request.kind === "update") {
    const { coatingId } = request.fields;
    const coating = coatingId === null ? undefined : coatingOf(before, coatingId);
    if (coatingId !== null && coating === undefined) {
      refusals.push(owed("NOT_FOUND", COATING_NOT_FOUND_MESSAGE(coatingId)));
    }
    if (coating?.deleted === true)
      refusals.push(owed("BAD_REQUEST", DELETED_COATING_NOT_ASSIGNABLE_MESSAGE(coating.name)));
  }
  if (request.kind === "create" && request.material !== null && !isUsable(before, request.material)) {
    const material = materialOf(before, request.material)!;
    const message = formatInactiveMaterialMessage({
      deletedAt: material.deleted ? DATE : null,
      rawMaterial: { deletedAt: rawOf(before, material.rawMaterialId)!.deleted ? DATE : null },
    });
    refusals.push(owed("BAD_REQUEST", message!));
  }
  if (request.kind === "update" || request.kind === "delete") {
    const part = findPart(before, request.id);
    if (part === undefined || part.deleted) refusals.push(owed("NOT_FOUND", PART_NOT_FOUND_MESSAGE(request.id)));
  }
  if (request.kind === "delete") {
    const sets = before.components
      .filter(({ childId }) => childId === request.id)
      .map(({ parentId }) => findPart(before, parentId)!)
      .filter((set) => !set.deleted);
    if (sets.length > 0) refusals.push(owedNaming(PART_IN_ACTIVE_SETS_ERROR_MESSAGE, sets));
    for (const plano of before.planos) {
      if (plano.partId === request.id && isMissingFile(before, plano)) {
        refusals.push(owed("NOT_FOUND", BLUEPRINT_FILE_MISSING_MESSAGE(plano.id)));
      }
    }
  }
  if (request.kind === "restore") {
    const components = before.components
      .filter(({ parentId }) => parentId === request.id)
      .map(({ childId }) => findPart(before, childId)!)
      .filter((component) => component.deleted);
    if (components.length > 0) {
      refusals.push(owedNaming(PART_SET_HOLDS_DELETED_PARTS_ERROR_MESSAGE, components));
    } else if (findPart(before, request.id)?.deleted !== true) {
      refusals.push(owed("NOT_FOUND", PART_NOT_DELETED_MESSAGE(request.id)));
    }
  }
  return refusals;
}

function refusalNamed(step: TJudged) {
  const { request, refusal } = step;
  const refusals = owedRefusals(step);
  // The database refuses a taken Referencia, which the law leaves out
  if (refusals.length === 0 || refusal?.code === "CONFLICT") return null;
  if (refusal === null) return `a ${request.kind} that breaks a rule was accepted`;
  return refusals.some(({ code, says }) => code === refusal.code && says(refusal.message))
    ? null
    : `the ${request.kind} was refused with ${refusal.code}: ${refusal.message}`;
}

// The folder of an Artículo: its id, and its name where the description can name one
function folderOf(id: number, description: string) {
  const name = description
    .trim()
    .replace(/[<>:"/\\|?*]/g, "")
    .replace(/[ .]+$/, "");
  return name.trim() === "" || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(name) ? String(id) : `${id} - ${name}`;
}

function planoKept(step: TJudged) {
  const { request, refusal, before, state, changed } = step;
  if (request.kind === "create") {
    if (refusal !== null) return isValidCreation(step) ? `the valid creation was refused: ${refusal.message}` : null;
    const part = state.parts.find(({ id }) => findPart(before, id) === undefined)!;
    const folder = folderOf(part.id, request.fields.description);
    const folders = state.folders.filter((each) => !before.folders.includes(each));
    if (!isDeepStrictEqual(folders, [folder])) return `the creation added the folders ${JSON.stringify(folders)}`;
    const sent = request.plano === "sent";
    const owedFiles = {
      ...before.files,
      ...(sent && { [`${folder}/${request.fileName}.pdf`]: planoContent(request) }),
    };
    if (!isDeepStrictEqual({ ...state.files }, owedFiles)) return `the creation left ${JSON.stringify(state.files)}`;
    const rows = state.planos.map(({ partId, fileName }) => ({ partId, fileName }));
    const owedRows = [
      ...before.planos.map(({ partId, fileName }) => ({ partId, fileName })),
      ...(sent ? [{ partId: part.id, fileName: request.fileName }] : []),
    ];
    return isDeepStrictEqual(rows, owedRows) ? null : `the creation left the Planos ${JSON.stringify(rows)}`;
  }
  if (request.kind !== "delete" || isOutsideSchema(step)) return null;
  const own = before.planos.filter(({ partId }) => partId === request.id);
  if (own.some((plano) => isMissingFile(before, plano))) {
    return refusal !== null && changed.length === 0 && isDeepStrictEqual(state.files, before.files)
      ? null
      : "a deletion with a missing Plano file went ahead";
  }
  if (owedRefusals(step).length > 0) return null;
  if (refusal !== null) return `the valid deletion was refused with ${refusal.code}: ${refusal.message}`;
  if (
    !isDeepStrictEqual(
      state.planos,
      before.planos.filter(({ partId }) => partId !== request.id),
    )
  ) {
    return `the deletion left the Planos ${JSON.stringify(state.planos)}`;
  }
  const left = { ...state.files };
  for (const { fileName } of own) {
    const path = Object.keys(before.files).find(
      (each) => Number.parseInt(each, 10) === request.id && each.endsWith(`/${fileName}.pdf`),
    )!;
    const folder = path.slice(0, path.indexOf("/"));
    const kept = Object.keys(left).find(
      (each) => each.startsWith(`${folder}/DELETED_`) && each.endsWith(`_${fileName}.pdf`),
    );
    if (kept === undefined || left[kept] !== before.files[path]) return `the Plano ${path} was not kept`;
    delete left[kept];
  }
  const untouched = Object.fromEntries(
    Object.entries(before.files).filter(
      ([path]) =>
        !own.some(({ fileName }) => Number.parseInt(path, 10) === request.id && path.endsWith(`/${fileName}.pdf`)),
    ),
  );
  return isDeepStrictEqual(left, untouched) ? null : `the deletion left ${JSON.stringify(state.files)}`;
}

const byWidth = <T extends { width: string | null }>(materials: Array<T>) =>
  [...materials].sort((a, b) => String(a.width).localeCompare(String(b.width)));

function creationReturned({ request, refusal, before, state, returned }: TJudged) {
  if (request.kind !== "create" || refusal !== null) return null;
  const [saved] = state.parts.filter(({ id }) => findPart(before, id) === undefined);
  const { item } = (returned ?? {}) as { item?: Record<string, unknown> };
  const seen = item && {
    id: item.id,
    description: item.description,
    length: item.length,
    width: item.width,
    notes: item.notes,
    coating: item.coatingId,
    shape: item.shapeId,
    deleted: item.deletedAt !== null,
  };
  return isDeepStrictEqual(seen, saved)
    ? null
    : `the creation returned ${JSON.stringify(seen)}, not ${JSON.stringify(saved)}`;
}

function copyReturned(step: TJudged) {
  const { request, refusal, before, returned } = step;
  if (request.kind !== "copy") return null;
  if (refusal !== null) return `the copy was refused with ${refusal.code}: ${refusal.message}`;
  const expected = before.parts
    .filter((part) => request.deleted === true || !part.deleted)
    .map((part) => ({
      id: part.id,
      description: part.description,
      ...(part.coating !== null && { coating: { name: coatingOf(before, part.coating)!.name } }),
      references: before.references
        .filter(({ partId }) => partId === part.id)
        .map(({ reference }) => ({ reference, client: { name: CLIENT_NAME } })),
      materials: byWidth(
        before.links
          .filter(({ partId }) => partId === part.id)
          .map(({ materialId }) => materialOf(before, materialId)!)
          .map(({ width, rawMaterialId }) => ({ width, rawMaterial: { name: rawOf(before, rawMaterialId)!.name } })),
      ),
    }));
  if (!Array.isArray(returned)) return `the copy returned ${JSON.stringify(returned)}, not a list`;
  const copied = (returned as typeof expected).map((part) => ({ ...part, materials: byWidth(part.materials) }));
  return isDeepStrictEqual(copied, expected)
    ? null
    : `the copy returned ${JSON.stringify(copied)}, not ${JSON.stringify(expected)}`;
}

// ---- The histories ----

const position = fc.integer({ min: -1, max: 4 });
const description = fc.constantFrom("a", " A ", "b", "c", " c ", "d", "  ", 'e<f>: "g". ', "CON", "<>");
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
    reference: fc.constantFrom("R1", " R1 ", "R2", "R3", "R4", "  "),
    clientDescription: fc.constantFrom("x", " y "),
    material: fc.constantFrom(null, 1, 2),
    prices: fc.constantFrom(0, 1, 2),
    plano: fc.constantFrom<TPlano>("none", "sent", "unreadable", "name"),
    fileName: fc.constantFrom("front", "side"),
  }),
  fc.record({ kind: fc.constant("component" as const), part: position, child: position }),
  fc.record({ kind: fc.constant("loseFile" as const), part: position }),
  fc.record({ kind: fc.constant("copy" as const), deleted: fc.constantFrom(null, true, false) }),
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
  plano: TPlano = "none",
): TAction => ({
  kind: "create",
  fields: fieldsOf(fieldOverrides),
  reference,
  clientDescription,
  material,
  prices,
  plano,
  fileName: "front",
});
const createWithPlano = (description: string, reference: string, plano: "sent" | "unreadable" = "sent"): TAction =>
  create({ description }, reference, null, 0, "x", plano);
const component = (part: number, child: number): TAction => ({ kind: "component", part, child });
const loseFile = (part: number): TAction => ({ kind: "loseFile", part });
const copy = (deleted: boolean | null): TAction => ({ kind: "copy", deleted });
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

const isRefusedAs = (step: TStep, kind: TRequest["kind"], code: TOwedRefusal["code"]) =>
  step.request.kind === kind && owedRefusals(step).some((each) => each.code === code);

const isValidDeletion = (step: TStep): step is TStep & { request: { kind: "delete"; id: number } } =>
  step.request.kind === "delete" &&
  findPart(step.before, step.request.id)?.deleted === false &&
  owedRefusals(step).length === 0;

const isValidRestore = (step: TStep): step is TStep & { request: { kind: "restore"; id: number } } =>
  step.request.kind === "restore" &&
  findPart(step.before, step.request.id)?.deleted === true &&
  owedRefusals(step).length === 0;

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
    id: "part-creation-returns",
    statement: "For every accepted creation of an Artículo, the request returns the Artículo it saved.",
    authority: DECISION_23 + "this law.",
    states: [["a valid creation", (step) => isValidCreation(step)]],
    actions: [create({ description: " A ", notes: " ", coatingId: 1, shapeId: 2 })],
    judge: creationReturned,
    wrong: {
      name: "a creation that returned nothing",
      at: 0,
      change: (step) => {
        step.returned = {};
      },
    },
  },
  {
    id: "part-restore-accepted",
    statement:
      "For every deleted Artículo whose components are all live, its restore is accepted and it is no longer deleted.",
    authority: DECISION_23 + "this law.",
    states: [
      ["a restore of a deleted Artículo", (step) => isValidRestore(step)],
      [
        "a restore of a deleted Conjunto with live components",
        (step) => isValidRestore(step) && step.before.components.some(({ parentId }) => parentId === step.request.id),
      ],
    ],
    actions: [create(), create({}, "R2"), component(0, 1), remove(0), restore(0)],
    judge: (step) => {
      if (!isValidRestore(step)) return null;
      if (step.refusal !== null) return `the restore was refused with ${step.refusal.code}: ${step.refusal.message}`;
      return findPart(step.state, step.request.id)?.deleted === false ? null : "the restore left the Artículo deleted";
    },
    wrong: {
      name: "a restore that leaves the Artículo deleted",
      at: 4,
      change: ({ state }) => (state.parts[0].deleted = true),
    },
  },
  {
    id: "part-creation-saves-sent",
    statement:
      "For every creation inside the schema that names a free Referencia, no missing or deleted tratamiento and no " +
      "deleted Material or Materia prima, it is accepted, it adds one Artículo with its text trimmed with blank " +
      "optional text as none, its tratamiento and shape, with the Referencia, Material links, prices and folder sent, " +
      "and nothing else changes but its Plano.",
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
      // A live Artículo to restore that no earlier restore has to bring back
      create({}, "R2"),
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
        "a creation whose upload fails",
        (step) => step.request.kind === "create" && step.request.plano === "unreadable",
      ],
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
      createWithPlano("d", "R3", "unreadable"),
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
      copy(null),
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
  {
    id: "part-refusal-named",
    statement:
      "For every refused request inside the schema, the code is NOT_FOUND when what it names is not there and " +
      "BAD_REQUEST when it breaks a rule, and the message is that rule's, naming the Artículos or the Tratamiento " +
      "involved.",
    authority: DECISION_23 + "this law. src/messages words each rule.",
    states: [
      ["a deletion of an Artículo a Conjunto holds", (step) => isRefusedAs(step, "delete", "BAD_REQUEST")],
      ["a restore of a Conjunto with a deleted component", (step) => isRefusedAs(step, "restore", "BAD_REQUEST")],
      ["an edit naming a deleted tratamiento", (step) => isRefusedAs(step, "update", "BAD_REQUEST")],
      ["a creation naming a deleted Material", (step) => isRefusedAs(step, "create", "BAD_REQUEST")],
      ["a restore of a live Artículo refused", (step) => isRefusedAs(step, "restore", "NOT_FOUND")],
      ["a deletion with a lost Plano file", (step) => isRefusedAs(step, "delete", "NOT_FOUND")],
    ],
    actions: [
      create({ description: "a" }, "R1"),
      create({ description: "b" }, "R2"),
      create({ description: "c" }, "R3"),
      component(1, 0),
      component(2, 0),
      remove(0),
      restore(1),
      update(4),
      remove(1),
      remove(2),
      remove(0),
      restore(1),
      restore(0),
      setDeleted("coating", 1, true),
      update(0, { coatingId: 1 }),
      setDeleted("material", 1, true),
      create({ description: "d" }, "R4", 1),
      createWithPlano("d", "R4"),
      loseFile(3),
      remove(3),
    ],
    judge: refusalNamed,
    wrong: {
      name: "a refusal that names no Conjunto",
      at: 5,
      change: (step) => {
        step.refusal = { code: "BAD_REQUEST", message: PART_IN_ACTIVE_SETS_ERROR_MESSAGE };
      },
    },
  },
  {
    id: "part-plano-kept",
    statement:
      "For every accepted creation, its folder is named after its id and description and holds the bytes of the Plano " +
      "sent; for every accepted deletion, its Plano files are kept renamed DELETED_<date>_<name> and no Plano row " +
      "stays; and a deletion whose Plano file is missing is refused and changes nothing.",
    authority: DECISION_23 + "this law.",
    states: [
      ["a creation with a Plano", (step) => isValidCreation(step) && step.request.plano === "sent"],
      ["a file name sent with no file", (step) => isValidCreation(step) && step.request.plano === "name"],
      [
        "a deletion of an Artículo with a Plano",
        (step) => isValidDeletion(step) && step.before.planos.some(({ partId }) => partId === step.request.id),
      ],
      [
        "a deletion beside another Artículo's Plano",
        (step) => isValidDeletion(step) && step.before.planos.some(({ partId }) => partId !== step.request.id),
      ],
      [
        "a deletion with a missing Plano file",
        (step) =>
          step.request.kind === "delete" &&
          step.before.planos.some(
            (plano) => "id" in step.request && plano.partId === step.request.id && isMissingFile(step.before, plano),
          ),
      ],
    ],
    actions: [
      createWithPlano('e<f>: "g". ', "R1"),
      createWithPlano("CON", "R2"),
      createWithPlano("<>", "R3"),
      create({ description: "b" }, "R4", null, 0, "x", "name"),
      remove(0),
      loseFile(1),
      remove(1),
      remove(3),
    ],
    judge: planoKept,
    wrong: {
      name: "a deletion that lost its Plano file",
      at: 4,
      change: ({ state }) => {
        state.files = {};
      },
    },
  },
  {
    id: "part-copy-returns",
    statement:
      'For every copy with no filter, it returns the live Artículos by id, and with "show deleted" all of them, each ' +
      "with its description, Tratamiento, Referencias with their Cliente and Materiales.",
    authority: DECISION_23 + "this law.",
    states: [
      [
        "a copy that leaves a deleted Artículo out",
        (step) =>
          step.request.kind === "copy" &&
          step.request.deleted !== true &&
          step.before.parts.some((part) => part.deleted),
      ],
      [
        "a copy with the deleted Artículos",
        (step) =>
          step.request.kind === "copy" &&
          step.request.deleted === true &&
          step.before.parts.some((part) => part.deleted),
      ],
      [
        "a copy of an Artículo with Materiales and a tratamiento",
        (step) =>
          step.request.kind === "copy" &&
          step.before.links.length > 0 &&
          step.before.parts.some((part) => part.coating !== null),
      ],
    ],
    actions: [
      create({ description: "a", coatingId: 1 }, "R1", 1),
      create({ description: "b" }, "R2", 2),
      create({ description: "c" }, "R3"),
      remove(2),
      copy(null),
      copy(false),
      copy(true),
    ],
    judge: copyReturned,
    wrong: {
      name: "a copy that holds nothing",
      at: 4,
      change: (step) => {
        step.returned = [];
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
        "with their Materias primas, and three Referencias. A taken Referencia's refusal is not judged, the copy is " +
        "judged only unfiltered and with deleted Artículos, and printTag is judged elsewhere.",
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
