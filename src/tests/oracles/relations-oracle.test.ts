/*
This oracle owns five promises of the Artículo catalogue: the Conjunto tree, the deletion of an Artículo that a live
Conjunto uses, the restore of a Conjunto, the tratamiento an Artículo keeps, and the Materiales an Artículo or its price
estimate newly uses. It is checked on the rows after every request to the real router (appRouter.createCaller) over the
real Postgres.

```ts
partComponent.create({ parentPartId: 2, componentPartId: 1 }) // → refused when 1 leads down to 2 at any depth, or is deleted
partComponent.create({ parentPartId: 3, componentPartId: 3 }) // → refused: no Artículo contains itself
part.delete({ id: 2 }) // → refused while 2 is a component of a live Conjunto
coating.delete({ id: 1 }) // → no Artículo keeps tratamiento 1 afterwards
part.update({ id: 1, coatingId: 1 }) // → never leaves Artículo 1 on tratamiento 1 while it is deleted
partMaterial.addMaterialToPart({ partId: 1, materialId: 2 }) // → refused when Material 2 or its Materia prima is deleted
```

The easy mistake is to read deletion as the whole story. Deleting a tratamiento clears the Artículos that hold it, but
part.update takes any tratamiento id it is given, so an edit can put a deleted one back. A Conjunto restored after its
component was deleted would hold a deleted Artículo too, so the restore is refused. A live Conjunto that already holds
one is left as it is, so only the requests are checked, never that no such row exists.

Three parts move. The Conjunto edges form a graph that a recursive query walks. Each deleted flag is a timestamp that
the Artículo, the tratamiento, the Material and the Materia prima carry, and a deletion sets nothing else. The estimator
row keeps the Material it was given until it is changed.

Laws, each a relation between the rows before and after one request. For every sequence of component edits, no
Conjunto contains itself at any depth, and deleted Artículos cannot be added. For every Artículo used in a live
Conjunto, deletion is refused. For every Conjunto with a deleted component, its restore is refused. For every deleted
tratamiento, no Artículo keeps it. For every deleted Materia prima or Material, it cannot be newly used.

The histories send every request from a grammar over four Artículos, two tratamientos and two Materiales with their
Materias primas, and the constructed histories name the edges: diamonds, long chains, restore order, and deleting then
restoring a Conjunto parent. Each observation is read from the rows after the request, so a refusal that still changed
a row shows.

Limits: the histories run one request after another. Two requests at once are run, the first interrupted once before
each of its statements, only for two additions that would close a cycle, a deletion of an Artículo beside its addition
to a Conjunto or the restore of its Conjunto, and for an edit beside the deletion of one tratamiento. "Used in a live Conjunto" is read as a direct
component, as the message in src/messages/part.ts words it; a Conjunto under a deleted one is not counted. Lote receipts
are checked by the material-lot oracle. createWithPartReference, copy, the other fields of an edit and how a request is
refused are judged by the part oracle, and printTag by the print tag oracle.
*/
import { oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import fc from "fast-check";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { interleave } = await import("./interleave");

const PARTS = [1, 2, 3, 4];
const COATINGS = [1, 2];
const MATERIALS = [1, 2];
const EDGES = "every edge of the law";
const PLAN = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T10): the law above. ";

type TTable = "part" | "coating" | "rawMaterial" | "material";
type TAction =
  | { kind: "addComponent"; parent: number; component: number }
  | { kind: "updateComponent"; parent: number; component: number }
  | { kind: "deleteComponent"; parent: number; component: number }
  | { kind: "setDeleted"; table: TTable; id: number; deleted: boolean }
  | { kind: "setCoating"; part: number; coating: number | null }
  | { kind: "addMaterial"; part: number; material: number }
  | { kind: "setEstimator"; part: number; material: number | null };

interface TState {
  parts: Array<{ id: number; coating: number | null; deleted: boolean }>;
  coatings: Array<{ id: number; deleted: boolean }>;
  components: Array<{ parent: number; component: number }>;
  materials: Array<{ id: number; raw: number; deleted: boolean }>;
  raws: Array<{ id: number; deleted: boolean }>;
  links: Array<{ part: number; material: number }>;
  estimators: Array<{ part: number; material: number | null }>;
}
interface TReturnedPart {
  id: number;
  coating: number | null;
  deleted: boolean;
}
interface TStep {
  request: TAction | null;
  accepted: boolean;
  // The Artículo a write returned, or null when it returned none
  returned: TReturnedPart | null;
  state: TState;
}
interface TJudged extends TStep {
  checkpoint: string;
  before: TState;
}
type TStates = Array<[string, (step: TJudged) => boolean]>;

// ---- The driver ----

