import { useDbClient } from "@tanstack/react-db";
import { useNavigate } from "@tanstack/react-router";
import type { Row } from "@tanstack/react-table";
import { FunnelIcon, PlusIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import machineProductionOrderQueueCollection from "@/collections/machine-production-order-queue";
import productionOrderCollection from "@/collections/production-order";
import ComboboxMachine from "@/components/combobox/machine";
import CogWorking from "@/components/icons/cog-working";
import ShapeIcon from "@/components/icons/shape";
import LayoutBlueprintViewer from "@/components/pdf/layout-blueprint-viewer";
import PopoverPartMaterialFilters from "@/components/popover/part-material-filters";
import type { PublicBaseTableProps, TBaseTableFeatures } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import {
  DEFAULT_DESCRIPTION_COLUMN_SIZE,
  DEFAULT_MACHINE_COLUMN_SIZE,
  createTableColumnHelper,
} from "@/components/table/column-helper";
import { TableCellStatus, TableHeaderStatus } from "@/components/table/table-status";
import TooltipPartReferences from "@/components/tooltip/part-references";
import { Button } from "@/components/ui/button";
import { ButtonCopyLayout } from "@/components/ui/button-copy";
import ButtonLink from "@/components/ui/button-link";
import Header from "@/components/ui/header";
import { ModelActions } from "@/components/ui/model-actions";
import { ResizablePanel, ResizablePanelGroup, ResizablePanelSeparator } from "@/components/ui/resizable";
import { TableCell, TableRow } from "@/components/ui/table";
import { UserMode, useAppContext } from "@/contexts/app-context";
import FormProductionOrder from "@/form/forms/production-order";
import { formatDate, formatPartDimension } from "@/lib/formatters";
import { getNumericPartWidth, isMachineCompatible } from "@/lib/machine";
import {
  getProductionOrderPendingQuantity,
  isProductionFinished,
  PRODUCTION_ORDER_STATUSES,
  getProductionOrderStatusDisplay,
} from "@/lib/production-order";
import { serializeProductionOrder } from "@/lib/serializers";
import {
  BUTTON_UNASSIGN_MACHINE_TEST_ID,
  COMBOBOX_ASSIGN_MACHINE_TEST_ID,
  COMBOBOX_FILTER_MACHINE_TEST_ID,
  TABLE_PRODUCTION_ORDER_TEST_ID,
  getDivAssignedMachineTestId,
} from "@/lib/test-ids";
import { BLUEPRINTS_TITLE } from "@/messages/blueprint";
import {
  ACTIONS_LABEL,
  CLIENT_LABEL,
  DESCRIPTION_LABEL,
  MACHINE_LABEL,
  PART_LABEL,
  PENDING_LABEL,
  REFERENCE_LABEL,
  SIZE_LABEL,
} from "@/messages/common";
import {
  ASSIGN_ANOTHER_MACHINE_LABEL,
  ASSIGN_LABEL,
  ASSIGNED_MACHINE_LABEL,
  getAssignToMachineLabel,
  MACHINE_ASSIGNED_MESSAGE,
  MACHINE_UNASSIGNED_MESSAGE,
  PRODUCED_MACHINE_LABEL,
  PRODUCING_MACHINE_LABEL,
  PRODUCTION_ORDER_DELETE_MESSAGE,
  PRODUCTION_ORDER_DELETE_TITLE,
  PRODUCTION_ORDER_DELETED_MESSAGE,
  PRODUCTION_ORDER_RESTORE_MESSAGE,
  PRODUCTION_ORDER_RESTORE_TITLE,
  PRODUCTION_ORDER_CREATE_TITLE,
  PRODUCTION_ORDER_RESTORED_MESSAGE,
  UNASSIGN_MACHINE_LABEL,
} from "@/messages/production-order";
import { DELIVERY_LABEL } from "@/messages/sell-order";
import type { TProductionOrderTableRow } from "@/queries/production-order";
import {
  DEFAULT_PRODUCTION_ORDER_SORTING,
  getProductionOrderStatus,
  useQueryProductionOrderTable,
} from "@/queries/production-order";
import type { TProductionOrderFilters, TTableProductionOrderState } from "@/schemas/production-order";
import { ProductionOrderStatus } from "@/schemas/production-order";
import { getFilterValue } from "@/schemas/utils";
import trpc from "@/trpc/trpc-client";
import { CellDataType, FormMode, TableMode } from "@/types";

interface TableProductionOrderProps extends PublicBaseTableProps<TProductionOrderTableRow, TTableProductionOrderState> {
  tableMode: TableMode;
}

const DEFAULT_STATE: TTableProductionOrderState = { sorts: DEFAULT_PRODUCTION_ORDER_SORTING };

// The Medida column shows the width and the shape of the Artículo, not the ones of its Materiales
const DIMENSION_FILTER_IDS = {
  width: "partWidth",
  rawMaterialId: "materialRawMaterialId",
  shapeId: "partShapeId",
} satisfies Record<string, TProductionOrderFilters[number]["id"]>;

// Crossing rows on the way to another one would otherwise start and cancel a PDF load per row
const BLUEPRINT_HOVER_DELAY_MS = 100;

const columnHelper = createTableColumnHelper<TProductionOrderTableRow>();

export default function TableProductionOrder({
  tableMode,
  state,
  testId = TABLE_PRODUCTION_ORDER_TEST_ID,
  ...props
}: TableProductionOrderProps) {
  const { isAdmin, userMode, userModeMachine, showToastOnTransaction, showToastOnTRPCMutation } = useAppContext();
  const navigate = useNavigate();
  const dbClient = useDbClient();
  const machineUserMachine = userMode === UserMode.Machine ? userModeMachine : undefined;

  const assignMachine = useCallback(
    (productionOrderId: number, machineId: number) =>
      void showToastOnTransaction({
        transaction: () =>
          dbClient
            .collection(machineProductionOrderQueueCollection)
            .insert(
              { machineId, productionOrderId, timestamp: new Date() },
              { optimistic: import.meta.env.VITE_ENV_NAME !== "test" },
            ),
        onSuccess: {
          title: MACHINE_ASSIGNED_MESSAGE,
        },
      }),
    [dbClient, showToastOnTransaction],
  );
  const [hoveredProductionOrderId, setHoveredProductionOrderId] = useState<number | null>(null);
  const [pinnedProductionOrderId, setPinnedProductionOrderId] = useState<number | null>(null);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(
    () => () => {
      clearTimeout(hoverTimeoutRef.current);
    },
    [],
  );

  const handleOpenEditDialog = useCallback(
    async (productionOrderId: number) => {
      await navigate({
        params: { id: productionOrderId },
        to: "/production-order/$id",
      });
    },
    [navigate],
  );

  const filters = state?.filters ?? props.defaultState?.filters;
  // A status filter keeps the list short enough to show it whole
  const statuses = getFilterValue(filters, "statuses");
  // Completed ones pile up over time, so a list that can include them is paginated
  const isPaginated = (statuses?.length ?? 0) === 0 || statuses?.includes(ProductionOrderStatus.Completed) === true;
  const pagination = isPaginated ? (state?.pagination ?? undefined) : null;

  const {
    data: productionOrders,
    rowCount,
    isLoading: isLoadingProductionOrders,
  } = useQueryProductionOrderTable({
    filters,
    pagination,
    sorts: state?.sorts ?? props.defaultState?.sorts,
  });

  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => getProductionOrderStatus(row), {
        cell: ({ cell }) => <TableCellStatus {...getProductionOrderStatusDisplay(cell.getValue())} />,
        enableColumnFilter: true,
        header: () => (
          <TableHeaderStatus statuses={PRODUCTION_ORDER_STATUSES} getDisplay={getProductionOrderStatusDisplay} />
        ),
        id: "status",
        size: 180,
        meta: { dataType: CellDataType.Enum, enumName: "ProductionOrderStatus", filterFieldName: "statuses" },
      }),
      columnHelper.accessor((productionOrder) => productionOrder.part?.references, {
        cell: ({ row }) => (
          <ButtonCopyLayout value={isAdmin ? row.original.sellOrderLine?.partReference?.reference : undefined}>
            {!row.original.sellOrderLine && <TooltipPartReferences references={row.original.part?.references ?? []} />}
            <ButtonLink
              to="/part/$id"
              params={{ id: String(row.original.part?.id) }}
              disabled={row.original.part?.id === undefined}
              target="_blank"
            >
              {row.original.sellOrderLine?.partReference?.reference ?? PART_LABEL}
            </ButtonLink>
          </ButtonCopyLayout>
        ),
        size: 280,
        enableColumnFilter: true,
        header: REFERENCE_LABEL,
        id: "partReference",
        meta: { dataType: CellDataType.String },
      }),
      columnHelper.accessor((productionOrder) => productionOrder.part?.description, {
        enableColumnFilter: true,
        enableResizing: true,
        header: DESCRIPTION_LABEL,
        meta: { dataType: CellDataType.String, filterFieldName: "partDescription" },
        size: DEFAULT_DESCRIPTION_COLUMN_SIZE,
      }),
      columnHelper.accessor((row) => row.sellOrderLine?.sellOrder?.client?.name ?? "", {
        enableColumnFilter: true,
        enableResizing: true,
        header: CLIENT_LABEL,
        id: "clientName",
        meta: { dataType: CellDataType.String, filterFieldName: "clientName" },
        size: 200,
      }),
      columnHelper.accessor((row) => formatPartDimension(row.part), {
        cell: (info) => (
          <span className="inline-flex items-center gap-1">
            <ShapeIcon shapeName={info.row.original.part?.shape?.name} />
            {info.getValue()}
          </span>
        ),
        enableColumnFilter: true,
        enableSorting: true,
        header: SIZE_LABEL,
        id: "dimension",
        meta: {
          dataType: CellDataType.String,
          renderFilter: ({ getFilterValue, setFilterValues }) => (
            <PopoverPartMaterialFilters
              getFilterValue={getFilterValue}
              setFilterValues={setFilterValues}
              filterIds={DIMENSION_FILTER_IDS}
            />
          ),
        },
      }),
      columnHelper.accessor((row) => getProductionOrderPendingQuantity(row.quantity, row.producedQuantity), {
        header: PENDING_LABEL,
        id: "pendingQuantity",
        meta: { dataType: CellDataType.Number },
      }),
      columnHelper.accessor((row) => row.sellOrderLine?.requestedDeliveryDate ?? "", {
        cell: (info) => formatDate(info.getValue()),
        enableSorting: true,
        header: DELIVERY_LABEL,
        id: "requestedDeliveryDate",
        meta: { dataType: CellDataType.Date, filterFieldName: "requestedDeliveryDate" },
      }),
      columnHelper.accessor("assignedMachines", {
        cell: ({ row }) => {
          const status = getProductionOrderStatus(row.original);
          return (
            <div className="flex flex-row gap-2">
              {isProductionFinished(status) ? (
                <div className="flex w-full flex-col gap-1">
                  {[...new Map(row.original.producedMachines.map((machine) => [machine.id, machine])).values()].map(
                    (machine) => (
                      <Button key={machine.id} disabled clickable={false} title={PRODUCED_MACHINE_LABEL}>
                        {machine.name}
                      </Button>
                    ),
                  )}
                </div>
              ) : (
                <>
                  {tableMode === TableMode.Editable &&
                    [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction].includes(status) && (
                      <>
                        {machineUserMachine !== undefined &&
                          row.original.assignedMachines.length === 0 &&
                          isMachineCompatible(machineUserMachine, getNumericPartWidth(row.original.part?.width)) && (
                            <Button
                              variant="success"
                              size="icon"
                              className="shrink-0"
                              title={getAssignToMachineLabel(machineUserMachine.name)}
                              onClick={() => assignMachine(row.original.id, machineUserMachine.id)}
                            >
                              <PlusIcon />
                            </Button>
                          )}
                        <ComboboxMachine
                          testId={COMBOBOX_ASSIGN_MACHINE_TEST_ID}
                          onValueChange={(machine) => {
                            if (machine) {
                              assignMachine(row.original.id, machine.id);
                            }
                          }}
                          excludeItemIds={row.original.assignedMachines.map((machine) => machine.id)}
                          partWidth={row.original.part?.width ?? null}
                          placeholder={row.original.assignedMachines.length === 0 ? ASSIGN_LABEL : ""}
                          className={row.original.assignedMachines.length === 0 ? "w-full" : "w-auto"}
                          triggerProps={{
                            size: row.original.assignedMachines.length === 0 ? undefined : "icon",
                            title:
                              row.original.assignedMachines.length === 0 ? undefined : ASSIGN_ANOTHER_MACHINE_LABEL,
                            variant: "success",
                          }}
                        />
                      </>
                    )}
                  {row.original.assignedMachines.length > 0 && (
                    <div className="flex w-full flex-col gap-1">
                      {row.original.assignedMachines.map((machine, index) => (
                        <div
                          key={index}
                          data-testid={getDivAssignedMachineTestId(machine.id)}
                          className="flex flex-row gap-1"
                        >
                          <Button
                            className="grow"
                            disabled
                            clickable={false}
                            title={
                              machine.activeProductionOrderId === row.original.id
                                ? PRODUCING_MACHINE_LABEL
                                : ASSIGNED_MACHINE_LABEL
                            }
                          >
                            {machine.activeProductionOrderId === row.original.id && <CogWorking />}
                            {machine.name}
                          </Button>
                          {tableMode === TableMode.Editable &&
                            [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction].includes(status) &&
                            machine.activeProductionOrderId !== row.original.id && (
                              <Button
                                testId={BUTTON_UNASSIGN_MACHINE_TEST_ID}
                                variant="destructive"
                                size="icon"
                                title={UNASSIGN_MACHINE_LABEL}
                                onClick={async () => {
                                  void showToastOnTRPCMutation({
                                    mutation: trpc.machineProductionOrderQueue.delete.mutate({
                                      machineId: machine.id,
                                      productionOrderId: row.original.id,
                                    }),
                                    onSuccess: {
                                      title: MACHINE_UNASSIGNED_MESSAGE,
                                    },
                                  });
                                }}
                              >
                                <XIcon />
                              </Button>
                            )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        },
        header: MACHINE_LABEL,
        id: "machineId",
        enableColumnFilter: true,
        size: DEFAULT_MACHINE_COLUMN_SIZE + 50,
        meta: {
          dataType: CellDataType.Combobox,
          renderFilter: ({ value, onChange }) => (
            <ComboboxMachine
              testId={COMBOBOX_FILTER_MACHINE_TEST_ID}
              activeItemId={value}
              onValueChange={(machine) => onChange(machine?.id ?? null)}
              placeholder={<FunnelIcon />}
              showChevron={false}
              nullable
              triggerProps={{ variant: "secondary" }}
              className="w-fit"
            />
          ),
          filterFieldName: "assignedMachineId",
        },
      }),
      columnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            {...(tableMode === TableMode.Editable
              ? {
                  ...(getProductionOrderStatus(row.original) !== ProductionOrderStatus.Deleted && {
                    deleteButton: {
                      dialogTitle: PRODUCTION_ORDER_DELETE_TITLE,
                      dialogDescription: PRODUCTION_ORDER_DELETE_MESSAGE,
                      serializedModel: serializeProductionOrder(row.original),
                      onConfirm: () =>
                        void showToastOnTransaction({
                          transaction: () =>
                            dbClient.collection(productionOrderCollection).delete(row.original.id, {
                              optimistic: import.meta.env.VITE_ENV_NAME !== "test",
                            }),
                          onSuccess: {
                            title: PRODUCTION_ORDER_DELETED_MESSAGE,
                          },
                        }),
                    },
                  }),
                  // Only an Orden de producción deleted on its own can be restored, the ones deleted along with
                  // their Pedido de venta or Línea come back when those are restored
                  ...(row.original.deletedAt !== null && {
                    restoreButton: {
                      dialogTitle: PRODUCTION_ORDER_RESTORE_TITLE,
                      dialogDescription: PRODUCTION_ORDER_RESTORE_MESSAGE,
                      serializedModel: serializeProductionOrder(row.original),
                      onConfirm: () =>
                        void showToastOnTRPCMutation({
                          mutation: trpc.productionOrder.restore.mutate({ id: row.original.id }),
                          onSuccess: { title: PRODUCTION_ORDER_RESTORED_MESSAGE },
                        }),
                    },
                  }),
                  onEdit: async () => handleOpenEditDialog(row.original.id),
                }
              : {})}
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
      }),
    ],
    [
      tableMode,
      isAdmin,
      machineUserMachine,
      handleOpenEditDialog,
      assignMachine,
      dbClient,
      showToastOnTransaction,
      showToastOnTRPCMutation,
    ],
  );

  const shownProductionOrderId = pinnedProductionOrderId ?? hoveredProductionOrderId;
  const shownProductionOrder = productionOrders.find(
    (productionOrder) => productionOrder.id === shownProductionOrderId,
  );

  return (
    <ResizablePanelGroup orientation="horizontal" className="h-auto grow">
      <ResizablePanel defaultSize="75" className="flex min-w-0 flex-col">
        <BaseTable
          defaultState={DEFAULT_STATE}
          testId={testId}
          state={{ ...state, pagination }}
          tableMode={tableMode}
          columns={columns}
          rows={productionOrders}
          rowCount={rowCount}
          virtualized={pagination === null}
          isLoading={props.isLoading === true || isLoadingProductionOrders}
          renderSubRows={ProductionOrderSubRow}
          getRowVariant={(row) => (row.urgent ? "urgent" : undefined)}
          onRowHover={(row) => {
            clearTimeout(hoverTimeoutRef.current);
            if (row && pinnedProductionOrderId === null) {
              hoverTimeoutRef.current = setTimeout(() => setHoveredProductionOrderId(row.id), BLUEPRINT_HOVER_DELAY_MS);
            }
          }}
          onRowClick={(row) => {
            clearTimeout(hoverTimeoutRef.current);
            setHoveredProductionOrderId(row.id);
            setPinnedProductionOrderId(pinnedProductionOrderId === row.id ? null : row.id);
          }}
          isRowSelected={(row) => row.id === pinnedProductionOrderId}
          headerEndContent={
            isAdmin && (
              <ButtonLink variant="success" to="/create-production-order">
                <PlusIcon /> {PRODUCTION_ORDER_CREATE_TITLE}
              </ButtonLink>
            )
          }
          title={({ rowCount }) => <>{rowCount} Órdenes de producción</>}
          {...props}
        />
      </ResizablePanel>
      <ResizablePanelSeparator />
      <ResizablePanel defaultSize="25" className="flex min-h-0 min-w-0 flex-col gap-3">
        <Header>{BLUEPRINTS_TITLE}</Header>
        <LayoutBlueprintViewer
          blueprints={shownProductionOrder?.part?.blueprints}
          stackedFiles
          layoutClassName="grow basis-0"
          pdfViewerClassName="grow w-full"
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

interface ProductionOrderSubRowProps {
  row: Row<TBaseTableFeatures, TProductionOrderTableRow>;
}

function ProductionOrderSubRow({ row }: ProductionOrderSubRowProps) {
  return (
    <TableRow testId={String(row.original.id)} variant="subrow" rowType="subrow">
      <TableCell colSpan={row.getAllCells().length} className="p-4">
        <FormProductionOrder
          key={JSON.stringify(row.original)}
          showBlueprints={false}
          alignStart
          requestedFormMode={FormMode.ReadOnly}
          productionOrderId={row.original.id}
        />
      </TableCell>
    </TableRow>
  );
}
