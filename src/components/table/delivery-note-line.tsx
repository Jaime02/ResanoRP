import { useDbClient } from "@tanstack/react-db";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon, TagIcon } from "lucide-react";
import { useMemo } from "react";

import deliveryNoteLineCollection from "@/collections/delivery-note-line";
import CreateDeliveryNoteLineDialog from "@/components/dialog/create-delivery-note-line";
import DialogPartTag from "@/components/dialog/delivery-note-line-tag";
import BaseTable from "@/components/table/base-table";
import CellProductionOrders from "@/components/table/cell-production-orders";
import { NUMBER_CLASS_NAME } from "@/components/table/class-names";
import { DEFAULT_DESCRIPTION_COLUMN_SIZE, createTableColumnHelper } from "@/components/table/column-helper";
import EditablePartPriceCell from "@/components/table/editable-part-price-cell";
import { Button } from "@/components/ui/button";
import ButtonLink from "@/components/ui/button-link";
import { ModelActions } from "@/components/ui/model-actions";
import { useAppContext } from "@/contexts/app-context";
import { sortDeliveryNoteLinesBySellOrder } from "@/lib/delivery-note-line";
import { formatPrice } from "@/lib/formatters";
import { formatCents, getDeliveryNoteLineUnitPrice, getLineTotalInCents, getLinesTotalInCents } from "@/lib/prices";
import { getLiveProductionOrders } from "@/lib/production-order";
import { getSellOrderReference } from "@/lib/sell-order-line";
import { serializeDeliveryNoteLine } from "@/lib/serializers";
import {
  BUTTON_ADD_DELIVERY_NOTE_LINE_TEST_ID,
  BUTTON_PRINT_TAG_TEST_ID,
  SPAN_DELIVERY_NOTE_LINES_TOTAL_TEST_ID,
  TABLE_DELIVERY_NOTE_LINE_TEST_ID,
} from "@/lib/test-ids";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";
import {
  ACTIONS_LABEL,
  ADD_PART_LABEL,
  DESCRIPTION_LABEL,
  PARTS_LABEL,
  PRICE_LABEL,
  QUANTITY_LABEL,
  REFERENCE_LABEL,
  TOTAL_LABEL,
} from "@/messages/common";
import {
  DELIVERY_NOTE_LINE_DELETE_MESSAGE,
  DELIVERY_NOTE_LINE_DELETE_TITLE,
  DELIVERY_NOTE_LINE_DELETED_MESSAGE,
  DELIVERY_NOTE_LINE_EDITED_MESSAGE,
  DELIVERY_NOTE_LINE_PRICE_EDITED_MESSAGE,
  DELIVERY_NOTE_LINE_VALIDATION_ERROR_MESSAGE,
  PRINT_LABELS_TITLE,
} from "@/messages/delivery-note";
import { PRODUCTION_LABEL } from "@/messages/production-order";
import { SELL_ORDER_LABEL } from "@/messages/sell-order";
import type { TDeliveryNoteLine } from "@/queries/delivery-note";
import { useQueryProductionOrderStatusesBySellOrderLineIds } from "@/queries/production-order";
import type { TUpdateDeliveryNoteLinePrice } from "@/schemas/delivery-note-line";
import { updateDeliveryNoteLineSchema } from "@/schemas/delivery-note-line";
import trpc from "@/trpc/trpc-client";
import { CellDataType, TableMode } from "@/types";

interface TableDeliveryNoteLineProps {
  tableMode: TableMode;
  deliveryNoteLines?: Array<TDeliveryNoteLine>;
  deliveryNoteId?: number;
  createDeliveryNoteLine?: boolean;
  currentClientId?: number | null;
  printTagDeliveryNoteLineId?: number;
  className?: string;
}

const columnHelper = createTableColumnHelper<TDeliveryNoteLine>();