async function send(action: TAction) {
  const caller = getCaller(true);
  switch (action.kind) {
    case "addComponent":
      return caller.partComponent.create({
        parentPartId: action.parent,
        componentPartId: action.component,
        quantity: 1,
      });
    case "updateComponent":
      return caller.partComponent.update({
        parentPartId: action.parent,
        componentPartId: action.component,
        quantity: 2,
      });
    case "deleteComponent":
      return caller.partComponent.delete({ parentPartId: action.parent, componentPartId: action.component });
    case "setDeleted": {
      const endpoint = {
        part: caller.part,
        coating: caller.coating,
        rawMaterial: caller.rawMaterial,
        material: caller.material,
      }[action.table];
      return action.deleted ? endpoint.delete({ id: action.id }) : endpoint.restore({ id: action.id });
    }
    case "setCoating":
      return caller.part.update({
        id: action.part,
        description: "a",
        coatingId: action.coating,
        length: null,
        notes: null,
        shapeId: null,
        width: null,
      });
    case "addMaterial":
      return caller.partMaterial.addMaterialToPart({ partId: action.part, materialId: action.material });
    case "setEstimator":
      return caller.partPriceEstimator.update({
        partId: action.part,
        materialId: action.material,
        coatingCost: null,
        machinePricePerHour: 1,
        machineSetupTimeMinutes: 1,
        materialCost: null,
        otherCost: null,
        partLength: "1.00",
        partsPerHour: 1,
        secondOperationCost: null,
        transportPercentage: null,
        unexpectedPercentage: null,
        wastePercentage: "0.00",
      });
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

async function readState(): Promise<TState> {
  // All at once, as a mutant has little time to be caught
  const [parts, coatings, components, materials, rawMaterials, links, estimators] = await Promise.all([
    db.query.dbTablePart.findMany({ orderBy: { id: "asc" } }),
    db.query.dbTableCoating.findMany({ orderBy: { id: "asc" } }),
    db.select().from(schema.dbTablePartComponent),
    db.query.dbTableMaterial.findMany({ orderBy: { id: "asc" } }),
    db.query.dbTableRawMaterial.findMany({ orderBy: { id: "asc" } }),
    db.select().from(schema.dbTablePartMaterial),
    db.select().from(schema.dbTablePartPriceEstimator),
  ]);
  return {
    parts: parts.map(({ id, coatingId, deletedAt }) => ({ id, coating: coatingId, deleted: deletedAt !== null })),
    coatings: coatings.map(({ id, deletedAt }) => ({ id, deleted: deletedAt !== null })),
    components: components.map(({ parentPartId, componentPartId }) => ({
      parent: parentPartId,
      component: componentPartId,
    })),
    materials: materials.map(({ id, rawMaterialId, deletedAt }) => ({
      id,
      raw: rawMaterialId,
      deleted: deletedAt !== null,
    })),
    raws: rawMaterials.map(({ id, deletedAt }) => ({ id, deleted: deletedAt !== null })),
    links: links.map(({ partId, materialId }) => ({ part: partId, material: materialId })),
    estimators: estimators.map(({ partId, materialId }) => ({ part: partId, material: materialId })),
  };
}

async function createWorld() {
  await resetDatabase();
  await db.insert(schema.dbTableRawMaterial).values([{ name: "a" }, { name: "b" }]);
  await db.insert(schema.dbTableMaterial).values([
    { rawMaterialId: 1, width: "1" },
    { rawMaterialId: 2, width: "2" },
  ]);
  await db.insert(schema.dbTablePart).values(PARTS.map((id) => ({ description: `part ${id}` })));
  await db.insert(schema.dbTableCoating).values(COATINGS.map((id) => ({ name: `coating ${id}` })));
}

// The world before any request is the first observation, so the state of action n is observation n
const partWriteOf = (action: TAction | null): number | null =>
  action?.kind === "setCoating"
    ? action.part
    : action?.kind === "setDeleted" && action.table === "part"
      ? action.id
      : null;

function partReturnedBy(action: TAction, value: unknown): TReturnedPart | null {
  if (partWriteOf(action) === null || typeof value !== "object" || value === null || !("item" in value)) return null;
  const { id, coatingId, deletedAt } = value.item as { id: number; coatingId: number | null; deletedAt: Date | null };
  return { id, coating: coatingId, deleted: deletedAt !== null };
}

async function settle(action: TAction, request: Promise<unknown>) {
  try {
    return { accepted: true, returned: partReturnedBy(action, await request) };
  } catch (error) {
    if (!(error instanceof TRPCError)) throw error;
    return { accepted: false, returned: null };
  }
}

async function driver(actions: Array<TAction>, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld();
  observe("the world", { request: null, accepted: true, returned: null, state: await readState() } satisfies TStep);
  for (const [index, action] of actions.entries()) {
    const { accepted, returned } = await settle(action, send(action));
    const state = await readState();
    observe(`after action ${index + 1} (${action.kind})`, {
      request: action,
      accepted,
      returned,
      state,
    } satisfies TStep);
  }
}

// ---- The laws, each a relation between the rows before and after a request ----

const getSteps = (observations: ReadonlyArray<Observation>) =>
  observations.map(({ checkpoint, value }, index) => {
    const step = value as TStep;
    return {
      ...step,
      checkpoint,
      before: index === 0 ? step.state : (observations[index - 1].value as TStep).state,
    };
  });

const isLive = (state: TState, id: number) => state.parts.some((part) => part.id === id && !part.deleted);
const isDeletedCoating = (state: TState, id: number) =>
  state.coatings.some((coating) => coating.id === id && coating.deleted);
const isMaterialDeleted = (state: TState, id: number) => state.materials.some((m) => m.id === id && m.deleted);
const isActive = (state: TState, id: number) => {
  const material = state.materials.find((each) => each.id === id);
  return (
    material !== undefined && !material.deleted && state.raws.some((raw) => raw.id === material.raw && !raw.deleted)
  );
};
const savedMaterial = (state: TState, part: number) =>
  state.estimators.find((estimator) => estimator.part === part)?.material;
const childrenOf = (state: TState, id: number) =>
  state.components.filter(({ parent }) => parent === id).map(({ component }) => component);
const liveParents = (state: TState, id: number) =>
  state.components.filter(({ component, parent }) => component === id && isLive(state, parent)).length;
const deletedParents = (state: TState, id: number) =>
  state.components.filter(({ component, parent }) => component === id && !isLive(state, parent)).length;
const usersOf = (state: TState, coating: number) => state.parts.filter((part) => part.coating === coating).length;

// Whether a Conjunto leads to another Artículo through its components, at any depth
function leadsTo(state: TState, from: number, to: number) {
  const seen = new Set<number>();
  const stack = childrenOf(state, from);
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (id === to) return true;
    if (!seen.has(id)) {
      seen.add(id);
      stack.push(...childrenOf(state, id));
    }
  }
  return false;
}

function requestOf<TKind extends TAction["kind"]>(step: TJudged, kind: TKind) {
  return step.request?.kind === kind ? (step.request as Extract<TAction, { kind: TKind }>) : undefined;
}

function onRequest<TKind extends TAction["kind"]>(
  kind: TKind,
  test: (request: Extract<TAction, { kind: TKind }>, step: TJudged) => boolean,
) {
  return (step: TJudged) => {
    const request = requestOf(step, kind);
    return request !== undefined && test(request, step);
  };
}

const names = (states: TStates) => states.map(([name]) => name);

// ---- The histories ----

const position = fc.constantFrom(...PARTS);
const coating = fc.constantFrom(...COATINGS);
const material = fc.constantFrom(...MATERIALS);
const table = fc.constantFrom<TTable>("part", "coating", "rawMaterial", "material");
const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant("addComponent" as const), parent: position, component: position }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("updateComponent" as const), parent: position, component: position }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("deleteComponent" as const), parent: position, component: position }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("setDeleted" as const),
      table,
      id: position,
      deleted: fc.boolean(),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("setCoating" as const),
      part: position,
      coating: fc.option(coating, { nil: null }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("addMaterial" as const), part: position, material }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("setEstimator" as const),
      part: position,
      material: fc.option(material, { nil: null }),
    }),
  },
);

