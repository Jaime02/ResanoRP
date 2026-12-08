// The Stock column of the Materiales table: a live query per row against one query for every row. Times the first
// run, with every table already in memory, and a take synced into the movements while the queries are live:
//
//   bun --env-file=envs/.env.prisma benchmark/tools/query-bench/material-stock.ts [runs]
//
// LOTS=<n> gives every Material n Lotes, every other one used up, as the benchmark database has almost none
import { prepareLiveQueryValue, resolveLiveQueryValue, resumeDeferredLiveQueryCollections } from "@tanstack/db";
import { DbClient, eq, materialize, sum } from "@tanstack/react-db";
import type { LiveQueryOptions } from "@tanstack/react-db";

import { MaterialLotUnit } from "@/types/material-lot";

import { captureQueries, collections, median, tableRows, tableSyncs, timeQueries } from "./setup";

const { useQueryMaterialLots } = await import("@/queries/material-lot");
const { default: materialLotCollection } = await import("@/collections/material-lot");
const { default: materialLotMovementCollection } = await import("@/collections/material-lot-movement");

const runs = Number(process.argv[2] ?? 15);
const lotsPerMaterial = Number(process.env.LOTS ?? 3);
const materialIds = (tableRows.get("material") as Array<{ id: number }>).map(({ id }) => id);
const lots = materialIds.flatMap((materialId, materialIndex) =>
  Array.from({ length: lotsPerMaterial }, (_, lotIndex) => ({
    hasCertificate: lotIndex === 0,
    heat: `H${materialId}-${lotIndex}`,
    id: materialIndex * lotsPerMaterial + lotIndex + 1,
    materialId,
    receivedAt: new Date(2026, 0, 1 + lotIndex),
    receivedQuantity: 10,
    unit: MaterialLotUnit.Bar,
  })),
);
let movementId = 0;
const movement = (materialLotId: number, quantity: number) => ({
  date: new Date(2026, 1, 1),
  id: ++movementId,
  materialLotId,
  productionOrderId: null,
  quantity,
});
tableRows.set("material_lot", lots);
tableRows.set(
  "material_lot_movement",
  lots.flatMap(({ id }) => [movement(id, -3), movement(id, id % 2 === 0 ? -7 : -2)]),
);

const perRow = (ids: Array<number>) =>
  ids.flatMap((id) => captureQueries(() => useQueryMaterialLots({ materialIds: [id] })));
const oneQuery = () => captureQueries(() => useQueryMaterialLots({}));
const variants: Record<string, Array<LiveQueryOptions>> = {
  "per row, page of 10": perRow(materialIds.slice(0, 10)),
  [`per row, all ${materialIds.length}`]: perRow(materialIds),
  "one query": oneQuery(),
  "one query, A/A control": oneQuery(),
  // Only what the Stock column shows: no Material, Materia prima or Forma joined to every Lote
  "one lean query": [
    {
      query: (q) =>
        q.from({ materialLot: materialLotCollection }).select(({ materialLot }) => ({
          ...materialLot,
          moved: materialize(
            q
              .from({ movement: materialLotMovementCollection })
              .where(({ movement }) => eq(movement.materialLotId, materialLot.id))
              .select(({ movement }) => ({ quantity: sum(movement.quantity) }))
              .findOne(),
          ),
        })),
      queryKey: ["materialLotStock"],
    } as LiveQueryOptions,
  ],
};

const rowKeys = (results: Array<Array<object>>) =>
  results
    .flat()
    .map((row) => {
      const { id, moved } = row as { id: number; moved?: { quantity: number } | null };
      return JSON.stringify([id, moved?.quantity]);
    })
    .toSorted();
const perRowRows = rowKeys((await timeQueries(variants[`per row, all ${materialIds.length}`])).results);
for (const name of ["one query", "one lean query"]) {
  const rows = rowKeys((await timeQueries(variants[name])).results);
  if (JSON.stringify(perRowRows) !== JSON.stringify(rows) || rows.length !== lots.length) {
    throw new Error(`"${name}" gives other rows than one query per row: ${rows.length} against ${perRowRows.length}`);
  }
}

// From the sync of a take until every live query has handled it, as PowerSync brings a take by another user. The
// live collections are built as useLiveQuery builds them
async function timeTake(queries: Array<LiveQueryOptions>) {
  const dbClient = new DbClient();
  await Promise.all(collections.map(async (collection) => dbClient.collection(collection).preload()));
  const deferred = new Set<never>();
  const liveCollections = queries.map((query) =>
    resolveLiveQueryValue(prepareLiveQueryValue(query, dbClient, deferred), { pool: false, startSync: true }),
  );
  resumeDeferredLiveQueryCollections(deferred, true);
  await Promise.all(liveCollections.map(async (collection) => collection.toArrayWhenReady()));
  let updated = 0;
  let updatedAt = Number.NaN;
  const subscriptions = liveCollections.map((collection) =>
    collection.subscribeChanges(() => {
      updated++;
      updatedAt = performance.now();
    }),
  );
  const takenLot = lots[0];
  const sync = tableSyncs.get("material_lot_movement")!;
  const start = performance.now();
  sync.begin();
  sync.write({ type: "insert", value: movement(takenLot.id, -1) });
  sync.commit();
  const syncMs = performance.now() - start;
  // Lets a live query that handles the take later still report it
  await new Promise((resolve) => setTimeout(resolve, 0));
  const ms = updatedAt - start;
  const takenRow = liveCollections
    .flatMap((collection) => collection.toArray)
    .find((row) => (row as { id: number }).id === takenLot.id) as { moved: { quantity: number } };
  if (takenRow.moved.quantity !== -6) throw new Error(`The take did not reach the live query: ${takenRow.moved.quantity}`);
  for (const subscription of subscriptions) subscription.unsubscribe();
  await Promise.all(liveCollections.map(async (collection) => collection.cleanup()));
  await dbClient.cleanup();
  return { ms, syncMs, updated };
}

const names = Object.keys(variants);
const firstRuns = new Map(names.map((name) => [name, [] as Array<number>]));
const takes = new Map(names.map((name) => [name, [] as Array<number>]));
const takeCommits = new Map(names.map((name) => [name, [] as Array<number>]));
const movementCount = movementId;
const updatedQueries = new Map<string, number>();
for (const name of names) await timeQueries(variants[name]);
for (let run = 0; run < runs; run++) {
  // Rotated, so no variant always runs first or after the same one
  for (const name of names.map((_, index) => names[(index + run) % names.length])) {
    firstRuns.get(name)!.push((await timeQueries(variants[name])).ms);
    const take = await timeTake(variants[name]);
    takes.get(name)!.push(take.ms);
    takeCommits.get(name)!.push(take.syncMs);
    updatedQueries.set(name, take.updated);
  }
}

console.log(`${materialIds.length} Materiales, ${lots.length} Lotes, ${movementCount} movements, ${runs} runs, medians`);
for (const name of names) {
  console.log(
    `${name.padEnd(28)} queries ${String(variants[name].length).padStart(4)}  first run ${median(firstRuns.get(name)!).toFixed(1).padStart(7)} ms  take ${median(takes.get(name)!).toFixed(2).padStart(6)} ms (in commit ${median(takeCommits.get(name)!).toFixed(2).padStart(6)})  updated ${updatedQueries.get(name)}`,
  );
}
