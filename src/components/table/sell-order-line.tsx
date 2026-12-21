import { useDbClient } from "@tanstack/react-db";
import { BoltIcon, PlusIcon } from "lucide-react";
import { useMemo } from "react";

import sellOrderLineCollection, { restoreSellOrderLine } from "@/collections/sell-order-line";
import DialogBlueprintViewer from "@/components/dialog/blueprint-viewer";
import CreateSellOrderLineDialog from "@/components/dialog/create-sell-order-line";
import BaseTable from "@/components/table/base-table";
import CellDeliveryNotes from "@/components/table/cell-delivery-notes";
import CellProductionOrders from "@/components/table/cell-production-orders";
import { NUMBER_CLASS_NAME } from "@/components/table/class-names";
import {
  DEFAULT_DESCRIPTION_COLUMN_SIZE,
  DEFAULT_NOTES_COLUMN_SIZE,
  DEFAULT_STATUS_COLUMN_SIZE,
  createTableColumnHelper,
} from "@/components/table/column-helper";
import { DeliveryDate, DeliveryDateHeader } from "@/components/table/delivery-date";
import EditablePartPriceCell from "@/components/table/editable-part-price-cell";
import { TableCellStatus, TableHeaderStatus } from "@/components/table/table-status";
import { ButtonCopyLayout } from "@/components/ui/button-copy";
import ButtonLink from "@/components/ui/button-link";
import { ModelActions } from "@/components/ui/model-actions";
import { useAppContext } from "@/contexts/app-context";
import type { TSellOrderForm, TSellOrderLineForm, TUseSellOrderStatusProps } from "@/form/hooks/use-sell-order";
import { formatDate, formatPrice } from "@/lib/formatters";
import { formatCents, getLineTotalInCents, getLinesTotalInCents } from "@/lib/prices";
import { getLiveProductionOrders } from "@/lib/production-order";
import {
  PENDING_SELL_ORDER_LINE_STATUSES,
  SELL_ORDER_LINE_STATUSES,
  computeSellOrderLineStatus,
  getSellOrderLineDescription,
  getSellOrderLineStatusDisplay,
} from "@/lib/sell-order-line";
import { serializeSellOrderLine } from "@/lib/serializers";
import {
  BUTTON_ADD_SELL_ORDER_LINE_TEST_ID,
  BUTTON_CREATE_PRODUCTION_ORDER_TEST_ID,
  SPAN_SELL_ORDER_LINES_TOTAL_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
} from "@/lib/test-ids";
import { useToday } from "@/lib/use-now";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";
import {
  ACTIONS_LABEL,
  ADD_PART_LABEL,
  DESCRIPTION_LABEL,
  NOTES_LABEL,
  PARTS_LABEL,
  PART_LABEL,
  PRICE_LABEL,
  QUANTITY_LABEL,
  STATUS_PENDING_LABEL,
  TOTAL_LABEL,
  UNKNOWN_ERROR_MESSAGE,
} from "@/messages/common";
import { DELIVERY_NOTES_LABEL } from "@/messages/delivery-note";
import { PRODUCTION_LABEL } from "@/messages/production-order";
import {
  SELL_ORDER_LINE_DELETE_MESSAGE,
  SELL_ORDER_LINE_DELETE_TITLE,
  SELL_ORDER_LINE_DELETED_MESSAGE,
  SELL_ORDER_LINE_EDITED_MESSAGE,
  SELL_ORDER_LINE_RESTORE_MESSAGE,
  SELL_ORDER_LINE_RESTORE_TITLE,
  SELL_ORDER_LINE_RESTORED_MESSAGE,
  SELL_ORDER_LINE_VALIDATION_ERROR_MESSAGE,
} from "@/messages/sell-order";
import { useQueryDeliveryNoteLinesBySellOrderLineIds } from "@/queries/delivery-note";
import { useQueryProductionOrderStatusesBySellOrderLineIds } from "@/queries/production-order";
import { SellOrderLineStatus, updateSellOrderLineSchema } from "@/schemas/sell-order-line";
import { CellDataType, TableMode } from "@/types";