const addComponent = (parent: number, component: number): TAction => ({ kind: "addComponent", parent, component });
const setDeleted = (table: TTable, id: number, deleted: boolean): TAction => ({
  kind: "setDeleted",
  table,
  id,
  deleted,
});
const setCoating = (part: number, coating: number | null): TAction => ({ kind: "setCoating", part, coating });
const addMaterial = (part: number, material: number): TAction => ({ kind: "addMaterial", part, material });
const setEstimator = (part: number, material: number | null): TAction => ({ kind: "setEstimator", part, material });

// ---- Law 1: no Conjunto contains itself, and no deleted Artículo is added ----

const STATES_1: TStates = [
  ["a self component", onRequest("addComponent", (add) => add.parent === add.component)],
  [
    "a component that closes a cycle",
    onRequest("addComponent", (add, step) => leadsTo(step.before, add.component, add.parent)),
  ],
  [
    "a cycle through two or more Conjuntos",
    onRequest("addComponent", (add, step) =>
      childrenOf(step.before, add.component).some(
        (child) => child !== add.parent && leadsTo(step.before, child, add.parent),
      ),
    ),
  ],
  [
    "a cycle through two routes",
    onRequest(
      "addComponent",
      (add, step) =>
        childrenOf(step.before, add.component).filter(
          (child) => child === add.parent || leadsTo(step.before, child, add.parent),
        ).length >= 2,
    ),
  ],
  [
    "a deleted Artículo added as a component",
    onRequest("addComponent", (add, step) => !isLive(step.before, add.component)),
  ],
  [
    "a component added to a deleted Conjunto",
    onRequest("addComponent", (add, step) => !isLive(step.before, add.parent)),
  ],
];

