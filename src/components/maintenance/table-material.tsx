import { useDbClient } from "@tanstack/react-db";
import { FunnelIcon, PackageIcon, PlusIcon } from "lucide-react";
import { useMemo, useState, type ComponentProps } from "react";

import materialCollection from "@/collections/material";
import ComboboxRawMaterial from "@/components/combobox/raw-material";
import ComboboxShape from "@/components/combobox/shape";
import DialogCreateMaterial from "@/components/dialog/create-material";
import DialogMaterialLots from "@/components/dialog/material-lots";
import ShapeIcon from "@/components/icons/shape";
import PopoverDeletedFilter from "@/components/popover/deleted-filter";
import type { PublicBaseTableProps } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import { createTableColumnHelper } from "@/components/table/column-helper";
import { MaterialCertificateLink } from "@/components/table/material-lot-movements";
import TooltipInactiveMaterial from "@/components/tooltip/inactive-material";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import ButtonLink from "@/components/ui/button-link";
import { ModelActions } from "@/components/ui/model-actions";
import NumberInput from "@/components/ui/number-input";
import { useAppContext } from "@/contexts/app-context";
import { formatMaterial, formatMaterialLotStock } from "@/lib/formatters";
import { serializeMaterial } from "@/lib/serializers";
import {
  BUTTON_MATERIAL_LOTS_TEST_ID,
  COMBOBOX_FILTER_RAW_MATERIAL_TEST_ID,
  COMBOBOX_FILTER_SHAPE_TEST_ID,
  INPUT_FILTER_WIDTH_TEST_ID,
  TABLE_MATERIAL_TEST_ID,
  getMaterialLotStockTestId,
} from "@/lib/test-ids";
import { ACTIONS_LABEL, SEARCH_PLACEHOLDER, SHAPE_LABEL, SIZE_LABEL } from "@/messages/common";
import {
  MATERIAL_DELETE_MESSAGE,
  MATERIAL_DELETE_TITLE,
  MATERIAL_DELETED_MESSAGE,
  MATERIAL_RESTORE_MESSAGE,
  MATERIAL_RESTORE_TITLE,
  MATERIAL_RESTORED_MESSAGE,
  RAW_MATERIAL_LABEL,
  MATERIAL_CREATE_TITLE,
  SHOW_DELETED_MATERIALS_LABEL,
} from "@/messages/material";
import { MATERIAL_LOTS_TITLE } from "@/messages/material-lot";
import { STOCK_LABEL } from "@/messages/part";
import { useQueryMaterials, type TQueryMaterial } from "@/queries/material";
import { useQueryMaterialLots } from "@/queries/material-lot";
import type { TTableMaterialState } from "@/schemas/material";
import trpc from "@/trpc/trpc-client";
import { CellDataType } from "@/types";

interface TableMaintenanceMaterialProps extends PublicBaseTableProps<TQueryMaterial, TTableMaterialState> {
  createMaterial?: boolean;
}

const columnHelper = createTableColumnHelper<TQueryMaterial>();

function MaterialStock({ materialId }: { materialId: number }) {
  const { data: materialLots } = useQueryMaterialLots({ materialIds: [materialId] });

  return (
    <div className="flex flex-col gap-1">
      {materialLots
        .filter((materialLot) => materialLot.remaining > 0)
        .map((materialLot) => (
          <div
            key={materialLot.id}
            data-testid={getMaterialLotStockTestId(materialLot.id)}
            className="flex items-center gap-1"
          >
            <Badge>{formatMaterialLotStock(materialLot)}</Badge>
            <MaterialCertificateLink materialLot={materialLot} />
          </div>
        ))}
    </div>
  );
}

