import { useDbClient } from "@tanstack/react-db";
import { useNavigate } from "@tanstack/react-router";
import type { Row } from "@tanstack/react-table";
import { PlusIcon } from "lucide-react";
import { useCallback, useMemo } from "react";

import sellOrderCollection from "@/collections/sell-order";
import DialogSellOrderFile from "@/components/dialog/sell-order-file";
import PopoverPartPickerFilter from "@/components/popover/part-picker-filter";
import type { PublicBaseTableProps, TBaseTableFeatures } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import {
  DEFAULT_CLIENT_COLUMN_SIZE,
  DEFAULT_REFERENCE_COLUMN_SIZE,
  DEFAULT_STATUS_FILTER_COLUMN_SIZE,
  THREE_BUTTONS_ACTIONS_COLUMN_SIZE,
  createTableColumnHelper,
} from "@/components/table/column-helper";
import { TableCellClientName } from "@/components/table/table-cell-client-name";
import { TableCellStatus, TableHeaderStatus } from "@/components/table/table-status";
import ButtonLink from "@/components/ui/button-link";
import { ModelActions } from "@/components/ui/model-actions";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAppContext } from "@/contexts/app-context";
import FormSellOrder from "@/form/forms/sell-order";
import { getSellOrderStatus, type TSellOrderForm } from "@/form/hooks/use-sell-order";
import { formatDate } from "@/lib/formatters";
import type { TPreloadedRowCount } from "@/lib/preload-live-queries";
import { SELL_ORDER_STATUSES, getSellOrderStatusDisplay } from "@/lib/sell-order";
import { serializeSellOrder } from "@/lib/serializers";
import { POPOVER_SELL_ORDER_FILTERS_TEST_ID, TABLE_SELL_ORDER_TEST_ID } from "@/lib/test-ids";
import { ACTIONS_LABEL, CLIENT_LABEL, DATE_LABEL, NUMBER_LABEL } from "@/messages/common";
import {
  CLIENT_REFERENCE_COLUMN_LABEL,
  SELL_ORDER_DELETE_MESSAGE,
  SELL_ORDER_DELETE_TITLE,
  SELL_ORDER_DELETED_MESSAGE,
  SELL_ORDER_LINES_LABEL,
  SELL_ORDER_RESTORE_MESSAGE,
  SELL_ORDER_RESTORE_TITLE,
  SELL_ORDER_CREATE_TITLE,
  SELL_ORDER_RESTORED_MESSAGE,
} from "@/messages/sell-order";
import { DEFAULT_SELL_ORDER_TABLE_SORTING, useQuerySellOrders } from "@/queries/sell-order";
import type { TTableSellOrderState } from "@/schemas/sell-order";
import trpc from "@/trpc/trpc-client";
import { CellDataType, FormMode } from "@/types";

type TableSellOrderProps = PublicBaseTableProps<TSellOrderForm, TTableSellOrderState> & {
  preloadedRowCount?: TPreloadedRowCount;
};

const DEFAULT_STATE: TTableSellOrderState = { sorts: DEFAULT_SELL_ORDER_TABLE_SORTING };

const columnHelper = createTableColumnHelper<TSellOrderForm>();