const LAW_1_HISTORY: Array<TAction> = [
  addComponent(1, 2),
  addComponent(2, 3),
  addComponent(3, 1),
  addComponent(2, 2),
  setDeleted("part", 4, true),
  addComponent(1, 4),
  addComponent(4, 3),
  setDeleted("part", 4, false),
  addComponent(1, 4),
  addComponent(4, 3),
  addComponent(3, 1),
  setDeleted("part", 1, true),
  addComponent(3, 1),
  setDeleted("part", 1, false),
  addComponent(3, 1),
];

// ---- Law 2: an Artículo used by a live Conjunto is not deleted ----

const STATES_2: TStates = [
  [
    "a deletion of an Artículo used by a live Conjunto",
    onRequest("setDeleted", (r, step) => r.table === "part" && r.deleted && liveParents(step.before, r.id) === 1),
  ],
  [
    "a deletion of an Artículo used by two live Conjuntos",
    onRequest("setDeleted", (r, step) => r.table === "part" && r.deleted && liveParents(step.before, r.id) >= 2),
  ],
  [
    "a deletion of an Artículo used by a live and a deleted Conjunto",
    onRequest(
      "setDeleted",
      (r, step) =>
        r.table === "part" &&
        r.deleted &&
        liveParents(step.before, r.id) >= 1 &&
        deletedParents(step.before, r.id) >= 1,
    ),
  ],
  [
    "a deletion of an Artículo whose Conjuntos are all deleted",
    onRequest(
      "setDeleted",
      (r, step) =>
        r.table === "part" &&
        r.deleted &&
        isLive(step.before, r.id) &&
        liveParents(step.before, r.id) === 0 &&
        deletedParents(step.before, r.id) >= 1,
    ),
  ],
];

const LAW_2_HISTORY: Array<TAction> = [
  addComponent(1, 2),
  addComponent(3, 2),
  setDeleted("part", 2, true),
  setDeleted("part", 3, true),
  setDeleted("part", 1, true),
  setDeleted("part", 2, true),
  setDeleted("part", 2, false),
  setDeleted("part", 1, false),
  setDeleted("part", 2, true),
  setDeleted("part", 3, false),
  setDeleted("part", 2, true),
  setDeleted("part", 1, true),
  setDeleted("part", 3, true),
  setDeleted("part", 2, true),
  setDeleted("part", 1, false),
  setDeleted("part", 2, true),
];

// ---- Law 5: a Conjunto with a deleted component is not restored ----

const holdsDeleted = (state: TState, id: number) =>
  childrenOf(state, id).some((component) => !isLive(state, component));

const STATES_5: TStates = [
  [
    "a restore of a Conjunto with a deleted component",
    onRequest(
      "setDeleted",
      (r, step) => r.table === "part" && !r.deleted && !isLive(step.before, r.id) && holdsDeleted(step.before, r.id),
    ),
  ],
  [
    "a restore of a Conjunto with live components",
    onRequest(
      "setDeleted",
      (r, step) =>
        r.table === "part" &&
        !r.deleted &&
        !isLive(step.before, r.id) &&
        childrenOf(step.before, r.id).length > 0 &&
        !holdsDeleted(step.before, r.id),
    ),
  ],
];

const LAW_5_HISTORY: Array<TAction> = [
  addComponent(1, 2),
  setDeleted("part", 1, true),
  setDeleted("part", 2, true),
  setDeleted("part", 1, false),
  setDeleted("part", 2, false),
  setDeleted("part", 1, false),
];

// ---- Law 3: no Artículo keeps a deleted tratamiento ----

const LAW_3_LEGAL: TStates = [
  [
    "a tratamiento deleted while Artículos use it",
    onRequest("setDeleted", (r, step) => r.table === "coating" && r.deleted && usersOf(step.before, r.id) > 0),
  ],
  [
    "a tratamiento deleted that no Artículo uses",
    onRequest("setDeleted", (r, step) => r.table === "coating" && r.deleted && usersOf(step.before, r.id) === 0),
  ],
  ["a tratamiento restored", onRequest("setDeleted", (r) => r.table === "coating" && !r.deleted)],
  [
    "a tratamiento set on an Artículo",
    onRequest("setCoating", (r, step) => r.coating !== null && !isDeletedCoating(step.before, r.coating)),
  ],
  ["a tratamiento removed from an Artículo", onRequest("setCoating", (r) => r.coating === null)],
];
const LAW_3_VIOLATION: TStates = [
  [
    "a deleted tratamiento set on an Artículo",
    onRequest("setCoating", (r, step) => r.coating !== null && isDeletedCoating(step.before, r.coating)),
  ],
];

