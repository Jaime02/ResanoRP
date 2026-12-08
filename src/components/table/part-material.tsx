import { useDbClient } from "@tanstack/react-db";
import { FunnelIcon } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import partMaterialCollection, { getPartMaterialKey } from "@/collections/part-material";
import ComboboxRawMaterial from "@/components/combobox/raw-material";
import BaseTable from "@/components/table/base-table";
import ButtonDeleteModel from "@/components/table/button-delete-model";
import { createTableColumnHelper } from "@/components/table/column-helper";
import { renderShapeFilter, renderWidthFilter } from "@/components/table/material-filters";
import TooltipInactiveMaterial from "@/components/tooltip/inactive-material";
import TooltipWarning from "@/components/tooltip/warning";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ModelActions } from "@/components/ui/model-actions";
import { Separator } from "@/components/ui/separator";
import { useAppContext } from "@/contexts/app-context";
import FieldLayoutContainer from "@/form/components/field-layout-container";
import { formatMillimeters } from "@/lib/formatters";
import { serializeMaterial } from "@/lib/serializers";
import {
  CHECKBOX_ONLY_COMPATIBLE_MATERIALS_TEST_ID,
  COMBOBOX_RAW_MATERIAL_TEST_ID,
  TABLE_COMPATIBLE_PART_MATERIALS_TEST_ID,
  TABLE_PART_MATERIALS_TEST_ID,
  TOOLTIP_UNFIT_MATERIAL_TEST_ID,
} from "@/lib/test-ids";
import { ACTIONS_LABEL, MATERIAL_LABEL, SHAPE_LABEL, SIZE_LABEL } from "@/messages/common";
import { MATERIAL_DELETE_TITLE, MATERIAL_DELETED_MESSAGE, MATERIALS_LABEL } from "@/messages/material";
import {
  NO_COMPATIBLE_MATERIALS_MESSAGE,
  NO_MATERIALS_MESSAGE,
  ONLY_COMPATIBLE_MATERIALS_LABEL,
  PART_ADD_MATERIAL_TITLE,
  PART_MATERIAL_ASSIGNED_MESSAGE,
  PART_MATERIAL_DELETE_MESSAGE,
  PART_MATERIAL_OTHER_SHAPE_MESSAGE,
  PART_MATERIAL_SMALLER_MESSAGE,
  PART_NO_MATERIALS_MESSAGE,
  PART_SELECT_SHAPE_AND_SIZE_MESSAGE,
} from "@/messages/part";
import type { TPartForm } from "@/queries/part";
import type { TCompatiblePartMaterial } from "@/queries/part-material";
import { useQueryCompatiblePartMaterials } from "@/queries/part-material";
import type { TTableState } from "@/schemas";
import { CellDataType, TableMode } from "@/types";
import { COMPATIBLE_MATERIALS_PAGE_SIZE } from "@/types/material";

interface PartMaterialsTableProps {
  tableMode: TableMode;
  className?: string;
  part?: TPartForm;
  width?: string | null;
  shapeId?: number | null;
  skipQueries?: boolean;
  materials?: Array<TCompatiblePartMaterial>;
  onMaterialsChange?: (materials: Array<TCompatiblePartMaterial>) => void;
}

const COMPATIBLE_MATERIALS_INITIAL_STATE: TTableState = { pagination: { pageSize: COMPATIBLE_MATERIALS_PAGE_SIZE } };

const partMaterialColumnHelper = createTableColumnHelper<TPartForm["materials"][number] | TCompatiblePartMaterial>();
const compatibleMaterialColumnHelper = createTableColumnHelper<TCompatiblePartMaterial>();