export default function TableSellOrder({
  testId = TABLE_SELL_ORDER_TEST_ID,
  state,
  preloadedRowCount,
  ...props
}: TableSellOrderProps) {
  const { isAdmin, showToastOnTransaction, showToastOnTRPCMutation } = useAppContext();
  const navigate = useNavigate();
  const dbClient = useDbClient();

  const onEdit = useCallback(
    async (sellOrderId: number) => {
      await navigate({
        params: { id: sellOrderId },
        to: "/sell-order/$id",
      });
    },
    [navigate],
  );

  const {
    data: sellOrders,
    isLoading: isLoadingSellOrders,
    rowCount,
  } = useQuerySellOrders(
    {
      filters: state?.filters ?? DEFAULT_STATE.filters,
      sorts: state?.sorts ?? DEFAULT_STATE.sorts,
      pagination: state?.pagination,
    },
    preloadedRowCount,
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor("id", {
        enableColumnFilter: true,
        enableSorting: true,
        header: NUMBER_LABEL,
        meta: { dataType: CellDataType.Number },
      }),
      columnHelper.accessor((sellOrder) => getSellOrderStatus(sellOrder), {
        cell: ({ cell }) => <TableCellStatus {...getSellOrderStatusDisplay(cell.getValue())} />,
        enableColumnFilter: true,
        header: () => <TableHeaderStatus statuses={SELL_ORDER_STATUSES} getDisplay={getSellOrderStatusDisplay} />,
        id: "status",
        size: DEFAULT_STATUS_FILTER_COLUMN_SIZE,
        meta: { dataType: CellDataType.Enum, enumName: "SellOrderStatus", filterFieldName: "statuses" },
      }),
      columnHelper.accessor((sellOrder) => sellOrder.receptionDate, {
        cell: (info) => formatDate(info.getValue()),
        enableColumnFilter: true,
        enableSorting: true,
        header: DATE_LABEL,
        id: "receptionDate",
        meta: { dataType: CellDataType.Date },
      }),
      columnHelper.accessor((sellOrder) => sellOrder.client?.name, {
        cell: ({ row }) => <TableCellClientName client={row.original.client} />,
        enableColumnFilter: true,
        enableResizing: true,
        enableSorting: true,
        header: CLIENT_LABEL,
        id: "clientName",
        meta: { dataType: CellDataType.String, filterFieldName: "clientName" },
        size: DEFAULT_CLIENT_COLUMN_SIZE,
      }),
      columnHelper.accessor("clientReference", {
        enableColumnFilter: true,
        header: CLIENT_REFERENCE_COLUMN_LABEL,
        meta: { dataType: CellDataType.String, filterFieldName: "clientReference" },
        size: DEFAULT_REFERENCE_COLUMN_SIZE,
      }),
      columnHelper.accessor("sellOrderLines", {
        cell: (info) => info.getValue().length,
        header: SELL_ORDER_LINES_LABEL,
      }),
      ...(isAdmin
        ? [
            columnHelper.display({
              cell: ({ row }) => (
                <ModelActions
                  extraComponentsStart={<DialogSellOrderFile sellOrder={row.original} />}
                  onEdit={async () => onEdit(row.original.id)}
                  deleteButton={
                    row.original.deletedAt === null
                      ? {
                          dialogTitle: SELL_ORDER_DELETE_TITLE,
                          dialogDescription: SELL_ORDER_DELETE_MESSAGE,
                          serializedModel: serializeSellOrder(row.original),
                          onConfirm: async () =>
                            showToastOnTransaction({
                              transaction: () =>
                                dbClient.collection(sellOrderCollection).delete(row.original.id, {
                                  optimistic: import.meta.env.VITE_ENV_NAME !== "test",
                                }),
                              onSuccess: { title: SELL_ORDER_DELETED_MESSAGE },
                            }),
                        }
                      : undefined
                  }
                  restoreButton={
                    row.original.deletedAt !== null
                      ? {
                          dialogTitle: SELL_ORDER_RESTORE_TITLE,
                          dialogDescription: SELL_ORDER_RESTORE_MESSAGE,
                          serializedModel: serializeSellOrder(row.original),
                          onConfirm: async () =>
                            showToastOnTRPCMutation({
                              mutation: trpc.sellOrder.restore.mutate(row.original.id),
                              onSuccess: { title: SELL_ORDER_RESTORED_MESSAGE },
                            }),
                        }
                      : undefined
                  }
                />
              ),
              size: THREE_BUTTONS_ACTIONS_COLUMN_SIZE,
              header: ACTIONS_LABEL,
              id: "actions",
            }),
          ]
        : []),
    ],
    [isAdmin, onEdit, dbClient, showToastOnTransaction, showToastOnTRPCMutation],
  );

  return (
    <BaseTable
      {...props}
      testId={testId}
      columns={columns}
      rows={sellOrders}
      rowCount={rowCount}
      state={state}
      isLoading={props.isLoading === true || isLoadingSellOrders}
      defaultState={DEFAULT_STATE}
      renderSubRows={SellOrderSubRow}
      customFiltersComponent={
        <PopoverPartPickerFilter
          testId={POPOVER_SELL_ORDER_FILTERS_TEST_ID}
          filters={state?.filters}
          tableName={testId}
          defaultState={DEFAULT_STATE}
        />
      }
      headerEndContent={
        <ButtonLink variant="success" to="/create-sell-order">
          <PlusIcon /> {SELL_ORDER_CREATE_TITLE}
        </ButtonLink>
      }
    />
  );
}

interface SellOrderSubRowProps {
  row: Row<TBaseTableFeatures, TSellOrderForm>;
}

function SellOrderSubRow({ row }: SellOrderSubRowProps) {
  return (
    <TableRow testId={String(row.original.id)} variant="subrow" rowType="subrow">
      <TableCell colSpan={row.getAllCells().length} className="p-4">
        <FormSellOrder
          key={JSON.stringify(row.original)}
          requestedFormMode={FormMode.ReadOnly}
          controlledSellOrder={row.original}
          showStatus={false}
          showActions={false}
        />
      </TableCell>
    </TableRow>
  );
}