interface TableSellOrderLineProps {
  tableMode: TableMode;
  sellOrderLines?: Array<TSellOrderLineForm>;
  sellOrder?: TSellOrderForm;
  createSellOrderLine?: boolean;
  currentClientId?: number | null;
  className?: string;
}

const columnHelper = createTableColumnHelper<TSellOrderLineForm>();

type TLineProductionOrders = ReturnType<typeof useQueryProductionOrderStatusesBySellOrderLineIds>["data"];

function getLineProductionOrders(productionOrders: TLineProductionOrders, sellOrderLineId: number) {
  return productionOrders.filter((productionOrder) => productionOrder.sellOrderLineId === sellOrderLineId);
}

// Only Pending lines have no Orden de producción yet, otherwise its pending quantity would be produced twice. A return
// is pending too, but it is delivered back without being produced
function ButtonCreateProductionOrder({
  sellOrderLine,
  sellOrder,
  productionOrders,
}: TUseSellOrderStatusProps & { productionOrders: TLineProductionOrders }) {
  const status = computeSellOrderLineStatus({
    productionOrderStatuses: productionOrders.map(({ status }) => status),
    sellOrder,
    sellOrderLine,
  });
  if (status !== SellOrderLineStatus.Pending || sellOrderLine.quantity < 0) return null;
  return (
    <ButtonLink
      testId={BUTTON_CREATE_PRODUCTION_ORDER_TEST_ID}
      to="/create-production-order"
      search={{ sellOrderLineId: sellOrderLine.id }}
      variant="success"
      size="icon"
      showExternalLinkIcon={false}
    >
      <BoltIcon />
    </ButtonLink>
  );
}