export default function PartMaterialsTable({
  tableMode,
  className,
  part,
  width,
  shapeId,
  skipQueries = false,
  materials,
  onMaterialsChange,
}: PartMaterialsTableProps) {
  const dbClient = useDbClient();
  const { showToastOnTransaction } = useAppContext();

  const [selectedRawMaterialId, setSelectedRawMaterialId] = useState<number | undefined>(undefined);
  const [onlyCompatible, setOnlyCompatible] = useState(true);
  const [compatibleMaterialsState, setCompatibleMaterialsState] = useState<TTableState | undefined>(
    COMPATIBLE_MATERIALS_INITIAL_STATE,
  );
  const getCompatibleMaterialsFilter = (id: string) =>
    compatibleMaterialsState?.filters?.find((filter) => filter.id === id)?.value;
  const selectedShapeId = getCompatibleMaterialsFilter("shapeId");
  const selectedWidth = getCompatibleMaterialsFilter("width");

  const isEditable = tableMode === TableMode.Editable;
  const partMaterials = onMaterialsChange ? materials : part?.materials;

  const { data: compatibleMaterials, isLoading: isLoadingCompatibleMaterials } = useQueryCompatiblePartMaterials({
    shapeId,
    width,
    selectedRawMaterialId,
    onlyCompatible,
    selectedShapeId: typeof selectedShapeId === "number" ? selectedShapeId : undefined,
    selectedWidth: typeof selectedWidth === "string" ? selectedWidth : null,
    assignedMaterialIds: partMaterials?.map((material) => material.id),
    skip: skipQueries,
  });

  const setSelectedRawMaterial = useCallback((rawMaterialId: number | undefined) => {
    setSelectedRawMaterialId(rawMaterialId);
    setCompatibleMaterialsState((state) => ({ ...state, pagination: COMPATIBLE_MATERIALS_INITIAL_STATE.pagination }));
  }, []);

  const toggleOnlyCompatible = useCallback(() => {
    setOnlyCompatible(!onlyCompatible);
    // Also clears the Forma and Medida filters, which are hidden while only the compatible ones show
    setCompatibleMaterialsState(COMPATIBLE_MATERIALS_INITIAL_STATE);
  }, [onlyCompatible]);

  const partMaterialsColumns = useMemo(
    () => [
      partMaterialColumnHelper.display({
        cell: ({ row }) => (
          <TooltipInactiveMaterial material={row.original}>{row.original.rawMaterial?.name}</TooltipInactiveMaterial>
        ),
        header: MATERIAL_LABEL,
        id: "rawMaterial",
        meta: { cellClassName: "font-medium" },
      }),
      partMaterialColumnHelper.display({
        cell: ({ row }) => (
          <TooltipWarning
            testId={TOOLTIP_UNFIT_MATERIAL_TEST_ID}
            message={shapeId != null && row.original.shapeId !== shapeId ? PART_MATERIAL_OTHER_SHAPE_MESSAGE : null}
          >
            {row.original.shape?.name}
          </TooltipWarning>
        ),
        header: SHAPE_LABEL,
        id: "shape",
      }),
      partMaterialColumnHelper.display({
        cell: ({ row }) => (
          <TooltipWarning
            testId={TOOLTIP_UNFIT_MATERIAL_TEST_ID}
            message={width != null && Number(row.original.width) < Number(width) ? PART_MATERIAL_SMALLER_MESSAGE : null}
          >
            {formatMillimeters(row.original.width)}
          </TooltipWarning>
        ),
        header: SIZE_LABEL,
        id: "width",
      }),
      ...(isEditable
        ? [
            partMaterialColumnHelper.display({
              cell: ({ row }) => (
                <ButtonDeleteModel
                  dialogTitle={MATERIAL_DELETE_TITLE}
                  dialogDescription={PART_MATERIAL_DELETE_MESSAGE}
                  serializedModel={serializeMaterial(row.original)}
                  onConfirm={async () => {
                    if (onMaterialsChange) {
                      onMaterialsChange((materials ?? []).filter((material) => material.id !== row.original.id));
                    } else if (part) {
                      await showToastOnTransaction({
                        transaction: () =>
                          dbClient
                            .collection(partMaterialCollection)
                            .delete(getPartMaterialKey({ partId: part.id, materialId: row.original.id }), {
                              optimistic: import.meta.env.VITE_ENV_NAME !== "test",
                            }),
                        onSuccess: {
                          title: MATERIAL_DELETED_MESSAGE,
                        },
                      });
                    }
                  }}
                />
              ),
              header: ACTIONS_LABEL,
              id: "actions",
              meta: { cellClassName: "text-center" },
            }),
          ]
        : []),
    ],
    [isEditable, part, materials, onMaterialsChange, shapeId, width, dbClient, showToastOnTransaction],
  );

  const compatibleMaterialsColumns = useMemo(
    () => [
      compatibleMaterialColumnHelper.display({
        cell: ({ row }) => row.original.rawMaterial?.name,
        header: () => (
          <div className="flex flex-row items-center gap-2">
            {MATERIAL_LABEL}
            <ComboboxRawMaterial
              testId={COMBOBOX_RAW_MATERIAL_TEST_ID}
              activeItemId={selectedRawMaterialId}
              onValueChange={(value) => {
                setSelectedRawMaterial(value?.id);
              }}
              className="w-fit"
              placeholder={<FunnelIcon />}
            />
          </div>
        ),
        id: "rawMaterial",
      }),
      // Filters kept in the table state and drawn by renderFilter, as a header that reads them would remount its input on every keystroke
      compatibleMaterialColumnHelper.accessor((material) => material.shape?.name, {
        enableColumnFilter: !onlyCompatible,
        header: SHAPE_LABEL,
        id: "shape",
        meta: {
          dataType: CellDataType.Combobox,
          filterFieldName: "shapeId",
          renderFilter: renderShapeFilter,
        },
      }),
      compatibleMaterialColumnHelper.accessor("width", {
        cell: (info) => formatMillimeters(info.getValue()),
        enableColumnFilter: !onlyCompatible,
        header: SIZE_LABEL,
        meta: {
          dataType: CellDataType.Number,
          renderFilter: renderWidthFilter,
        },
      }),
      compatibleMaterialColumnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            successTitle={PART_ADD_MATERIAL_TITLE}
            onSuccess={async () => {
              if (onMaterialsChange) {
                onMaterialsChange([...(materials ?? []), row.original]);
              } else if (part) {
                await showToastOnTransaction({
                  transaction: () =>
                    dbClient.collection(partMaterialCollection).insert(
                      {
                        materialId: row.original.id,
                        partId: part.id,
                      },
                      { optimistic: import.meta.env.VITE_ENV_NAME !== "test" },
                    ),
                  onSuccess: {
                    title: PART_MATERIAL_ASSIGNED_MESSAGE,
                  },
                });
              }
            }}
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
        meta: { cellClassName: "text-center" },
      }),
    ],
    [
      selectedRawMaterialId,
      setSelectedRawMaterial,
      onlyCompatible,
      part,
      materials,
      onMaterialsChange,
      dbClient,
      showToastOnTransaction,
    ],
  );

  return (
    <Card className={className}>
      <BaseTable
        testId={TABLE_PART_MATERIALS_TEST_ID}
        title={MATERIALS_LABEL}
        className="self-center"
        columns={partMaterialsColumns}
        rows={partMaterials}
        isLoading={partMaterials === undefined || isLoadingCompatibleMaterials || skipQueries}
        skeletonRowsCount={1}
        noDataMessage={PART_NO_MATERIALS_MESSAGE}
        state={{ pagination: null }}
      />
      {isEditable && (
        <>
          <Separator className="my-2" />
          <BaseTable
            testId={TABLE_COMPATIBLE_PART_MATERIALS_TEST_ID}
            title={PART_ADD_MATERIAL_TITLE}
            headerEndContent={
              <FieldLayoutContainer className="flex-row items-center gap-2">
                <Checkbox
                  id={CHECKBOX_ONLY_COMPATIBLE_MATERIALS_TEST_ID}
                  testId={CHECKBOX_ONLY_COMPATIBLE_MATERIALS_TEST_ID}
                  checked={onlyCompatible}
                  onCheckedChange={toggleOnlyCompatible}
                />
                <Label className="cursor-pointer" onClick={toggleOnlyCompatible}>
                  {ONLY_COMPATIBLE_MATERIALS_LABEL}
                </Label>
              </FieldLayoutContainer>
            }
            columns={compatibleMaterialsColumns}
            rows={compatibleMaterials}
            isLoading={isLoadingCompatibleMaterials || compatibleMaterials === undefined}
            noDataMessage={
              !onlyCompatible
                ? NO_MATERIALS_MESSAGE
                : width == null || shapeId == null
                  ? PART_SELECT_SHAPE_AND_SIZE_MESSAGE
                  : NO_COMPATIBLE_MATERIALS_MESSAGE
            }
            state={compatibleMaterialsState}
            onStateChange={setCompatibleMaterialsState}
          />
        </>
      )}
    </Card>
  );
}