export default function TableDeliveryNoteLine({
  tableMode,
  deliveryNoteLines,
  deliveryNoteId,
  createDeliveryNoteLine,
  currentClientId,
  printTagDeliveryNoteLineId,
  className,
}: TableDeliveryNoteLineProps) {
  const { isAdmin, toaster, showToastOnTransaction, showToastOnTRPCMutation } = useAppContext();
  const navigate = useNavigate();
  const dbClient = useDbClient();

  const sortedDeliveryNoteLines = useMemo(
    () => deliveryNoteLines && sortDeliveryNoteLinesBySellOrder(deliveryNoteLines),
    [deliveryNoteLines],
  );

  const printTagLine = deliveryNoteLines?.find(
    (deliveryNoteLine) => deliveryNoteLine.id === printTagDeliveryNoteLineId,
  );
  const printTagSellOrder = printTagLine?.sellOrderLine?.sellOrder;

  const totalInCents = getLinesTotalInCents(
    deliveryNoteLines?.map((line) => ({ quantity: line.quantity, unitPrice: getDeliveryNoteLineUnitPrice(line) })) ??
      [],
  );

  const sellOrderLineIds = useMemo(
    () =>
      deliveryNoteLines?.flatMap(({ sellOrderLineId }) => (sellOrderLineId === null ? [] : [sellOrderLineId])) ?? [],
    [deliveryNoteLines],
  );
  const { data: productionOrders, isReady: isProductionOrdersReady } =
    useQueryProductionOrderStatusesBySellOrderLineIds(sellOrderLineIds);

  const columns = useMemo(
    () => [
      columnHelper.accessor((line) => line.partReference?.reference, {
        cell: ({ row }) =>
          row.original.partReference != null ? (
            <ButtonLink to="/part/$id" params={{ id: row.original.partReference.part?.id }}>
              {row.original.partReference.reference}
            </ButtonLink>
          ) : null,
        header: REFERENCE_LABEL,
        id: "partReference",
      }),
      columnHelper.accessor((line) => line.description, {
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
      ...(isAdmin
        ? [
            columnHelper.accessor((line) => getDeliveryNoteLineUnitPrice(line), {
              cell: ({ getValue }) => formatPrice(getValue()),
              header: PRICE_LABEL,
              id: "unitPrice",
              meta: {
                dataType: CellDataType.Picker,
                cellClassName: NUMBER_CLASS_NAME,
                // The input keeps the value it starts with, so a Línea from a Pedido de venta waits for the price of
                // the Pedido de venta to load
                editable: (line) => line.sellOrderLineId === null || line.sellOrderLine !== undefined,
                renderEditableCell: ({ cell, onRowEdit, value, setValue, onBlur, isPending }) => (
                  <EditablePartPriceCell
                    price={getDeliveryNoteLineUnitPrice(cell.row.original)}
                    value={value as string | null}
                    setValue={setValue}
                    onBlur={onBlur}
                    onPick={(price) => void onRowEdit?.(cell, price)}
                    disabled={isPending}
                    partId={cell.row.original.partReference?.part?.id}
                    partReferenceId={cell.row.original.partReferenceId}
                    currentClientId={currentClientId}
                    clearable={false}
                  />
                ),
              },
            }),
            columnHelper.accessor(
              (line) => getLineTotalInCents({ quantity: line.quantity, unitPrice: getDeliveryNoteLineUnitPrice(line) }),
              {
                cell: ({ getValue }) => formatCents(getValue()),
                header: TOTAL_LABEL,
                id: "total",
                meta: { dataType: CellDataType.Price },
              },
            ),
          ]
        : []),
      columnHelper.display({
        cell: ({ row }) =>
          row.original.sellOrderLine?.sellOrder && (
            <ButtonLink to="/sell-order/$id" params={{ id: row.original.sellOrderLine.sellOrder.id }}>
              {row.original.sellOrderLine.sellOrder.clientReference ?? String(row.original.sellOrderLine.sellOrder.id)}
            </ButtonLink>
          ),
        header: SELL_ORDER_LABEL,
        id: "sellOrder",
      }),
      columnHelper.display({
        cell: ({ row }) =>
          isProductionOrdersReady && (
            <CellProductionOrders
              productionOrders={getLiveProductionOrders(
                productionOrders.filter(({ sellOrderLineId }) => sellOrderLineId === row.original.sellOrderLineId),
              )}
            />
          ),
        header: PRODUCTION_LABEL,
        id: "productionOrders",
      }),
      columnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            deleteButton={
              isAdmin && tableMode === TableMode.Editable
                ? {
                    dialogTitle: DELIVERY_NOTE_LINE_DELETE_TITLE,
                    dialogDescription: DELIVERY_NOTE_LINE_DELETE_MESSAGE,
                    serializedModel: serializeDeliveryNoteLine(row.original),
                    onConfirm: async () =>
                      showToastOnTRPCMutation({
                        mutation: trpc.deliveryNoteLine.delete.mutate({ id: row.original.id }),
                        onSuccess: {
                          title: DELIVERY_NOTE_LINE_DELETED_MESSAGE,
                        },
                      }),
                  }
                : undefined
            }
            extraComponentsStart={
              <Button
                testId={BUTTON_PRINT_TAG_TEST_ID}
                disabled={row.original.quantity < 0}
                size="icon"
                variant="success"
                title={PRINT_LABELS_TITLE}
                onClick={async () =>
                  navigate({
                    replace: true,
                    search: (prev) => ({
                      ...prev,
                      printTagDeliveryNoteLineId: row.original.id,
                    }),
                    to: ".",
                  })
                }
              >
                <TagIcon />
              </Button>
            }
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
      }),
    ],
    [tableMode, isAdmin, navigate, showToastOnTRPCMutation, currentClientId, productionOrders, isProductionOrdersReady],
  );

  return (
    <>
      <BaseTable
        testId={TABLE_DELIVERY_NOTE_LINE_TEST_ID}
        title={PARTS_LABEL}
        tableMode={tableMode}
        rows={sortedDeliveryNoteLines}
        columns={columns}
        className={className}
        skeletonRowsCount={3}
        onRowEdit={async (cell, value) => {
          const { row } = cell;
          if (cell.column.id === "unitPrice") {
            await showToastOnTRPCMutation({
              mutation: trpc.deliveryNoteLine.updatePrice.mutate({
                id: row.original.id,
                unitPrice: value as TUpdateDeliveryNoteLinePrice["unitPrice"],
              }),
              onSuccess: { title: DELIVERY_NOTE_LINE_PRICE_EDITED_MESSAGE },
            });
            return;
          }
          const mutationValidationResult = updateDeliveryNoteLineSchema.safeParse({
            id: row.original.id,
            [cell.column.id]: value,
          });
          if (!mutationValidationResult.success) {
            toaster.error({ title: DELIVERY_NOTE_LINE_VALIDATION_ERROR_MESSAGE });
            await log(LoggerLevels.error, LogMessages.deliveryNoteLineValidationFailed, {
              error: mutationValidationResult.error,
            });
            return;
          }
          const { id, ...changes } = mutationValidationResult.data;
          await showToastOnTransaction({
            transaction: () =>
              dbClient.collection(deliveryNoteLineCollection).update(id, (draft) => {
                Object.assign(draft, changes);
              }),
            onSuccess: { title: DELIVERY_NOTE_LINE_EDITED_MESSAGE },
          });
        }}
        headerEndContent={
          ![TableMode.ReadOnly, TableMode.Picker].includes(tableMode) && (
            <ButtonLink
              testId={BUTTON_ADD_DELIVERY_NOTE_LINE_TEST_ID}
              variant="success"
              to="."
              search={(prev) => ({ ...prev, createDeliveryNoteLine: true })}
            >
              <PlusIcon /> {ADD_PART_LABEL}
            </ButtonLink>
          )
        }
      />
      {/* Shown while the Líneas load, so the layout does not move when the amount arrives */}
      {isAdmin && (
        <span data-testid={SPAN_DELIVERY_NOTE_LINES_TOTAL_TEST_ID} className="self-end font-bold">
          Total sin IVA: {deliveryNoteLines !== undefined && formatCents(totalInCents)}
        </span>
      )}
      <CreateDeliveryNoteLineDialog
        open={createDeliveryNoteLine === true}
        deliveryNoteId={deliveryNoteId!}
        currentClientId={currentClientId}
      />
      <DialogPartTag
        printTagDeliveryNoteLineId={printTagDeliveryNoteLineId}
        partQuantity={printTagLine?.quantity}
        sellOrderReference={printTagSellOrder && getSellOrderReference(printTagSellOrder)}
      />
    </>
  );
}