export default function TableSellOrderLine({
  tableMode,
  sellOrderLines,
  sellOrder,
  createSellOrderLine,
  currentClientId,
  className,
}: TableSellOrderLineProps) {
  const dbClient = useDbClient();
  const { isAdmin, toaster, showToastOnTransaction } = useAppContext();
  const sellOrderLineIds = useMemo(() => sellOrderLines?.map(({ id }) => id) ?? [], [sellOrderLines]);
  // Until they sync, no production orders would read as none, showing a line as pending and offering to create one
  const { data: productionOrders, isReady: isProductionOrdersReady } =
    useQueryProductionOrderStatusesBySellOrderLineIds(sellOrderLineIds);

  const { data: deliveryNoteLines } = useQueryDeliveryNoteLinesBySellOrderLineIds(sellOrderLineIds);

  const now = useToday();

  const columns = useMemo(() => {
    const getLineStatus = (sellOrderLine: TSellOrderLineForm) =>
      computeSellOrderLineStatus({
        productionOrderStatuses: getLineProductionOrders(productionOrders, sellOrderLine.id).map(
          ({ status }) => status,
        ),
        sellOrder: sellOrder!,
        sellOrderLine,
      });
    const renderDeliveryDate = (date: Date | null, sellOrderLine: TSellOrderLineForm) =>
      PENDING_SELL_ORDER_LINE_STATUSES.includes(getLineStatus(sellOrderLine)) ? (
        <DeliveryDate date={date} now={now} />
      ) : (
        formatDate(date)
      );

    return [
      columnHelper.display({
        id: "status",
        size: DEFAULT_STATUS_COLUMN_SIZE,
        header: () => (
          <TableHeaderStatus statuses={SELL_ORDER_LINE_STATUSES} getDisplay={getSellOrderLineStatusDisplay} />
        ),
        cell: ({ row }) =>
          isProductionOrdersReady && (
            <TableCellStatus {...getSellOrderLineStatusDisplay(getLineStatus(row.original))} />
          ),
      }),
      columnHelper.display({
        cell: ({ row }) =>
          row.original.partReference && (
            <ButtonCopyLayout value={row.original.partReference.reference}>
              <ButtonLink to="/part/$id" params={{ id: row.original.partReference.part?.id }}>
                {row.original.partReference.reference}
              </ButtonLink>
            </ButtonCopyLayout>
          ),
        header: PART_LABEL,
        id: "part",
      }),
      columnHelper.accessor((row) => getSellOrderLineDescription(row), {
        header: DESCRIPTION_LABEL,
        id: "description",
        enableResizing: true,
        size: DEFAULT_DESCRIPTION_COLUMN_SIZE,
      }),
      columnHelper.accessor("quantity", {
        header: QUANTITY_LABEL,
        id: "quantity",
        meta: { dataType: CellDataType.Number, editable: true, min: -Infinity },
      }),
      columnHelper.accessor("pendingQuantity", {
        header: STATUS_PENDING_LABEL,
        id: "pendingQuantity",
        meta: { dataType: CellDataType.Number },
      }),
      ...(isAdmin
        ? [
            columnHelper.accessor("partPrice", {
              cell: (info) => formatPrice(info.getValue()),
              header: PRICE_LABEL,
              id: "partPrice",
              meta: {
                dataType: CellDataType.Picker,
                editable: true,
                cellClassName: NUMBER_CLASS_NAME,
                renderEditableCell: ({ cell, onRowEdit, value, setValue, onBlur, isPending }) => (
                  <EditablePartPriceCell
                    price={cell.row.original.partPrice}
                    value={value as string | null}
                    setValue={setValue}
                    onBlur={onBlur}
                    onPick={(price) => void onRowEdit?.(cell, price)}
                    disabled={isPending}
                    partId={cell.row.original.partReference?.part?.id}
                    partReferenceId={cell.row.original.partReferenceId}
                    currentClientId={currentClientId}
                    readOnly={cell.row.original.deletedAt !== null}
                  />
                ),
              },
            }),
            columnHelper.accessor(
              (line) => getLineTotalInCents({ quantity: line.quantity, unitPrice: line.partPrice }),
              {
                cell: ({ getValue }) => formatCents(getValue()),
                header: TOTAL_LABEL,
                id: "total",
                meta: { dataType: CellDataType.Price },
              },
            ),
          ]
        : []),
      columnHelper.accessor("requestedDeliveryDate", {
        cell: (info) => renderDeliveryDate(info.getValue(), info.row.original),
        header: DeliveryDateHeader,
        meta: { dataType: CellDataType.Date, editable: true, renderDate: renderDeliveryDate },
      }),
      columnHelper.accessor("notes", {
        header: NOTES_LABEL,
        id: "notes",
        enableResizing: true,
        size: DEFAULT_NOTES_COLUMN_SIZE,
        meta: { dataType: CellDataType.String, editable: true },
      }),
      columnHelper.display({
        cell: ({ row }) => {
          if (!isProductionOrdersReady) return null;
          const lineProductionOrders = getLineProductionOrders(productionOrders, row.original.id);
          const liveProductionOrders = getLiveProductionOrders(lineProductionOrders);
          if (liveProductionOrders.length > 0) return <CellProductionOrders productionOrders={liveProductionOrders} />;
          return (
            isAdmin &&
            row.original.partReference != null &&
            sellOrder !== undefined && (
              <ButtonCreateProductionOrder
                sellOrderLine={row.original}
                sellOrder={sellOrder}
                productionOrders={lineProductionOrders}
              />
            )
          );
        },
        header: PRODUCTION_LABEL,
        id: "productionOrders",
      }),
      columnHelper.display({
        cell: ({ row }) => (
          <CellDeliveryNotes
            deliveryNoteLines={deliveryNoteLines.filter(({ sellOrderLineId }) => sellOrderLineId === row.original.id)}
          />
        ),
        header: DELIVERY_NOTES_LABEL,
        id: "deliveryNotes",
      }),
      columnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            extraComponentsStart={
              <>
                <DialogBlueprintViewer
                  title={`Planos del Artículo ${row.original.partReference?.reference}`}
                  blueprints={row.original.partReference?.part?.blueprints}
                />
              </>
            }
            deleteButton={
              tableMode !== TableMode.ReadOnly && row.original.deletedAt === null
                ? {
                    dialogTitle: SELL_ORDER_LINE_DELETE_TITLE,
                    dialogDescription: SELL_ORDER_LINE_DELETE_MESSAGE,
                    serializedModel: serializeSellOrderLine(row.original),
                    onConfirm: async () =>
                      showToastOnTransaction({
                        transaction: () =>
                          dbClient.collection(sellOrderLineCollection).delete(row.original.id, {
                            optimistic: import.meta.env.VITE_ENV_NAME !== "test",
                          }),
                        onSuccess: { title: SELL_ORDER_LINE_DELETED_MESSAGE },
                      }),
                  }
                : undefined
            }
            restoreButton={
              tableMode !== TableMode.ReadOnly && row.original.deletedAt !== null
                ? {
                    dialogTitle: SELL_ORDER_LINE_RESTORE_TITLE,
                    dialogDescription: SELL_ORDER_LINE_RESTORE_MESSAGE,
                    serializedModel: serializeSellOrderLine(row.original),
                    onConfirm: async () =>
                      showToastOnTransaction({
                        transaction: () => restoreSellOrderLine({ dbClient, sellOrderLineId: row.original.id }),
                        onSuccess: { title: SELL_ORDER_LINE_RESTORED_MESSAGE },
                      }),
                  }
                : undefined
            }
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
      }),
    ];
  }, [
    currentClientId,
    tableMode,
    isAdmin,
    sellOrder,
    productionOrders,
    isProductionOrdersReady,
    deliveryNoteLines,
    now,
    dbClient,
    showToastOnTransaction,
  ]);

  const totalInCents = getLinesTotalInCents(
    sellOrderLines
      ?.filter((line) => line.deletedAt === null)
      .map((line) => ({ quantity: line.quantity, unitPrice: line.partPrice })) ?? [],
  );

  return (
    <>
      <BaseTable
        testId={TABLE_SELL_ORDER_LINE_TEST_ID}
        title={PARTS_LABEL}
        tableMode={tableMode}
        rows={sellOrderLines}
        columns={columns}
        className={className}
        skeletonRowsCount={3}
        onRowEdit={async (cell, value) => {
          // Only the edited cell is sent, so a stale copy of the rest of the row can not overwrite what changed meanwhile
          const mutationValidationResult = updateSellOrderLineSchema.safeParse({
            id: cell.row.original.id,
            [cell.column.id]: value,
          });
          if (!mutationValidationResult.success) {
            toaster.error({
              description:
                mutationValidationResult.error.issues.map((issue) => issue.message).join(", ") || UNKNOWN_ERROR_MESSAGE,
              title: SELL_ORDER_LINE_VALIDATION_ERROR_MESSAGE,
            });
            await log(LoggerLevels.error, LogMessages.sellOrderLineValidationFailed, {
              error: mutationValidationResult.error,
            });
            return;
          }
          const { id, ...changes } = mutationValidationResult.data;
          await showToastOnTransaction({
            transaction: () =>
              dbClient.collection(sellOrderLineCollection).update(id, (draft) => {
                Object.assign(draft, changes);
              }),
            onSuccess: { title: SELL_ORDER_LINE_EDITED_MESSAGE },
          });
        }}
        headerEndContent={
          ![TableMode.ReadOnly, TableMode.Picker].includes(tableMode) && (
            <ButtonLink
              testId={BUTTON_ADD_SELL_ORDER_LINE_TEST_ID}
              variant="success"
              to="."
              search={(prev) => ({ ...prev, createSellOrderLine: true })}
            >
              <PlusIcon /> {ADD_PART_LABEL}
            </ButtonLink>
          )
        }
      />
      {isAdmin && (
        <span data-testid={SPAN_SELL_ORDER_LINES_TOTAL_TEST_ID} className="self-end font-bold">
          Total sin IVA: {sellOrderLines !== undefined && formatCents(totalInCents)}
        </span>
      )}
      <CreateSellOrderLineDialog
        open={createSellOrderLine === true}
        sellOrderId={sellOrder?.id}
        currentClientId={currentClientId}
      />
    </>
  );
}
