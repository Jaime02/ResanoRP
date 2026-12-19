import type { Row } from "@tanstack/react-table";
import { CheckIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { useMemo, useState } from "react";

import DialogBlueprintViewer from "@/components/dialog/blueprint-viewer";
import DialogPrintPendingSellOrders from "@/components/dialog/print-pending-sell-orders";
import SellOrderLink from "@/components/sell-order-link";
import type { PublicBaseTableProps, TBaseTableFeatures } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import {
  DEFAULT_DATE_COLUMN_SIZE,
  DEFAULT_DESCRIPTION_COLUMN_SIZE,
  DEFAULT_NOTES_COLUMN_SIZE,
  DEFAULT_REFERENCE_COLUMN_SIZE,
  DEFAULT_SELL_ORDER_COLUMN_SIZE,
  DEFAULT_STATUS_COLUMN_SIZE,
  TWO_BUTTONS_ACTIONS_COLUMN_SIZE,
  createTableColumnHelper,
} from "@/components/table/column-helper";
import { DeliveryDate, DeliveryDateHeader } from "@/components/table/delivery-date";
import { TableCellStatus, TableHeaderStatus } from "@/components/table/table-status";
import { Button } from "@/components/ui/button";
import ButtonCopy from "@/components/ui/button-copy";
import ButtonLink from "@/components/ui/button-link";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ModelActions } from "@/components/ui/model-actions";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAppContext } from "@/contexts/app-context";
import type { useStageSellOrderLinesForm } from "@/form/hooks/use-stage-sell-order-lines";
import { tableToClipboard } from "@/lib/clipboard";
import { formatDate } from "@/lib/formatters";
import {
  PENDING_SELL_ORDER_LINE_STATUSES,
  computeSellOrderLineStatus,
  getSellOrderLineDescription,
  getSellOrderLineStatusDisplay,
  getSellOrderReference,
} from "@/lib/sell-order-line";
import {
  BUTTON_COPY_PENDING_SELL_ORDERS_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  CHECKBOX_SHOW_QUANTITY_TEST_ID,
  CHECKBOX_SHOW_STAGED_LINES_TEST_ID,
  POPOVER_PENDING_SELL_ORDER_LINES_SETTINGS_TEST_ID,
  TABLE_PENDING_SELL_ORDERS_TEST_ID,
} from "@/lib/test-ids";
import { useToday } from "@/lib/use-now";
import { includesIgnoringAccents } from "@/lib/utils";
import {
  DESCRIPTION_LABEL,
  NOTES_LABEL,
  OPTIONS_LABEL,
  PART_LABEL,
  PENDING_LABEL,
  QUANTITY_LABEL,
  ACTIONS_LABEL,
  REFERENCE_LABEL,
  STATUS_LABEL,
} from "@/messages/common";
import { STAGE_LINE_LABEL } from "@/messages/delivery-note";
import {
  DELIVERY_LABEL,
  COPY_PENDING_SELL_ORDERS_LABEL,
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
import { PendingSellOrderLineFilter } from "@/schemas/sell-order-line";
import type { TTablePendingSellOrderLineState } from "@/schemas/sell-order-line";
import { CellDataType } from "@/types";
import { PENDING_SELL_ORDER_LINES_VISIBLE_ROWS_COUNT } from "@/types/sell-order-line";

const STATE: TTableState = {
  pagination: null,
  sorts: [{ desc: false, id: "reference" }],
};

interface TablePendingSellOrderLinesProps
  extends
    PublicBaseTableProps<TPendingSellOrderLine, TTablePendingSellOrderLineState>,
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

const FILTER_LINE_TEXTS: Record<PendingSellOrderLineFilter, (line: TPendingSellOrderLine) => string | null> = {
  [PendingSellOrderLineFilter.Description]: getSellOrderLineDescription,
  [PendingSellOrderLineFilter.Reference]: (line) => line.partReference?.reference ?? null,
  [PendingSellOrderLineFilter.SellOrder]: (line) => getSellOrderReference(line.sellOrder),
};

function getTextFilters(filters: TTablePendingSellOrderLineState["filters"]) {
  return (filters ?? []).flatMap(({ id, value }) => (typeof value === "string" ? [{ id, value }] : []));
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
        getSellOrderReference(line.sellOrder),
        getSellOrderLineStatusDisplay(getPendingSellOrderLineStatus(line)).statusText,
        line.partReference?.reference,
        getSellOrderLineDescription(line),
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
      title={COPY_PENDING_SELL_ORDERS_LABEL}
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
  headerEndContent,
  state,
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
  const filteredSellOrderLines = useMemo(() => {
    const textFilters = getTextFilters(state?.filters);
    return visibleSellOrderLines?.filter((line) =>
      textFilters.every(({ id, value }) => includesIgnoringAccents(FILTER_LINE_TEXTS[id](line), value)),
    );
  }, [visibleSellOrderLines, state?.filters]);
  const hasNotes = hasLineNotes(filteredSellOrderLines);
  const columns = useMemo(
    () => [
      columnHelper.accessor((line) => getSellOrderReference(line.sellOrder), {
        cell: ({ row }) => <SellOrderLink sellOrder={row.original.sellOrder} />,
        header: SELL_ORDER_LABEL,
        id: PendingSellOrderLineFilter.SellOrder,
        enableColumnFilter: true,
        meta: { dataType: CellDataType.String },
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
      columnHelper.accessor((line) => line.partReference?.reference, {
        cell: ({ row }) =>
          row.original.partReference && (
            <ButtonLink to="/part/$id" params={{ id: row.original.partReference.part?.id }} target="_blank">
              {row.original.partReference.reference}
            </ButtonLink>
          ),
        header: REFERENCE_LABEL,
        id: PendingSellOrderLineFilter.Reference,
        enableColumnFilter: true,
        meta: { dataType: CellDataType.String, mergeRowGroup: true },
        size: DEFAULT_REFERENCE_COLUMN_SIZE,
      }),
      columnHelper.accessor(getSellOrderLineDescription, {
        header: DESCRIPTION_LABEL,
        id: PendingSellOrderLineFilter.Description,
        enableColumnFilter: true,
        meta: { dataType: CellDataType.String, mergeRowGroup: true },
        size: DEFAULT_DESCRIPTION_COLUMN_SIZE,
      }),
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
        cell: (info) => <DeliveryDate date={info.getValue()} now={now} />,
        header: DeliveryDateHeader,
        id: "requestedDeliveryDate",
        size: DEFAULT_DATE_COLUMN_SIZE,
      }),
      ...(hasNotes
        ? [
            columnHelper.accessor("notes", {
              header: NOTES_LABEL,
              id: "notes",
              enableResizing: true,
              size: DEFAULT_NOTES_COLUMN_SIZE,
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
                  title={STAGE_LINE_LABEL}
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
      rows={filteredSellOrderLines}
      renderRowHeader={PartNotesHeaderRow}
      getRowGroupKey={getPartReferenceId}
      state={{ ...STATE, filters: state?.filters }}
      defaultState={STATE}
      visibleRowsCount={PENDING_SELL_ORDER_LINES_VISIBLE_ROWS_COUNT}
      disabledMessage={clientId === null ? SELECT_CLIENT_FOR_PENDING_SELL_ORDERS_MESSAGE : undefined}
      noDataMessage={NO_PENDING_SELL_ORDERS_MESSAGE}
      skeletonRowsCount={3}
      headerEndContent={
        <>
          {headerEndContent}
          <div data-testid={POPOVER_PENDING_SELL_ORDER_LINES_SETTINGS_TEST_ID}>
            <Popover>
              <PopoverTrigger variant="secondary" size="icon" title={OPTIONS_LABEL}>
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