export default function TableMaintenanceMaterial({ createMaterial, ...props }: TableMaintenanceMaterialProps) {
  const dbClient = useDbClient();
  const { showToastOnTransaction, showToastOnTRPCMutation } = useAppContext();
  const [lotsMaterial, setLotsMaterial] = useState<ComponentProps<typeof DialogMaterialLots>["material"]>(undefined);

  const { data: materials, isLoading: isLoadingMaterials } = useQueryMaterials({
    filters: props.state?.filters,
    sorts: props.state?.sorts,
  });

  const columns = useMemo(
    () => [
      columnHelper.accessor((material) => material.shape?.name, {
        enableColumnFilter: true,
        header: SHAPE_LABEL,
        id: "shape",
        meta: {
          dataType: CellDataType.Combobox,
          renderFilter: ({ value, onChange }) => (
            <ComboboxShape
              testId={COMBOBOX_FILTER_SHAPE_TEST_ID}
              activeItemId={value}
              onValueChange={(shape) => onChange(shape?.id ?? null)}
              placeholder={<FunnelIcon />}
              showChevron={false}
              nullable
              triggerProps={{ variant: "secondary" }}
              className="w-fit"
            />
          ),
          filterFieldName: "shapeId",
        },
      }),
      columnHelper.accessor("width", {
        cell: (info) => (
          <span className="inline-flex items-center gap-1">
            <ShapeIcon shapeName={info.row.original.shape?.name} />
            {info.getValue()}
          </span>
        ),
        enableColumnFilter: true,
        header: SIZE_LABEL,
        meta: {
          dataType: CellDataType.Number,
          // The generic number filter emits an integer, but the width is a decimal kept as a string
          renderFilter: ({ getFilterValue, setFilterValues }) => {
            const width = getFilterValue("width");
            return (
              <NumberInput
                testId={INPUT_FILTER_WIDTH_TEST_ID}
                value={typeof width === "string" ? width : null}
                onValueChange={(value) => setFilterValues({ width: value })}
                decimalScale={1}
                placeholder={SEARCH_PLACEHOLDER}
                className="w-full"
              />
            );
          },
        },
      }),
      columnHelper.accessor((material) => material.rawMaterial?.name, {
        cell: ({ row }) => (
          <TooltipInactiveMaterial material={row.original}>{row.original.rawMaterial?.name}</TooltipInactiveMaterial>
        ),
        enableColumnFilter: true,
        header: RAW_MATERIAL_LABEL,
        id: "rawMaterial",
        meta: {
          dataType: CellDataType.Combobox,
          renderFilter: ({ value, onChange }) => (
            <ComboboxRawMaterial
              testId={COMBOBOX_FILTER_RAW_MATERIAL_TEST_ID}
              activeItemId={value}
              onValueChange={(rawMaterial) => onChange(rawMaterial?.id ?? null)}
              placeholder={<FunnelIcon />}
              showChevron={false}
              nullable
              triggerProps={{ variant: "secondary" }}
              className="w-fit"
            />
          ),
          filterFieldName: "rawMaterialId",
        },
      }),
      columnHelper.display({
        cell: ({ row }) => <MaterialStock materialId={row.original.id} />,
        header: STOCK_LABEL,
        id: "stock",
      }),
      columnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            disabled={props.isLoading === true || isLoadingMaterials}
            extraComponentsStart={
              <Button
                testId={BUTTON_MATERIAL_LOTS_TEST_ID}
                size="icon"
                variant="secondary"
                title={MATERIAL_LOTS_TITLE}
                onClick={() =>
                  setLotsMaterial({
                    id: row.original.id,
                    name: formatMaterial({
                      rawMaterialName: row.original.rawMaterial?.name,
                      width: row.original.width,
                    }),
                    shapeName: row.original.shape?.name,
                    deletedAt: row.original.deletedAt,
                    rawMaterial: row.original.rawMaterial,
                  })
                }
              >
                <PackageIcon />
              </Button>
            }
            {...(row.original.deletedAt === null
              ? {
                  deleteButton: {
                    dialogTitle: MATERIAL_DELETE_TITLE,
                    dialogDescription: MATERIAL_DELETE_MESSAGE,
                    serializedModel: serializeMaterial(row.original),
                    onConfirm: async () =>
                      showToastOnTransaction({
                        transaction: () =>
                          dbClient.collection(materialCollection).delete(row.original.id, {
                            optimistic: import.meta.env.VITE_ENV_NAME !== "test",
                          }),
                        onSuccess: { title: MATERIAL_DELETED_MESSAGE },
                      }),
                  },
                }
              : {
                  restoreButton: {
                    disabled:
                      props.isLoading === true || isLoadingMaterials || row.original.rawMaterial?.deletedAt != null,
                    dialogTitle: MATERIAL_RESTORE_TITLE,
                    dialogDescription: MATERIAL_RESTORE_MESSAGE,
                    serializedModel: serializeMaterial(row.original),
                    onConfirm: async () =>
                      showToastOnTRPCMutation({
                        mutation: trpc.material.restore.mutate({ id: row.original.id }),
                        onSuccess: { title: MATERIAL_RESTORED_MESSAGE },
                      }),
                  },
                })}
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
      }),
    ],
    [props.isLoading, isLoadingMaterials, dbClient, showToastOnTransaction, showToastOnTRPCMutation],
  );

  return (
    <>
      <BaseTable
        testId={TABLE_MATERIAL_TEST_ID}
        columns={columns}
        rows={materials}
        isLoading={props.isLoading === true || isLoadingMaterials}
        customFiltersComponent={
          <PopoverDeletedFilter
            label={SHOW_DELETED_MATERIALS_LABEL}
            filters={props.state?.filters}
            tableName={TABLE_MATERIAL_TEST_ID}
            defaultState={props.defaultState}
            onStateChange={props.onStateChange}
          />
        }
        headerEndContent={
          <ButtonLink variant="success" to="." search={(prev) => ({ ...prev, createMaterial: true })}>
            <PlusIcon /> {MATERIAL_CREATE_TITLE}
          </ButtonLink>
        }
        {...props}
      />
      <DialogCreateMaterial open={createMaterial === true} />
      <DialogMaterialLots material={lotsMaterial} onClose={() => setLotsMaterial(undefined)} />
    </>
  );
}
