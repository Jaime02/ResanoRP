/*
This oracle owns what each request on a Tratamiento, a Conjunto's components, an Artículo's Materiales and its price
estimate does: what it saves, what it returns and how it refuses. It is checked on the answer of the real router
(appRouter.createCaller) and on the rows of the real Postgres after every request.

```ts
coating.create({ name: " zinc " }) // → saves and returns "zinc"
coating.create({ name: "ZINC" }) // → CONFLICT when a live Tratamiento is named "zinc"
partMaterial.deleteMaterialFromPart({ partId: 1, materialId: 2 }) // → NOT_FOUND when 1 does not use 2
```

The easy mistake is to read the accepted request only. A refused one has to leave every row as it was, though the
server writes first and checks afterwards in some of them: removing a Material deletes the link before it reads the
Artículo that names the refusal.

Two parts move. A deletion is a date on the Tratamiento, which also takes it away from every Artículo. The estimator
row keeps the Material it was given, so an inactive one is refused only when it is newly picked.

Laws. For every accepted request, the database holds exactly what was sent (a name without its surrounding spaces),
nothing else changes beyond the Tratamiento a deletion clears, the request returns the row it wrote, and every table it
changes is among those its procedure declares in `meta.writes`. For every refused request, it answers with the code and
message of its reason and changes nothing.

The model is a step function over the catalogue's rows. The histories send every request over three Artículos, their
Tratamientos and two Materiales, and set Artículos, Materiales and Materias primas as deleted directly, which other
oracles own. The driver reads the rows and which tables changed.

Limits: one request at a time. Adding a Material or saving an estimate for an Artículo that does not exist is not sent.
A deleted Artículo takes no new Material, but its estimate is saved, as the price calculator does. The two requests that
restore or create a Material or a Materia prima are not sent.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import type { AnyRouter } from "@trpc/server";
import { eq, getTableName } from "drizzle-orm";
import fc from "fast-check";

import type { TProcedureMeta } from "@/trpc";

const { db, getCaller, readTables, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { appRouter } = await import("@/trpc/app-router");
const coatingMessages = await import("@/messages/coating");
const partMessages = await import("@/messages/part");
const materialMessages = await import("@/messages/material");

const PARTS = [1, 2, 3];
const MISSING = 9;
const NAMES = ["zinc", "ZINC", " chrome ", "chrome"];
const DESCRIPTION = (part: number) => `part ${part}`;
const DECISION = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-23: ";

// Two estimates that differ in every field but the ones that name the row, so a save overwrites all of them
const VALUES = [
  {
    coatingCost: "1.5",
    machinePricePerHour: 40,
    machineSetupTimeMinutes: 5,
    materialCost: "2.25",
    otherCost: "3",
    partLength: "10.00",
    partsPerHour: 3,
    secondOperationCost: "4",
    transportPercentage: "5.00",
    unexpectedPercentage: "6.00",
    wastePercentage: "7.00",
  },
  {
    coatingCost: null,
    machinePricePerHour: 50,
    machineSetupTimeMinutes: null,
    materialCost: null,
    otherCost: null,
    partLength: "20.50",
    partsPerHour: 9,
    secondOperationCost: null,
    transportPercentage: null,
    unexpectedPercentage: null,
    wastePercentage: "0.00",
  },
];

type TAction =
  | { kind: "createCoating"; name: string }
  | { kind: "updateCoating"; id: number; name: string }
  | { kind: "deleteCoating"; id: number }
  | { kind: "restoreCoating"; id: number }
  | { kind: "addComponent"; parent: number; component: number; quantity: number }
  | { kind: "updateComponent"; parent: number; component: number; quantity: number }
  | { kind: "deleteComponent"; parent: number; component: number }
  | { kind: "addMaterial"; part: number; material: number }
  | { kind: "deleteMaterial"; part: number; material: number }
  | { kind: "estimate"; part: number; material: number | null; values: number }
  | { kind: "retire"; table: "part" | "material" | "rawMaterial"; id: number }
  | { kind: "assign"; part: number; coating: number };

// ---- The model ----

interface TCoating {
  id: number;
  name: string;
  deleted: boolean;
}
interface TComponent {
  parentPartId: number;
  componentPartId: number;
  quantity: number;
}
interface TLink {
  partId: number;
  materialId: number;
}
type TEstimate = (typeof VALUES)[number] | Record<keyof (typeof VALUES)[number], string | number | null>;
interface TRows {
  coatings: Array<TCoating>;
  assigned: Array<number | null>;
  components: Array<TComponent>;
  links: Array<TLink>;
  estimators: Array<TEstimate & { partId: number; materialId: number | null }>;
}
interface TWorld extends TRows {
  nextCoating: number;
  retired: Array<string>;
}
interface TExpected {
  refusal: [string, string] | null;
  returned: unknown;
  rows: TRows;
}

const sortBy = <T>(rows: Array<T>, key: (row: T) => string) => [...rows].sort((a, b) => key(a).localeCompare(key(b)));
const rowsOf = ({ coatings, assigned, components, links, estimators }: TRows): TRows =>
  structuredClone({
    coatings: sortBy(coatings, ({ id }) => String(id)),
    assigned,
    components: sortBy(components, (row) => `${row.parentPartId} ${row.componentPartId}`),
    links: sortBy(links, (row) => `${row.partId} ${row.materialId}`),
    estimators: sortBy(estimators, ({ partId }) => String(partId)),
  });

const newWorld = (): TWorld => ({
  coatings: [],
  assigned: PARTS.map(() => null),
  components: [],
  links: [],
  estimators: [],
  nextCoating: 1,
  retired: [],
});

const taken = (world: TWorld, name: string, own?: number) =>
  world.coatings.some((c) => !c.deleted && c.id !== own && c.name.toLowerCase() === name.toLowerCase());

const exists = (part: number) => PARTS.includes(part);
const isRetired = (world: TWorld, table: string, id: number) => world.retired.includes(`${table} ${id}`);

// Why a Material can not be newly used, the Materia prima first
function inactive(world: TWorld, material: number): [string, string] | null {
  if (material === MISSING) return ["NOT_FOUND", materialMessages.MATERIAL_NOT_FOUND_MESSAGE(material)];
  if (isRetired(world, "rawMaterial", material))
    return ["BAD_REQUEST", materialMessages.INACTIVE_RAW_MATERIAL_DELETED_MESSAGE];
  if (isRetired(world, "material", material))
    return ["BAD_REQUEST", materialMessages.INACTIVE_MATERIAL_DELETED_MESSAGE];
  return null;
}

function leadsTo(components: Array<TComponent>, from: number, to: number): boolean {
  return components.some(
    (c) => c.parentPartId === from && (c.componentPartId === to || leadsTo(components, c.componentPartId, to)),
  );
}

// What one request owes, and the rows it leaves. A refused one returns before it changes the world
function step(world: TWorld, action: TAction): { refusal?: [string, string]; returned?: unknown } {
  const notFound = (message: string) => ({ refusal: ["NOT_FOUND", message] as [string, string] });
  const badRequest = (message: string) => ({ refusal: ["BAD_REQUEST", message] as [string, string] });
  const conflict = (message: string) => ({ refusal: ["CONFLICT", message] as [string, string] });
  const liveCoating = (id: number) => world.coatings.find((c) => c.id === id && !c.deleted);
  const componentAt = (parent: number, component: number) =>
    world.components.findIndex((c) => c.parentPartId === parent && c.componentPartId === component);
  switch (action.kind) {
    case "createCoating": {
      // Postgres spends the id of an insert that the unique name rejects
      const id = world.nextCoating++;
      const name = action.name.trim();
      if (taken(world, name)) return conflict(coatingMessages.COATING_NAME_TAKEN_MESSAGE);
      const coating = { id, name, deleted: false };
      world.coatings.push(coating);
      return { returned: { ...coating } };
    }
    case "updateCoating": {
      const coating = liveCoating(action.id);
      if (coating === undefined) return notFound(coatingMessages.COATING_NOT_FOUND_MESSAGE(action.id));
      const name = action.name.trim();
      if (taken(world, name, action.id)) return conflict(coatingMessages.COATING_NAME_TAKEN_MESSAGE);
      coating.name = name;
      return { returned: { ...coating } };
    }
    case "deleteCoating": {
      const coating = liveCoating(action.id);
      if (coating === undefined) return notFound(coatingMessages.COATING_NOT_FOUND_MESSAGE(action.id));
      coating.deleted = true;
      world.assigned = world.assigned.map((each) => (each === action.id ? null : each));
      return { returned: { ...coating } };
    }
    case "restoreCoating": {
      const coating = world.coatings.find((c) => c.id === action.id && c.deleted);
      if (coating === undefined) return notFound(coatingMessages.COATING_NOT_DELETED_MESSAGE(action.id));
      if (taken(world, coating.name, action.id)) return conflict(coatingMessages.COATING_NAME_TAKEN_MESSAGE);
      coating.deleted = false;
      return { returned: { ...coating } };
    }
    case "addComponent": {
      const { parent, component, quantity } = action;
      const live = (part: number) => exists(part) && !isRetired(world, "part", part);
      if (!live(parent)) return badRequest(partMessages.PART_SET_DELETED_ERROR_MESSAGE);
      if (!live(component)) return badRequest(partMessages.PART_COMPONENT_DELETED_ERROR_MESSAGE);
      if (parent === component) return badRequest(partMessages.PART_COMPONENT_SELF_ERROR_MESSAGE);
      if (leadsTo(world.components, component, parent))
        return badRequest(partMessages.PART_COMPONENT_CYCLE_ERROR_MESSAGE);
      if (componentAt(parent, component) >= 0) return conflict(partMessages.PART_COMPONENT_DUPLICATED_ERROR_MESSAGE);
      const row = { parentPartId: parent, componentPartId: component, quantity };
      world.components.push(row);
      return { returned: { ...row } };
    }
    case "updateComponent": {
      const row = world.components.find(
        (c) => c.parentPartId === action.parent && c.componentPartId === action.component,
      );
      if (row === undefined) return notFound(partMessages.PART_COMPONENT_NOT_FOUND_ERROR_MESSAGE);
      row.quantity = action.quantity;
      return { returned: { ...row } };
    }
    case "deleteComponent": {
      const index = componentAt(action.parent, action.component);
      if (index < 0) return notFound(partMessages.PART_COMPONENT_NOT_FOUND_ERROR_MESSAGE);
      return { returned: world.components.splice(index, 1)[0] };
    }
    case "addMaterial": {
      if (isRetired(world, "part", action.part)) return badRequest(partMessages.PART_DELETED_TOOLTIP_MESSAGE);
      const reason = inactive(world, action.material);
      if (reason !== null) return { refusal: reason };
      const row = { partId: action.part, materialId: action.material };
      if (world.links.some((l) => l.partId === row.partId && l.materialId === row.materialId))
        return conflict(partMessages.PART_MATERIAL_DUPLICATED_ERROR_MESSAGE);
      world.links.push(row);
      return { returned: { ...row } };
    }
    case "deleteMaterial": {
      const index = world.links.findIndex((l) => l.partId === action.part && l.materialId === action.material);
      if (index >= 0) return { returned: world.links.splice(index, 1)[0] };
      if (!exists(action.part)) return notFound(partMessages.PART_MISSING_MESSAGE(action.part));
      return notFound(partMessages.PART_MATERIAL_NOT_USED_MESSAGE(DESCRIPTION(action.part), action.material));
    }
    case "estimate": {
      const saved = world.estimators.find((e) => e.partId === action.part);
      if (action.material !== null && action.material !== saved?.materialId) {
        const reason = inactive(world, action.material);
        if (reason !== null) return { refusal: reason };
      }
      const row = { partId: action.part, materialId: action.material, ...VALUES[action.values] };
      world.estimators = [...world.estimators.filter((e) => e.partId !== action.part), row];
      return { returned: { ...row } };
    }
    case "retire":
      world.retired.push(`${action.table} ${action.id}`);
      return {};
    case "assign": {
      if (liveCoating(action.coating) !== undefined) world.assigned[action.part - 1] = action.coating;
      return {};
    }
  }
}

function run(actions: Array<TAction>): Array<TExpected> {
  const world = newWorld();
  return actions.map((action) => {
    const { refusal = null, returned = null } = step(world, action);
    return { refusal, returned, rows: rowsOf(world) };
  });
}

// ---- The driver ----

async function readRows(): Promise<TRows> {
  const [coatings, parts, components, links, estimators] = await Promise.all([
    db.select().from(schema.dbTableCoating),
    db.query.dbTablePart.findMany({ orderBy: { id: "asc" } }),
    db.select().from(schema.dbTablePartComponent),
    db.select().from(schema.dbTablePartMaterial),
    db.select().from(schema.dbTablePartPriceEstimator),
  ]);
  return rowsOf({
    coatings: coatings.map(({ id, name, deletedAt }) => ({ id, name, deleted: deletedAt !== null })),
    assigned: parts.map(({ coatingId }) => coatingId),
    components,
    links,
    estimators,
  });
}

async function createWorld() {
  await resetDatabase();
  await db.insert(schema.dbTableRawMaterial).values([{ name: "a" }, { name: "b" }]);
  await db.insert(schema.dbTableMaterial).values([
    { rawMaterialId: 1, width: "1" },
    { rawMaterialId: 2, width: "2" },
  ]);
  await db.insert(schema.dbTablePart).values(PARTS.map((id) => ({ description: DESCRIPTION(id) })));
  // An Orden de producción each, so a deleted Tratamiento reaches the table its trigger writes
  await db.insert(schema.dbTableProductionOrder).values(PARTS.map((partId) => ({ createdAt: new Date(), partId })));
}

const TABLES = {
  part: schema.dbTablePart,
  material: schema.dbTableMaterial,
  rawMaterial: schema.dbTableRawMaterial,
};

const PROCEDURES = {
  createCoating: "coating.create",
  updateCoating: "coating.update",
  deleteCoating: "coating.delete",
  restoreCoating: "coating.restore",
  addComponent: "partComponent.create",
  updateComponent: "partComponent.update",
  deleteComponent: "partComponent.delete",
  addMaterial: "partMaterial.addMaterialToPart",
  deleteMaterial: "partMaterial.deleteMaterialFromPart",
  estimate: "partPriceEstimator.update",
} as const;

function declaredBy(kind: keyof typeof PROCEDURES) {
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Partial<
    Record<string, { _def: { meta?: Partial<TProcedureMeta> } }>
  >;
  return procedures[PROCEDURES[kind]]?._def.meta?.writes?.map(getTableName) ?? [];
}

// The item of an answer, with a deletion date as a flag
function itemOf(answer: { item: unknown } | undefined) {
  const item = answer?.item;
  if (typeof item !== "object" || item === null) return null;
  if (!("deletedAt" in item)) return { ...item };
  const { deletedAt, ...rest } = item;
  return { ...rest, deleted: deletedAt !== null };
}

async function send(action: Exclude<TAction, { kind: "retire" | "assign" }>) {
  const caller = getCaller(true);
  switch (action.kind) {
    case "createCoating":
      return caller.coating.create({ name: action.name });
    case "updateCoating":
      return caller.coating.update({ id: action.id, name: action.name });
    case "deleteCoating":
      return caller.coating.delete({ id: action.id });
    case "restoreCoating":
      return caller.coating.restore({ id: action.id });
    case "addComponent":
    case "updateComponent": {
      const input = { parentPartId: action.parent, componentPartId: action.component, quantity: action.quantity };
      return action.kind === "addComponent" ? caller.partComponent.create(input) : caller.partComponent.update(input);
    }
    case "deleteComponent":
      return caller.partComponent.delete({ parentPartId: action.parent, componentPartId: action.component });
    case "addMaterial":
      return caller.partMaterial.addMaterialToPart({ partId: action.part, materialId: action.material });
    case "deleteMaterial":
      return caller.partMaterial.deleteMaterialFromPart({ partId: action.part, materialId: action.material });
    case "estimate":
      return caller.partPriceEstimator.update({
        partId: action.part,
        materialId: action.material,
        ...VALUES[action.values],
      });
  }
}

interface TStep {
  refusal: [string, string] | null;
  returned: unknown;
  rows: TRows;
  undeclared: Array<string>;
}

async function perform(action: TAction) {
  if (action.kind === "retire") {
    const table = TABLES[action.table];
    await db.update(table).set({ deletedAt: new Date() }).where(eq(table.id, action.id));
    return { refusal: null, returned: null };
  }
  if (action.kind === "assign") {
    const coating = await db.query.dbTableCoating.findFirst({ where: { id: action.coating } });
    if (coating?.deletedAt === null) {
      await db.update(schema.dbTablePart).set({ coatingId: coating.id }).where(eq(schema.dbTablePart.id, action.part));
    }
    return { refusal: null, returned: null };
  }
  try {
    return { refusal: null, returned: itemOf(await send(action)) };
  } catch (error) {
    if (!(error instanceof TRPCError)) throw error;
    return { refusal: [error.code, error.message] as [string, string], returned: null };
  }
}

async function driver(actions: Array<TAction>, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld();
  let before = await readTables();
  for (const [index, action] of actions.entries()) {
    const { refusal, returned } = await perform(action);
    const after = await readTables();
    const declared = action.kind === "retire" || action.kind === "assign" ? null : declaredBy(action.kind);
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

const part = fc.constantFrom(...PARTS);
const anyPart = fc.constantFrom(...PARTS, MISSING);
const material = fc.constantFrom(1, 2, MISSING);
const coatingId = fc.constantFrom(1, 2, 3, MISSING);
const name = fc.constantFrom(...NAMES);
const quantity = fc.constantFrom(1, 2);
const componentOf = <TKind extends "addComponent" | "updateComponent">(kind: TKind) =>
  fc.record({ kind: fc.constant(kind), parent: anyPart, component: anyPart, quantity });

const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  fc.record({ kind: fc.constant("createCoating" as const), name }),
  fc.record({ kind: fc.constant("updateCoating" as const), id: coatingId, name }),
  fc.record({ kind: fc.constant("deleteCoating" as const), id: coatingId }),
  fc.record({ kind: fc.constant("restoreCoating" as const), id: coatingId }),
  componentOf("addComponent"),
  componentOf("updateComponent"),
  fc.record({ kind: fc.constant("deleteComponent" as const), parent: anyPart, component: anyPart }),
  fc.record({ kind: fc.constant("addMaterial" as const), part, material }),
  fc.record({ kind: fc.constant("deleteMaterial" as const), part: anyPart, material }),
  fc.record({
    kind: fc.constant("estimate" as const),
    part,
    material: fc.option(material, { nil: null }),
    values: fc.constantFrom(0, 1),
  }),
  fc.record({
    kind: fc.constant("retire" as const),
    table: fc.constantFrom("part" as const, "material" as const, "rawMaterial" as const),
    id: fc.constantFrom(1, 2, 3),
  }),
  fc.record({ kind: fc.constant("assign" as const), part, coating: fc.constantFrom(1, 2) }),
);

const createCoating = (name: string): TAction => ({ kind: "createCoating", name });
const updateCoating = (id: number, name: string): TAction => ({ kind: "updateCoating", id, name });
const deleteCoating = (id: number): TAction => ({ kind: "deleteCoating", id });
const restoreCoating = (id: number): TAction => ({ kind: "restoreCoating", id });
const addComponent = (parent: number, component: number): TAction => ({
  kind: "addComponent",
  parent,
  component,
  quantity: 1,
});
const updateComponent = (parent: number, component: number): TAction => ({
  kind: "updateComponent",
  parent,
  component,
  quantity: 2,
});
const deleteComponent = (parent: number, component: number): TAction => ({
  kind: "deleteComponent",
  parent,
  component,
});
const addMaterial = (part: number, material: number): TAction => ({ kind: "addMaterial", part, material });
const deleteMaterial = (part: number, material: number): TAction => ({ kind: "deleteMaterial", part, material });
const estimate = (part: number, material: number | null, values = 0): TAction => ({
  kind: "estimate",
  part,
  material,
  values,
});
const retire = (table: "part" | "material" | "rawMaterial", id: number): TAction => ({ kind: "retire", table, id });
const assign = (part: number, coating: number): TAction => ({ kind: "assign", part, coating });

const ACCEPTED: Array<TAction> = [
  createCoating(" chrome "),
  createCoating("zinc"),
  updateCoating(1, " chrome "),
  updateCoating(2, "ZINC"),
  assign(1, 1),
  assign(2, 2),
  deleteCoating(1),
  deleteCoating(2),
  restoreCoating(1),
  addComponent(1, 2),
  addComponent(1, 3),
  addComponent(3, 2),
  updateComponent(1, 2),
  deleteComponent(1, 2),
  addMaterial(1, 1),
  addMaterial(1, 2),
  addMaterial(2, 1),
  deleteMaterial(1, 1),
  estimate(1, 1),
  estimate(1, 1, 1),
  retire("material", 1),
  estimate(1, 1),
  estimate(1, null, 1),
  estimate(1, 2),
  estimate(2, null),
];

const REFUSED: Array<TAction> = [
  createCoating("zinc"),
  createCoating("ZINC"),
  createCoating("chrome"),
  updateCoating(3, "ZINC"),
  updateCoating(MISSING, "chrome"),
  deleteCoating(MISSING),
  restoreCoating(1),
  restoreCoating(MISSING),
  deleteCoating(1),
  updateCoating(1, "chrome"),
  deleteCoating(1),
  createCoating("zinc"),
  restoreCoating(1),
  addComponent(1, 2),
  addComponent(2, 3),
  addComponent(1, 2),
  addComponent(3, 1),
  addComponent(1, 1),
  addComponent(MISSING, 1),
  addComponent(1, MISSING),
  updateComponent(3, 1),
  deleteComponent(3, 1),
  addMaterial(1, 1),
  addMaterial(1, 1),
  addMaterial(1, MISSING),
  deleteMaterial(2, 1),
  deleteMaterial(MISSING, 1),
  estimate(2, MISSING),
  estimate(1, 1),
  retire("part", 3),
  addMaterial(3, 1),
  retire("material", 1),
  addMaterial(2, 1),
  estimate(2, 1),
  retire("rawMaterial", 2),
  addMaterial(2, 2),
  addComponent(3, 1),
  addComponent(1, 3),
  addComponent(3, 2),
];

// ---- The properties ----

const KINDS = Object.keys(PROCEDURES);
const acceptedKinds = KINDS.map((kind) => `${kind} accepted`);
// Creating or saving has no other reason to be refused than the ones below
const refusedKinds = KINDS.map((kind) => `${kind} refused`);

function reachedStates(actions: Array<TAction>) {
  const expected = run(actions);
  return actions.flatMap(({ kind }, index) =>
    kind === "retire" || kind === "assign" ? [] : [`${kind} ${expected[index].refusal ? "refused" : "accepted"}`],
  );
}

const getOptions = (id: string, states: Array<string>, history: Array<TAction>, refused: boolean) => ({
  histories: {
    arbitrary: fc.array(actionArbitrary, { maxLength: 40, size: "max" }),
    states,
    runs: 4,
    bases: 1,
    fixedSeeds: [20261223],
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

oracleProperty({
  id: "catalogue-request-saves-sent",
  owns: [
    "src/trpc/coating.ts",
    "src/trpc/part-component.ts",
    "src/trpc/part-material.ts",
    "src/trpc/part-price-estimator.ts",
  ],
  law: {
    statement:
      "For every accepted request, the database holds exactly what was sent, nothing else changes, the request returns " +
      "the row it wrote, and every table it changes is among those its procedure declares.",
    authority:
      DECISION +
      "the law above, with a deleted Tratamiento also cleared from its Artículos (src/trpc/coating.ts). A name loses " +
      "its surrounding spaces, as src/schemas/index.ts trims it.",
    limits: "One request at a time. An estimate for a deleted Artículo is saved.",
  },
  ...getOptions("catalogue-request-saves-sent", acceptedKinds, ACCEPTED, false),
  calibrations: [
    {
      name: "a name saved untrimmed",
      law: "catalogue-request-saves-sent",
      history: { constructed: "every request" },
      corrupt: corrupted((seen) => (seen.rows.coatings[0].name = " chrome "), 0),
    },
  ],
});

oracleProperty({
  id: "catalogue-request-refusal-named",
  owns: [
    "src/trpc/coating.ts",
    "src/trpc/part-component.ts",
    "src/trpc/part-material.ts",
    "src/trpc/part-price-estimator.ts",
    "src/db/functions/material.ts#assertMaterialIsActive",
  ],
  law: {
    statement: "For every refused request, it answers with the code and message of its reason and changes nothing.",
    authority:
      DECISION +
      "every refused request answers with the code and message it has, and changes nothing. A deleted Artículo takes " +
      "no new Material (decided 2026-12-24).",
    limits:
      "One request at a time. Adding a Material or saving an estimate for an Artículo that does not exist is not sent.",
  },
  ...getOptions("catalogue-request-refusal-named", refusedKinds, REFUSED, true),
  calibrations: [
    {
      name: "another reason named",
      law: "catalogue-request-refusal-named",
      history: { constructed: "every request" },
      corrupt: corrupted((seen) => (seen.refusal = ["CONFLICT", "other"]), 1),
    },
  ],
});