const LAW_3_HISTORY: Array<TAction> = [
  setCoating(1, 1),
  setCoating(2, 1),
  setCoating(3, 2),
  setDeleted("coating", 1, true),
  setDeleted("coating", 1, false),
  setCoating(1, 1),
  setDeleted("coating", 2, true),
  setDeleted("coating", 1, true),
  setDeleted("coating", 2, false),
  setDeleted("coating", 2, true),
  setCoating(1, null),
];
const LAW_3_VIOLATION_HISTORY: Array<TAction> = [setDeleted("coating", 1, true), setCoating(1, 1)];

// ---- Law 4: a deleted Materia prima or Material is not newly used ----

const STATES_4: TStates = [
  [
    "a Material added to an Artículo while it is active",
    onRequest("addMaterial", (r, step) => isActive(step.before, r.material)),
  ],
  [
    "a deleted Material added to an Artículo",
    onRequest("addMaterial", (r, step) => isMaterialDeleted(step.before, r.material)),
  ],
  [
    "a Material of a deleted Materia prima added to an Artículo",
    onRequest(
      "addMaterial",
      (r, step) => !isMaterialDeleted(step.before, r.material) && !isActive(step.before, r.material),
    ),
  ],
  [
    "an estimator given an active Material",
    onRequest(
      "setEstimator",
      (r, step) =>
        r.material !== null && isActive(step.before, r.material) && savedMaterial(step.before, r.part) !== r.material,
    ),
  ],
  [
    "an estimator keeping its deleted Material",
    onRequest(
      "setEstimator",
      (r, step) =>
        r.material !== null && savedMaterial(step.before, r.part) === r.material && !isActive(step.before, r.material),
    ),
  ],
  [
    "an estimator given a deleted Material",
    onRequest(
      "setEstimator",
      (r, step) =>
        r.material !== null && savedMaterial(step.before, r.part) !== r.material && !isActive(step.before, r.material),
    ),
  ],
  ["an estimator given no Material", onRequest("setEstimator", (r) => r.material === null)],
];

const LAW_4_HISTORY: Array<TAction> = [
  addMaterial(1, 1),
  setEstimator(1, 1),
  setDeleted("material", 1, true),
  setEstimator(1, 1),
  setEstimator(1, 2),
  setEstimator(1, 1),
  addMaterial(2, 1),
  setDeleted("rawMaterial", 2, true),
  addMaterial(3, 2),
  setEstimator(1, null),
  setDeleted("rawMaterial", 2, false),
  addMaterial(3, 2),
];

// ---- The properties ----

interface TLawProperty {
  id: string;
  statement: string;
  authority: string;
  limits: string;
  states: TStates;
  constructed: Array<{ name: string; enters: Array<string>; history: Array<TAction> }>;
  judge: (step: TJudged) => string | null;
  wrong: { name: string; history: string; at: number; change: (state: TState) => void };
}

const RETURNED_PART_STATES: TStates = [
  ["an accepted write of an Artículo", (step) => step.accepted && partWriteOf(step.request) !== null],
];

const RETURNED_PART_HISTORY: Array<TAction> = [
  setCoating(1, 1),
  setDeleted("part", 1, true),
  setDeleted("part", 1, false),
  setCoating(1, null),
];

function returnedPartMatches(step: TJudged) {
  const id = partWriteOf(step.request);
  if (!step.accepted || id === null) return null;
  if (step.returned === null) return "an accepted write returned no Artículo";
  const row = step.state.parts.find((part) => part.id === id);
  return row !== undefined &&
    step.returned.id === id &&
    step.returned.coating === row.coating &&
    step.returned.deleted === row.deleted
    ? null
    : `returned ${JSON.stringify(step.returned)} but the Artículo is ${JSON.stringify(row)}`;
}

