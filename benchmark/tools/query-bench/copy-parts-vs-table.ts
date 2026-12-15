// Checks the Copy button's rows against the parts table, over the prisma database with every table in memory: for each
// filter and sort, the parts, their order, references, materials, coating and stock must match what the table shows.
//
//   bun --env-file=envs/.env.prisma benchmark/tools/query-bench/copy-parts-vs-table.ts
import { DbClient } from "@tanstack/react-db";
import type { TDatabase } from "@/db";

import { buildStockLedger } from "@/queries/part-stock";

import { collections, tableRows, timeQueries } from "./setup";

const { partTableQueries, sortPartsForCopy } = await import("@/queries/part");
const { getPartsForCopy } = await import("@/db/functions/part-copy");
const { default: db } = await import("@/db");
const { default: partStockCollection } = await import("@/collections/part-stock");

const lastRow = (table: string) => tableRows.get(table)!.at(-1) as Record<string, never>;
const firstRow = (table: string) => tableRows.get(table)![0] as Record<string, never>;
const pageAll = { pageIndex: 0, pageSize: 1_000_000 };
const states: Array<{ name: string; filters?: Array<{ id: string; value: unknown }>; sorts?: Array<{ id: string; desc: boolean }> }> = [
  { name: "all" },
  { name: "description a", filters: [{ id: "description", value: "a" }] },
  { name: "description desc", sorts: [{ id: "description", desc: true }] },
  { name: "reference 1", filters: [{ id: "reference", value: "1" }] },
  { name: "client", filters: [{ id: "clientId", value: lastRow("part_reference").clientId }] },
  {
    name: "client + null client",
    filters: [
      { id: "clientId", value: lastRow("part_reference").clientId },
      { id: "includePartReferenceNullClientId", value: true },
    ],
  },
  {
    name: "reference + deleted",
    filters: [
      { id: "reference", value: "1" },
      { id: "deletedAt", value: true },
    ],
  },
  { name: "material shape", filters: [{ id: "materialShapeId", value: firstRow("material").shapeId }] },
  { name: "material width", filters: [{ id: "materialWidth", value: String(firstRow("material").width) }] },
  { name: "coating", filters: [{ id: "coatingId", value: firstRow("part").coatingId }] },
  { name: "has coating", filters: [{ id: "hasCoating", value: true }] },
];

const dbClient = new DbClient();
await Promise.all([...collections, partStockCollection].map((collection) => dbClient.collection(collection).preload()));

const sortedText = (values: Array<string>) => values.toSorted().join("\n");
let failures = 0;
for (const { name, filters, sorts } of states) {
  const queries = partTableQueries({ filters, pagination: pageAll, sorts: sorts ?? undefined } as never);
  const [table] = (await timeQueries([queries.parts as never])).results as Array<Array<Record<string, any>>>;
  const shown = table.map((part) => {
    const { stockProductionOrders, stockPartReferences, stockEntries, ...row } = part;
    return {
      id: row.id,
      description: row.description,
      references: row.references.filter((reference: { deletedAt: unknown }) => reference.deletedAt === null).map(
        (reference: { reference: string; client?: { name: string } }) => `${reference.reference}|${reference.client?.name}`,
      ),
      materials: row.materials.map((material: { width: unknown; rawMaterial: { name: string } }) => `${material.rawMaterial.name}|${material.width}`),
      coating: row.coating?.name,
      stock: buildStockLedger(
        stockProductionOrders.flatMap((productionOrder: { productions: Array<never> }) => productionOrder.productions),
        stockPartReferences.flatMap((partReference: { deliveryNoteLines: Array<never> }) => partReference.deliveryNoteLines),
        stockEntries,
      ).at(0)?.finalQuantity,
    };
  });
  const copied = sortPartsForCopy(await getPartsForCopy({ filters: filters as never }, db as TDatabase), sorts as never).map((part) => ({
    id: part.id,
    description: part.description,
    references: part.references.map((reference) => `${reference.reference}|${reference.client?.name}`),
    materials: part.materials.map((material) => `${material.rawMaterial.name}|${material.width}`),
    coating: part.coating?.name,
    stock: part.stockQuantity,
  }));
  const sameOrder = JSON.stringify(shown.map(({ id }) => id)) === JSON.stringify(copied.map(({ id }) => id));
  const sameRows = shown.every((part, index) => {
    const other = copied[index];
    return (
      other !== undefined &&
      part.id === other.id &&
      part.description === other.description &&
      part.stock === other.stock &&
      part.coating === other.coating &&
      sortedText(part.references) === sortedText(other.references) &&
      sortedText(part.materials) === sortedText(other.materials)
    );
  });
  const ok = sameOrder && sameRows && shown.length === copied.length;
  if (!ok) failures++;
  console.log(`${ok ? "same" : "DIFF"}  ${name.padEnd(22)} ${copied.length} copied, ${shown.length} in table`);
}
await dbClient.cleanup();
console.log(failures === 0 ? "all states match the table" : `${failures} state(s) differ`);
