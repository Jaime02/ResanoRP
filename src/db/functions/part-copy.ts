import { and, asc, eq, ilike, inArray, isNull, isNotNull, or } from "drizzle-orm";

import type { TDatabase } from "@/db";
import {
  dbTableClient,
  dbTableCoating,
  dbTableDeliveryNote,
  dbTableDeliveryNoteLine,
  dbTableMaterial,
  dbTablePart,
  dbTablePartMaterial,
  dbTablePartProduction,
  dbTablePartReference,
  dbTablePartStock,
  dbTableProductionOrder,
  dbTableRawMaterial,
} from "@/db/schema";
import { getAccentInsensitiveLikePattern, includesIgnoringAccents } from "@/lib/utils";
import { buildStockLedger } from "@/queries/part-stock";
import type { TPartFilters } from "@/schemas/part";
import { getFilterValue } from "@/schemas/utils";

function rowsByPartId<TRow extends { partId: number }>(rows: Array<TRow>) {
  const grouped = new Map<number, Array<TRow>>();
  for (const row of rows) {
    const partRows = grouped.get(row.partId);
    if (partRows === undefined) grouped.set(row.partId, [row]);
    else partRows.push(row);
  }
  return grouped;
}

export async function getPartsForCopy({ filters }: { filters?: TPartFilters }, db: TDatabase) {
  const reference = getFilterValue(filters, "reference");
  const clientId = getFilterValue(filters, "clientId");
  let referencedPartIds: Array<number> | undefined;
  if (reference != null || clientId != null) {
    const matchingReferences = await db
      .select({ partId: dbTablePartReference.partId, reference: dbTablePartReference.reference })
      .from(dbTablePartReference)
      .leftJoin(dbTableClient, eq(dbTableClient.id, dbTablePartReference.clientId))
      .where(
        and(
          isNull(dbTablePartReference.deletedAt),
          or(isNull(dbTableClient.id), isNull(dbTableClient.deletedAt)),
          reference != null
            ? ilike(dbTablePartReference.reference, getAccentInsensitiveLikePattern(reference))
            : undefined,
          clientId != null
            ? getFilterValue(filters, "includePartReferenceNullClientId") === true
              ? or(eq(dbTablePartReference.clientId, clientId), isNull(dbTablePartReference.clientId))
              : eq(dbTablePartReference.clientId, clientId)
            : undefined,
        ),
      );
    referencedPartIds = [
      ...new Set(
        matchingReferences
          .filter(({ reference: candidate }) => reference == null || includesIgnoringAccents(candidate, reference))
          .map(({ partId }) => partId),
      ),
    ];
    if (referencedPartIds.length === 0) return [];
  }

  const materialId = getFilterValue(filters, "materialId");
  const materialWidth = getFilterValue(filters, "materialWidth");
  const materialRawMaterialId = getFilterValue(filters, "materialRawMaterialId");
  const materialShapeId = getFilterValue(filters, "materialShapeId");
  let materialPartIds: Array<number> | undefined;
  if (materialId != null || materialWidth != null || materialRawMaterialId != null || materialShapeId != null) {
    const width = materialWidth == null ? undefined : Number(materialWidth);
    const partIdsWithMaterial = await db
      .select({ partId: dbTablePartMaterial.partId })
      .from(dbTablePartMaterial)
      .innerJoin(dbTableMaterial, eq(dbTableMaterial.id, dbTablePartMaterial.materialId))
      .where(
        and(
          materialId != null ? eq(dbTablePartMaterial.materialId, materialId) : undefined,
          width != null
            ? or(eq(dbTableMaterial.width, String(width)), eq(dbTableMaterial.width, width.toFixed(1)))
            : undefined,
          materialRawMaterialId != null ? eq(dbTableMaterial.rawMaterialId, materialRawMaterialId) : undefined,
          materialShapeId != null ? eq(dbTableMaterial.shapeId, materialShapeId) : undefined,
        ),
      )
      .groupBy(dbTablePartMaterial.partId)
      .then((rows) => rows.map(({ partId }) => partId));
    if (partIdsWithMaterial.length === 0) return [];
    materialPartIds = partIdsWithMaterial;
  }

  const description = getFilterValue(filters, "description");
  const coatingId = getFilterValue(filters, "coatingId");
  const matchingParts = await db
    .select({ id: dbTablePart.id, description: dbTablePart.description, coatingId: dbTablePart.coatingId })
    .from(dbTablePart)
    .where(
      and(
        referencedPartIds === undefined ? undefined : inArray(dbTablePart.id, referencedPartIds),
        materialPartIds === undefined ? undefined : inArray(dbTablePart.id, materialPartIds),
        description == null ? undefined : ilike(dbTablePart.description, getAccentInsensitiveLikePattern(description)),
        coatingId == null ? undefined : eq(dbTablePart.coatingId, coatingId),
        getFilterValue(filters, "hasCoating") === true ? isNotNull(dbTablePart.coatingId) : undefined,
        getFilterValue(filters, "deletedAt") === true ? undefined : isNull(dbTablePart.deletedAt),
      ),
    )
    .orderBy(asc(dbTablePart.id));
  const parts = matchingParts.filter(
    ({ description: candidate }) => description == null || includesIgnoringAccents(candidate, description),
  );
  if (parts.length === 0) return [];

  const partIds = parts.map(({ id }) => id);
  const coatingIds = [...new Set(parts.flatMap(({ coatingId }) => (coatingId == null ? [] : [coatingId])))];
  const [references, materials, coatings, productions, deliveryNoteLines, stockEntries] = await Promise.all([
    db
      .select({
        partId: dbTablePartReference.partId,
        reference: dbTablePartReference.reference,
        clientName: dbTableClient.name,
      })
      .from(dbTablePartReference)
      .leftJoin(dbTableClient, eq(dbTableClient.id, dbTablePartReference.clientId))
      .where(
        and(
          inArray(dbTablePartReference.partId, partIds),
          isNull(dbTablePartReference.deletedAt),
          or(isNull(dbTableClient.id), isNull(dbTableClient.deletedAt)),
        ),
      )
      .orderBy(asc(dbTablePartReference.id)),
    db
      .select({
        partId: dbTablePartMaterial.partId,
        width: dbTableMaterial.width,
        rawMaterialName: dbTableRawMaterial.name,
      })
      .from(dbTablePartMaterial)
      .innerJoin(dbTableMaterial, eq(dbTableMaterial.id, dbTablePartMaterial.materialId))
      .innerJoin(dbTableRawMaterial, eq(dbTableRawMaterial.id, dbTableMaterial.rawMaterialId))
      .where(inArray(dbTablePartMaterial.partId, partIds)),
    coatingIds.length === 0
      ? Promise.resolve([])
      : db
          .select({ id: dbTableCoating.id, name: dbTableCoating.name })
          .from(dbTableCoating)
          .where(inArray(dbTableCoating.id, coatingIds)),
    db
      .select({
        partId: dbTableProductionOrder.partId,
        date: dbTablePartProduction.date,
        quantity: dbTablePartProduction.quantity,
      })
      .from(dbTableProductionOrder)
      .innerJoin(dbTablePartProduction, eq(dbTablePartProduction.productionOrderId, dbTableProductionOrder.id))
      .where(inArray(dbTableProductionOrder.partId, partIds)),
    db
      .select({
        partId: dbTablePartReference.partId,
        date: dbTableDeliveryNote.createdAt,
        quantity: dbTableDeliveryNoteLine.quantity,
      })
      .from(dbTablePartReference)
      .innerJoin(dbTableDeliveryNoteLine, eq(dbTableDeliveryNoteLine.partReferenceId, dbTablePartReference.id))
      .innerJoin(dbTableDeliveryNote, eq(dbTableDeliveryNote.id, dbTableDeliveryNoteLine.deliveryNoteId))
      .where(inArray(dbTablePartReference.partId, partIds)),
    db
      .select({ partId: dbTablePartStock.partId, date: dbTablePartStock.date, quantity: dbTablePartStock.quantity })
      .from(dbTablePartStock)
      .where(inArray(dbTablePartStock.partId, partIds)),
  ]);

  const referencesByPart = rowsByPartId(references);
  const materialsByPart = rowsByPartId(materials);
  const productionsByPart = rowsByPartId(
    productions.map((production) => ({ ...production, __typename: "PartProduction" as const })),
  );
  const deliveryNoteLinesByPart = rowsByPartId(
    deliveryNoteLines.map((line) => ({ ...line, __typename: "DeliveryNoteLine" as const })),
  );
  const stockEntriesByPart = rowsByPartId(
    stockEntries.map((stock) => ({ ...stock, __typename: "PartStock" as const })),
  );
  const coatingsById = new Map(coatings.map(({ id, name }) => [id, { name }]));

  return parts.map(({ coatingId, ...part }) => ({
    ...part,
    coating: coatingId == null ? undefined : coatingsById.get(coatingId),
    references: (referencesByPart.get(part.id) ?? []).map(({ reference, clientName }) => ({
      reference,
      client: clientName == null ? undefined : { name: clientName },
    })),
    materials: (materialsByPart.get(part.id) ?? []).map(({ width, rawMaterialName }) => ({
      width,
      rawMaterial: { name: rawMaterialName },
    })),
    stockQuantity: buildStockLedger(
      productionsByPart.get(part.id) ?? [],
      deliveryNoteLinesByPart.get(part.id) ?? [],
      stockEntriesByPart.get(part.id) ?? [],
    ).at(0)?.finalQuantity,
  }));
}