const PROPERTIES: Array<TLawProperty> = [
  {
    id: "catalogue-conjunto-tree",
    statement:
      "For every sequence of component edits, no Conjunto contains itself at any depth, and deleted Artículos cannot be added.",
    authority:
      PLAN +
      'src/messages/part.ts: "El Artículo contiene al Conjunto y no puede ser su componente" and "El Artículo no existe o está eliminado".',
    limits:
      "Requests one after another over four Artículos. A restore is not read here: the restore law below refuses one " +
      "that would leave a deleted component in its Conjunto.",
    states: STATES_1,
    constructed: [{ name: EDGES, enters: names(STATES_1), history: LAW_1_HISTORY }],
    judge: (step) => {
      const cycle = step.state.parts.find(({ id }) => leadsTo(step.state, id, id));
      if (cycle !== undefined) return `Artículo ${cycle.id} contains itself`;
      const added = step.state.components.filter(
        (edge) => !step.before.components.some((old) => old.parent === edge.parent && old.component === edge.component),
      );
      const deleted = added.find(
        ({ parent, component }) => !isLive(step.before, parent) || !isLive(step.before, component),
      );
      return deleted === undefined
        ? null
        : `Artículo ${deleted.component} was added to ${deleted.parent} while one of them was deleted`;
    },
    wrong: {
      name: "a cycle written into the tree",
      history: EDGES,
      at: 2,
      change: (state) => state.components.push({ parent: 3, component: 1 }),
    },
  },
  {
    id: "catalogue-used-part-not-deleted",
    statement: "For every Artículo used in a live Conjunto, deletion is refused.",
    authority: PLAN + 'src/messages/part.ts: "El Artículo es componente de estos Conjuntos y no se puede eliminar:".',
    limits:
      '"Used in" is read as a direct component of a live Conjunto. A component of a deleted Conjunto that sits under a live one is not counted, and a deletion and an addition at once are run below. An Artículo used only by deleted Conjuntos may be deleted (decided, existing behavior).',
    states: STATES_2,
    constructed: [{ name: EDGES, enters: names(STATES_2), history: LAW_2_HISTORY }],
    judge: (step) => {
      const request = requestOf(step, "setDeleted");
      if (request?.table !== "part" || !request.deleted || liveParents(step.before, request.id) === 0) return null;
      const changed = isLive(step.before, request.id) !== isLive(step.state, request.id);
      return step.accepted || changed
        ? `Artículo ${request.id} is used by a live Conjunto, yet its deletion went ahead`
        : null;
    },
    wrong: {
      name: "a used Artículo deleted while refused",
      history: EDGES,
      at: 3,
      change: (state) => {
        state.parts.find(({ id }) => id === 2)!.deleted = true;
      },
    },
  },
  {
    id: "catalogue-unused-part-deleted",
    statement: "For every Artículo used in no live Conjunto, deletion is accepted, even if deleted Conjuntos use it.",
    authority:
      PLAN +
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-21: an Artículo used only by deleted Conjuntos can be deleted " +
      "(existing behavior). src/trpc/part.ts refuses only for the live Conjuntos that use it.",
    limits: "The deletion of an Artículo that is already deleted is not claimed.",
    states: STATES_2,
    constructed: [{ name: EDGES, enters: names(STATES_2), history: LAW_2_HISTORY }],
    judge: (step) => {
      const request = requestOf(step, "setDeleted");
      if (request?.table !== "part" || !request.deleted || liveParents(step.before, request.id) > 0) return null;
      if (!isLive(step.before, request.id)) return null;
      return step.accepted && !isLive(step.state, request.id)
        ? null
        : `Artículo ${request.id} is used by no live Conjunto, yet its deletion did not go ahead`;
    },
    wrong: {
      name: "an unused Artículo left alive",
      history: EDGES,
      at: 4,
      change: (state) => {
        state.parts.find(({ id }) => id === 3)!.deleted = false;
      },
    },
  },
  {
    id: "catalogue-deleted-tratamiento-not-kept",
    statement: "For every deleted tratamiento, no Artículo keeps it.",
    authority: PLAN + "src/trpc/coating.ts clears the tratamiento of the Artículos that the deletion reaches.",
    limits: "A deletion and an edit at once are run below.",
    states: [...LAW_3_LEGAL, ...LAW_3_VIOLATION],
    constructed: [
      { name: EDGES, enters: names(LAW_3_LEGAL), history: LAW_3_HISTORY },
      {
        name: "a tratamiento set after its deletion",
        enters: names(LAW_3_VIOLATION),
        history: LAW_3_VIOLATION_HISTORY,
      },
    ],
    judge: (step) => {
      const part = step.state.parts.find((each) => each.coating !== null && isDeletedCoating(step.state, each.coating));
      return part === undefined ? null : `Artículo ${part.id} keeps the deleted tratamiento ${part.coating}`;
    },
    wrong: {
      name: "a deleted tratamiento still held by an Artículo",
      history: EDGES,
      at: 4,
      change: (state) => {
        state.parts.find(({ id }) => id === 1)!.coating = 1;
      },
    },
  },
  {
    id: "catalogue-deleted-material-not-newly-used",
    statement: "For every deleted Materia prima or Material, it cannot be newly used.",
    authority:
      PLAN +
      'src/trpc/part-price-estimator.ts: "The saved Material stays when it becomes inactive, so only a newly picked one must be active".',
    limits:
      "Lote receipts are checked by the material-lot oracle. createWithPartReference is not run, and the price estimate is checked only for its Material.",
    states: STATES_4,
    constructed: [{ name: EDGES, enters: names(STATES_4), history: LAW_4_HISTORY }],
    judge: (step) => {
      const added = step.state.links.filter(
        (link) => !step.before.links.some((old) => old.part === link.part && old.material === link.material),
      );
      const estimated = step.state.estimators.flatMap(({ part, material }) =>
        material !== null && savedMaterial(step.before, part) !== material ? [{ part, material }] : [],
      );
      const use = [...added, ...estimated].find(({ material }) => !isActive(step.before, material));
      return use === undefined
        ? null
        : `Material ${use.material} was newly used by Artículo ${use.part} while it is not active`;
    },
    wrong: {
      name: "a link to a deleted Material written",
      history: EDGES,
      at: 7,
      change: (state) => state.links.push({ part: 2, material: 1 }),
    },
  },
  {
    id: "catalogue-conjunto-with-deleted-component-not-restored",
    statement: "For every Conjunto with a deleted component, its restore is refused.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-14: refuse the restore and name the deleted components. " +
      "src/messages/part.ts words the refusal.",
    limits: "Only direct components are read: a live component cannot hold a deleted one unless it already did.",
    states: STATES_5,
    constructed: [{ name: EDGES, enters: names(STATES_5), history: LAW_5_HISTORY }],
    judge: (step) => {
      const request = requestOf(step, "setDeleted");
      if (request?.table !== "part" || request.deleted || !holdsDeleted(step.before, request.id)) return null;
      const changed = isLive(step.before, request.id) !== isLive(step.state, request.id);
      return step.accepted || changed
        ? `Conjunto ${request.id} holds a deleted Artículo, yet its restore went ahead`
        : null;
    },
    wrong: {
      name: "a Conjunto restored while refused",
      history: EDGES,
      at: 4,
      change: (state) => {
        state.parts.find(({ id }) => id === 1)!.deleted = false;
      },
    },
  },
  {
    id: "catalogue-returned-part",
    statement:
      "For every accepted write of an Artículo, the Artículo it returns is the row the database holds after it: its id, " +
      "its tratamiento and whether it is deleted.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-16: the returns are promised. src/trpc/part.ts returns the " +
      "Artículo it writes as its item.",
    limits: "Only the Artículo's tratamiento and deletion are compared, not its other fields.",
    states: RETURNED_PART_STATES,
    constructed: [{ name: EDGES, enters: names(RETURNED_PART_STATES), history: RETURNED_PART_HISTORY }],
    judge: returnedPartMatches,
    wrong: {
      name: "a returned tratamiento the Artículo does not hold",
      history: EDGES,
      at: 1,
      change: (state) => {
        state.parts.find(({ id }) => id === 1)!.coating = 2;
      },
    },
  },
];

