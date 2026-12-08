import {
  and,
  eq,
  or,
  materialize,
  useLiveQuery,
  isNull,
  isUndefined,
  gte,
  multiply,
  not,
  inArray,
} from "@tanstack/react-db";

import materialCollection from "@/collections/material";
import rawMaterialCollection from "@/collections/raw-material";
import shapeCollection from "@/collections/shape";

export function useQueryCompatiblePartMaterials({
  assignedMaterialIds,
  shapeId,
  width,
  selectedRawMaterialId,
  onlyCompatible = true,
  selectedShapeId,
  selectedWidth,
  skip = false,
}: {
  assignedMaterialIds?: Array<number>;
  shapeId?: number | null;
  width?: string | null;
  selectedRawMaterialId?: number;
  onlyCompatible?: boolean;
  selectedShapeId?: number;
  selectedWidth?: string | null;
  skip?: boolean;
}) {
  return useLiveQuery((q) => {
    if (shapeId === undefined || assignedMaterialIds === undefined || width === undefined || skip) return undefined;
    let query = q
      .from({ material: materialCollection })
      .innerJoin({ activeRawMaterial: rawMaterialCollection }, ({ material, activeRawMaterial }) =>
        eq(activeRawMaterial.id, material.rawMaterialId),
      )
      .where(({ material }) => not(inArray(material.id, assignedMaterialIds)))
      .where(({ material, activeRawMaterial }) => and(isNull(material.deletedAt), isNull(activeRawMaterial.deletedAt)))
      .where(({ material }) =>
        or(eq(material.rawMaterialId, selectedRawMaterialId), isUndefined(selectedRawMaterialId)),
      );
    if (onlyCompatible) {
      query = query.where(({ material }) =>
        and(eq(material.shapeId, shapeId), gte(multiply(material.width, 1), width === null ? null : Number(width))),
      );
    } else {
      if (selectedShapeId !== undefined) {
        query = query.where(({ material }) => eq(material.shapeId, selectedShapeId));
      }
      if (selectedWidth != null) {
        // The numeric width is synced as text keeping the scale it was inserted with, so 12 may be "12" or "12.0"
        query = query.where(({ material }) => eq(multiply(material.width, 1), Number(selectedWidth)));
      }
    }
    return query
      .select(({ material }) => ({
        ...material,
        rawMaterial: materialize(
          q
            .from({ rawMaterial: rawMaterialCollection })
            .where(({ rawMaterial }) => eq(rawMaterial.id, material.rawMaterialId))
            .findOne(),
        ),
        shape: materialize(
          q
            .from({ shape: shapeCollection })
            .where(({ shape }) => eq(shape.id, material.shapeId))
            .findOne(),
        ),
      }))
      .orderBy(({ material }) => multiply(material.width, 1), "asc")
      .orderBy(({ material }) => material.id, "asc");
  });
}

export type TCompatiblePartMaterial = NonNullable<ReturnType<typeof useQueryCompatiblePartMaterials>["data"]>[number];
