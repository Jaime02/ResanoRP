import type { Row } from "@tanstack/react-table";
import { CheckIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { useMemo, useState } from "react";

import DialogBlueprintViewer from "@/components/dialog/blueprint-viewer";
import DialogPrintPendingSellOrders from "@/components/dialog/print-pending-sell-orders";
import type { PublicBaseTableProps, TBaseTableFeatures } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import {
  DEFAULT_DATE_COLUMN_SIZE,
  DEFAULT_DESCRIPTION_COLUMN_SIZE,
  DEFAULT_REFERENCE_COLUMN_SIZE,
  DEFAULT_SELL_ORDER_COLUMN_SIZE,
  DEFAULT_STATUS_COLUMN_SIZE,
  TWO_BUTTONS_ACTIONS_COLUMN_SIZE,
  createTableColumnHelper,
} from "@/components/table/column-helper";
import TableHeaderLegend from "@/components/table/table-header-legend";
import { TableCellStatus, TableHeaderStatus } from "@/components/table/table-status";
import { Button } from "@/components/ui/button";
import ButtonCopy from "@/components/ui/button-copy";
import ButtonLink from "@/components/ui/button-link";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoPopoverTrigger } from "@/components/ui/info-popover";
import { Label } from "@/components/ui/label";
import { ModelActions } from "@/components/ui/model-actions";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAppContext } from "@/contexts/app-context";
import type { useStageSellOrderLinesForm } from "@/form/hooks/use-stage-sell-order-lines";
import { tableToClipboard } from "@/lib/clipboard";
import { formatDate } from "@/lib/formatters";
import {
  DELIVERY_DATE_URGENCY_DISPLAY,
  DeliveryDateUrgency,
  PENDING_SELL_ORDER_LINE_STATUSES,
  computeSellOrderLineStatus,
  getDeliveryDateUrgency,
  getSellOrderLineStatusDisplay,
} from "@/lib/sell-order-line";
import {
  BUTTON_COPY_PENDING_SELL_ORDERS_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  CHECKBOX_SHOW_QUANTITY_TEST_ID,
  CHECKBOX_SHOW_STAGED_LINES_TEST_ID,
  POPOVER_PENDING_SELL_ORDER_LINES_SETTINGS_TEST_ID,
  TABLE_PENDING_SELL_ORDERS_TEST_ID,
  TOOLTIP_SELL_ORDER_NOTES_TEST_ID,
} from "@/lib/test-ids";
import { useToday } from "@/lib/use-now";
import {
  DESCRIPTION_LABEL,
  NOTES_LABEL,
  PART_LABEL,
  PENDING_LABEL,
  QUANTITY_LABEL,
  ACTIONS_LABEL,
  REFERENCE_LABEL,
  STATUS_LABEL,
} from "@/messages/common";
import {
  DELIVERY_LABEL,
  NO_PENDING_SELL_ORDERS_MESSAGE,
  PENDING_SELL_ORDERS_COPIED_MESSAGE,
  SELECT_CLIENT_FOR_PENDING_SELL_ORDERS_MESSAGE,
  SELL_ORDER_LABEL,
  SHOW_PREPARED_LINES_LABEL,
  SHOW_TOTAL_QUANTITY_LABEL,
} from "@/messages/sell-order";
import { getLineProductionOrderStatus } from "@/queries/production-order";
import type { TPendingSellOrderLine } from "@/queries/sell-order-line";
import type { TTableState } from "@/schemas";
import { PENDING_SELL_ORDER_LINES_VISIBLE_ROWS_COUNT } from "@/types/sell-order-line";

const STATE: TTableState = {
  pagination: null,
  sorts: [{ desc: false, id: "reference" }],
};

interface TablePendingSellOrderLinesProps
  extends
    PublicBaseTableProps<TPendingSellOrderLine>,
    Pick<
      ReturnType<typeof useStageSellOrderLinesForm>,
      "pendingSellOrderLines" | "stagedSellOrderLines" | "stageSellOrderLine" | "canStageSellOrderLine"
    > {
  clientId: number | null;
}

const columnHelper = createTableColumnHelper<TPendingSellOrderLine>();

function hasLineNotes(lines?: Array<TPendingSellOrderLine>) {
  return (lines ?? []).some((line) => line.notes !== null && line.notes !== "");
}

function PartNotesHeaderRow({
  row,
  previousRow,
}: {
  row: Row<TBaseTableFeatures, TPendingSellOrderLine>;
  previousRow?: Row<TBaseTableFeatures, TPendingSellOrderLine>;
}) {
  const part = row.original.partReference?.part;
  const notes = part?.notes;
  if (notes === null || notes === undefined || notes === "") return null;
  if (previousRow?.original.partReference?.part?.id === part?.id) return null;
  return (
    <TableRow testId={String(row.original.id)} variant="subrow" rowType="subrow" compact>
      <TableCell colSpan={row.getAllCells().length} className="whitespace-pre-wrap">
        {notes}
      </TableCell>
    </TableRow>
  );
}