const getOptions = (property: TLawProperty) => ({
  histories: {
    arbitrary: fc.array(actionArbitrary, { maxLength: 24, size: "max" }),
    states: names(property.states),
    runs: 4,
    bases: 1,
    fixedSeeds: [20261214],
    constructed: property.constructed.map(({ name, enters, history }) => ({ name, enters, build: () => history })),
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
      history: { constructed: property.wrong.history },
      corrupt: (trace: ReadonlyArray<Observation>) => {
        const copy = structuredClone(trace) as Array<Observation>;
        property.wrong.change((copy[property.wrong.at].value as TStep).state);
        return copy;
      },
    },
  ],
});

const [conjunctoTree, usedPart, unusedPart, deletedTratamiento, deletedMaterial, restoredSet, returnedPartLaw] =
  PROPERTIES;

oracleProperty({
  id: restoredSet.id,
  owns: ["src/trpc/part.ts", "src/db/functions/part.ts#getDeletedComponentsOfPart"],
  law: { statement: restoredSet.statement, authority: restoredSet.authority, limits: restoredSet.limits },
  ...getOptions(restoredSet),
});

oracleProperty({
  id: returnedPartLaw.id,
  owns: ["src/trpc/part.ts"],
  law: {
    statement: returnedPartLaw.statement,
    authority: returnedPartLaw.authority,
    limits: returnedPartLaw.limits,
  },
  ...getOptions(returnedPartLaw),
});

oracleProperty({
  id: conjunctoTree.id,
  owns: ["src/trpc/part-component.ts", "src/db/functions/part.ts#isPartInComponentTree"],
  law: { statement: conjunctoTree.statement, authority: conjunctoTree.authority, limits: conjunctoTree.limits },
  ...getOptions(conjunctoTree),
});

oracleProperty({
  id: usedPart.id,
  owns: ["src/trpc/part.ts", "src/db/functions/part.ts#getActivePartSetsUsingPart"],
  law: { statement: usedPart.statement, authority: usedPart.authority, limits: usedPart.limits },
  ...getOptions(usedPart),
});

oracleProperty({
  id: unusedPart.id,
  owns: ["src/trpc/part.ts", "src/db/functions/part.ts#getActivePartSetsUsingPart"],
  law: { statement: unusedPart.statement, authority: unusedPart.authority, limits: unusedPart.limits },
  ...getOptions(unusedPart),
});

oracleProperty({
  id: deletedTratamiento.id,
  owns: ["src/trpc/coating.ts", "src/trpc/part.ts"],
  law: {
    statement: deletedTratamiento.statement,
    authority: deletedTratamiento.authority,
    limits: deletedTratamiento.limits,
  },
  ...getOptions(deletedTratamiento),
});

oracleProperty({
  id: deletedMaterial.id,
  owns: [
    "src/trpc/part-material.ts",
    "src/trpc/part-price-estimator.ts",
    "src/db/functions/material.ts#assertMaterialIsActive",
  ],
  law: { statement: deletedMaterial.statement, authority: deletedMaterial.authority, limits: deletedMaterial.limits },
  ...getOptions(deletedMaterial),
});

// ---- Two requests at once ----

interface TOverlap {
  name: string;
  before?: Array<TAction>;
  a: TAction;
  b: TAction;
}

async function overlapDriver({ before = [], a, b }: TOverlap, observe: (checkpoint: string, value: unknown) => void) {
  for (const [first, second] of [
    [a, b],
    [b, a],
  ]) {
    for (let pause = 1; ; pause++) {
      await createWorld();
      for (const action of before) await send(action);
      const { statements } = await interleave(
        async () => accepts(send(first)),
        async () => accepts(send(second)),
        pause,
      );
      observe(`${first.kind} paused before its statement ${pause}`, await readState());
      if (statements <= pause) break;
    }
  }
}

const overlaps = (
  id: string,
  statement: string,
  history: TOverlap,
  broken: (state: TState) => boolean,
  corrupt: (state: TState) => void,
) =>
  ({
    id,
    law: {
      statement,
      authority: PLAN + "The law of the histories, over two requests at once.",
      limits: "Two requests, the first interrupted once.",
    },
    histories: [history],
    label: ({ name }: TOverlap) => name,
    model: () => undefined,
    driver: overlapDriver,
    check: (_history: TOverlap, observations: ReadonlyArray<Observation>) => {
      const seen = observations.find(({ value }) => broken(value as TState));
      return seen === undefined
        ? pass
        : violation(seen.checkpoint, `both requests leave ${JSON.stringify(seen.value)}`, id);
    },
    calibrations: [
      {
        name: "a broken row written",
        law: id,
        history: { enumerated: history.name },
        corrupt: (trace: ReadonlyArray<Observation>) => {
          const copy = structuredClone(trace) as Array<Observation>;
          corrupt(copy[0].value as TState);
          return copy;
        },
      },
    ],
  }) as const;

oracleProperty({
  owns: ["src/trpc/part.ts", "src/trpc/part-component.ts"],
  ...overlaps(
    "catalogue-used-part-not-deleted-at-once",
    "For every Artículo added to a Conjunto and deleted at once, the Conjunto never holds it deleted.",
    { name: "add and delete a component", a: addComponent(1, 2), b: setDeleted("part", 2, true) },
    (state) => state.components.some(({ parent, component }) => isLive(state, parent) && !isLive(state, component)),
    (state) => {
      state.components.push({ parent: 3, component: 4 });
      state.parts.find(({ id }) => id === 4)!.deleted = true;
    },
  ),
});

oracleProperty({
  owns: ["src/trpc/part-component.ts"],
  ...overlaps(
    "catalogue-conjunto-tree-at-once",
    "For every two Artículos added to each other at once, neither ends up containing itself.",
    { name: "add two components that close a cycle", a: addComponent(1, 2), b: addComponent(2, 1) },
    (state) => state.parts.some(({ id }) => leadsTo(state, id, id)),
    (state) => {
      state.components.push({ parent: 3, component: 3 });
    },
  ),
});

oracleProperty({
  owns: ["src/trpc/part.ts", "src/trpc/coating.ts", "src/db/functions/coating.ts#assertCoatingIsNotDeleted"],
  ...overlaps(
    "catalogue-deleted-tratamiento-not-kept-at-once",
    "For every tratamiento set on an Artículo and deleted at once, no Artículo keeps it deleted.",
    { name: "set and delete a tratamiento", a: setCoating(1, 1), b: setDeleted("coating", 1, true) },
    (state) => state.parts.some(({ coating }) => coating !== null && isDeletedCoating(state, coating)),
    (state) => {
      state.parts[0].coating = 2;
      state.coatings[1].deleted = true;
    },
  ),
});

oracleProperty({
  owns: ["src/trpc/part.ts"],
  ...overlaps(
    "catalogue-conjunto-restore-at-once",
    "For every Conjunto restored while its component is deleted, it never ends up holding it deleted.",
    {
      name: "restore a Conjunto and delete its component",
      before: [addComponent(1, 2), setDeleted("part", 1, true)],
      a: setDeleted("part", 1, false),
      b: setDeleted("part", 2, true),
    },
    (state) => state.components.some(({ parent, component }) => isLive(state, parent) && !isLive(state, component)),
    (state) => {
      state.components.push({ parent: 3, component: 4 });
      state.parts.find(({ id }) => id === 4)!.deleted = true;
    },
  ),
});