function getPartReferenceId(line: TPendingSellOrderLine) {
  return line.partReference?.id;
}

function getPendingSellOrderLineStatus(line: TPendingSellOrderLine) {
  return computeSellOrderLineStatus({
    productionOrderStatuses: line.productionOrders.map(getLineProductionOrderStatus),
    sellOrder: line.sellOrder,
    sellOrderLine: line,
  });
}

function ButtonCopyPendingSellOrderLines({ lines }: { lines?: Array<TPendingSellOrderLine> }) {
  const { value, html } = useMemo(() => {
    const hasNotes = hasLineNotes(lines);
    return tableToClipboard(
      [
        "#",
        SELL_ORDER_LABEL,
        STATUS_LABEL,
        PART_LABEL,
        DESCRIPTION_LABEL,
        QUANTITY_LABEL,
        PENDING_LABEL,
        DELIVERY_LABEL,
        ...(hasNotes ? [NOTES_LABEL] : []),
      ],
      (lines ?? []).map((line, index) => [
        index + 1,
        line.sellOrder.clientReference ?? String(line.sellOrder.id),
        getSellOrderLineStatusDisplay(getPendingSellOrderLineStatus(line)).statusText,
        line.partReference?.reference,
        line.partReference?.part?.description ?? line.description,
        line.quantity,
        line.pendingQuantity,
        formatDate(line.requestedDeliveryDate),
        ...(hasNotes ? [line.notes] : []),
      ]),
    );
  }, [lines]);

  return (
    <ButtonCopy
      testId={BUTTON_COPY_PENDING_SELL_ORDERS_TEST_ID}
      size="icon"
      disabled={lines === undefined || lines.length === 0}
      value={value}
      html={html}
      copiedTitle={PENDING_SELL_ORDERS_COPIED_MESSAGE}
    />
  );
}

export function TablePendingSellOrderLines({
  clientId,
  pendingSellOrderLines,
  stagedSellOrderLines,
  stageSellOrderLine,
  canStageSellOrderLine,
  headerExtraComponents,
  ...props
}: TablePendingSellOrderLinesProps) {
  const { isAdmin } = useAppContext();
  const [showStagedLines, setShowStagedLines] = useState(false);
  const [showQuantity, setShowQuantity] = useState(false);
  const now = useToday();
  const visibleSellOrderLines = useMemo(
    () =>
      showStagedLines
        ? pendingSellOrderLines
        : pendingSellOrderLines?.filter(
            (line) => stagedSellOrderLines?.some((staged) => staged.id === line.id) !== true,
          ),
    [pendingSellOrderLines, showStagedLines, stagedSellOrderLines],
  );
  const hasNotes = hasLineNotes(visibleSellOrderLines);
  const columns = useMemo(
    () => [
      columnHelper.display({
        cell: ({ row }) => (
          <div className="flex flex-row items-center gap-1">
            <ButtonLink to="/sell-order/$id" params={{ id: row.original.sellOrder.id }} target="_blank">
              {row.original.sellOrder.clientReference ?? String(row.original.sellOrder.id)}
            </ButtonLink>
            {row.original.sellOrder.notes !== null && row.original.sellOrder.notes !== "" && (
              <Popover>
                <InfoPopoverTrigger data-testid={TOOLTIP_SELL_ORDER_NOTES_TEST_ID} />
                <PopoverContent className="whitespace-pre-wrap">{row.original.sellOrder.notes}</PopoverContent>
              </Popover>
            )}
          </div>
        ),
        header: SELL_ORDER_LABEL,
        id: "clientReference",
        size: DEFAULT_SELL_ORDER_COLUMN_SIZE,
      }),
      columnHelper.display({
        cell: ({ row }) => (
          <TableCellStatus {...getSellOrderLineStatusDisplay(getPendingSellOrderLineStatus(row.original))} />
        ),
        header: () => (
          <TableHeaderStatus statuses={PENDING_SELL_ORDER_LINE_STATUSES} getDisplay={getSellOrderLineStatusDisplay} />
        ),
        id: "status",
        size: DEFAULT_STATUS_COLUMN_SIZE,
      }),
      columnHelper.display({
        cell: ({ row }) =>
          row.original.partReference && (
            <ButtonLink to="/part/$id" params={{ id: row.original.partReference.part?.id }} target="_blank">
              {row.original.partReference.reference}
            </ButtonLink>
          ),
        header: REFERENCE_LABEL,
        id: "reference",
        meta: { mergeRowGroup: true },
        size: DEFAULT_REFERENCE_COLUMN_SIZE,
      }),
      columnHelper.accessor(
        (pendingSellOrderLine) =>
          pendingSellOrderLine.partReference?.part?.description ?? pendingSellOrderLine.description,
        {
          header: DESCRIPTION_LABEL,
          id: "description",
          meta: { mergeRowGroup: true },
          size: DEFAULT_DESCRIPTION_COLUMN_SIZE,
        },
      ),
      ...(showQuantity
        ? [
            columnHelper.accessor("quantity", {
              header: QUANTITY_LABEL,
              id: "quantity",
            }),
          ]
        : []),
      columnHelper.accessor("pendingQuantity", {
        header: PENDING_LABEL,
        id: "pendingQuantity",
      }),
      columnHelper.accessor("requestedDeliveryDate", {
        cell: (info) => {
          const deliveryDate = info.getValue();
          const urgency = deliveryDate === null || now === null ? undefined : getDeliveryDateUrgency(deliveryDate, now);
          return (
            <span
              data-urgency={urgency}
              className={urgency === undefined ? undefined : DELIVERY_DATE_URGENCY_DISPLAY[urgency].className}
            >
              {formatDate(deliveryDate)}
            </span>
          );
        },
        header: () => (
          <TableHeaderLegend
            title={DELIVERY_LABEL}
            entries={Object.values(DeliveryDateUrgency).map((urgency) => ({
              value: urgency,
              ...DELIVERY_DATE_URGENCY_DISPLAY[urgency],
            }))}
          />
        ),
        id: "requestedDeliveryDate",
        size: DEFAULT_DATE_COLUMN_SIZE,
      }),
      ...(hasNotes
        ? [
            columnHelper.accessor("notes", {
              header: NOTES_LABEL,
              id: "notes",
              enableResizing: true,
              size: 200,
            }),
          ]
        : []),
      columnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            extraComponentsStart={
              <>
                <DialogBlueprintViewer
                  title={`Planos del Artículo ${row.original.partReference?.reference}`}
                  blueprints={row.original.partReference?.part?.blueprints}
                />
                <Button
                  testId={BUTTON_SUCCESS_TEST_ID}
                  variant="success"
                  size="icon"
                  clickable={stagedSellOrderLines && !stagedSellOrderLines.some((line) => line.id === row.original.id)}
                  disabled={!canStageSellOrderLine(row.original)}
                  onClick={async () => {
                    await stageSellOrderLine(row.original.id, row.original.pendingQuantity);
                  }}
                >
                  {stagedSellOrderLines?.some((line) => line.id === row.original.id) === true ? (
                    <CheckIcon />
                  ) : (
                    <PlusIcon />
                  )}
                </Button>
              </>
            }
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
        size: TWO_BUTTONS_ACTIONS_COLUMN_SIZE,
      }),
    ],
    [hasNotes, now, showQuantity, stageSellOrderLine, stagedSellOrderLines, canStageSellOrderLine],
  );

  return (
    <BaseTable
      testId={TABLE_PENDING_SELL_ORDERS_TEST_ID}
      columns={columns}
      rows={visibleSellOrderLines}
      renderRowHeader={PartNotesHeaderRow}
      getRowGroupKey={getPartReferenceId}
      state={STATE}
      visibleRowsCount={PENDING_SELL_ORDER_LINES_VISIBLE_ROWS_COUNT}
      disabledMessage={clientId === null ? SELECT_CLIENT_FOR_PENDING_SELL_ORDERS_MESSAGE : undefined}
      noDataMessage={NO_PENDING_SELL_ORDERS_MESSAGE}
      skeletonRowsCount={3}
      headerExtraComponents={
        <>
          {headerExtraComponents}
          <div data-testid={POPOVER_PENDING_SELL_ORDER_LINES_SETTINGS_TEST_ID}>
            <Popover>
              <PopoverTrigger variant="secondary" size="icon">
                <SettingsIcon />
              </PopoverTrigger>
              <PopoverContent>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={CHECKBOX_SHOW_STAGED_LINES_TEST_ID}
                    testId={CHECKBOX_SHOW_STAGED_LINES_TEST_ID}
                    checked={showStagedLines}
                    onCheckedChange={setShowStagedLines}
                  />
                  <Label className="cursor-pointer" onClick={() => setShowStagedLines(!showStagedLines)}>
                    {SHOW_PREPARED_LINES_LABEL}
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={CHECKBOX_SHOW_QUANTITY_TEST_ID}
                    testId={CHECKBOX_SHOW_QUANTITY_TEST_ID}
                    checked={showQuantity}
                    onCheckedChange={setShowQuantity}
                  />
                  <Label className="cursor-pointer" onClick={() => setShowQuantity(!showQuantity)}>
                    {SHOW_TOTAL_QUANTITY_LABEL}
                  </Label>
                </div>
              </PopoverContent>
            </Popover>
          </div>
          {isAdmin && <ButtonCopyPendingSellOrderLines lines={pendingSellOrderLines} />}
          <DialogPrintPendingSellOrders
            clientId={clientId}
            disabled={pendingSellOrderLines === undefined || pendingSellOrderLines.length === 0}
          />
        </>
      }
      {...props}
    />
  );
}
