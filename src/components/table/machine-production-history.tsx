import { FunnelIcon, LoaderIcon, PrinterIcon } from "lucide-react";
import { useMemo, useState } from "react";

import ComboboxMachine from "@/components/combobox/machine";
import DialogBlueprintViewer from "@/components/dialog/blueprint-viewer";
import { ComboboxPrinter } from "@/components/print/print-controls";
import { usePrintControls } from "@/components/print/use-print-controls";
import type { TPrintControls } from "@/components/print/use-print-controls";
import type { PublicBaseTableProps } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import {
  DEFAULT_CLIENT_COLUMN_SIZE,
  DEFAULT_DATE_COLUMN_SIZE,
  DEFAULT_MACHINE_COLUMN_SIZE,
  DEFAULT_SELL_ORDER_COLUMN_SIZE,
  DEFAULT_DESCRIPTION_COLUMN_SIZE,
  DEFAULT_REFERENCE_COLUMN_SIZE,
  createTableColumnHelper,
} from "@/components/table/column-helper";
import { TableCellClientName } from "@/components/table/table-cell-client-name";
import TooltipPartReferences from "@/components/tooltip/part-references";
import { Button } from "@/components/ui/button";
import { ButtonCopyLayout } from "@/components/ui/button-copy";
import ButtonLink from "@/components/ui/button-link";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ModelActions } from "@/components/ui/model-actions";
import { useAppContext } from "@/contexts/app-context";
import usePrintProductionOrderTag from "@/form/hooks/use-print-production-order-tag";
import { formatDate } from "@/lib/formatters";
import {
  BUTTON_CONFIRM_PRINT_TAG_PART_PRODUCTION_TEST_ID,
  BUTTON_PRINT_TAG_PART_PRODUCTION_TEST_ID,
  COMBOBOX_FILTER_MACHINE_TEST_ID,
  DIALOG_CONTENT_PRINT_TAG_PART_PRODUCTION_TEST_ID,
  TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID,
} from "@/lib/test-ids";
import { BLUEPRINTS_OF_PART_TITLE } from "@/messages/blueprint";
import {
  ACTIONS_LABEL,
  CLIENT_LABEL,
  DATE_LABEL,
  DESCRIPTION_LABEL,
  MACHINE_LABEL,
  PART_LABEL,
  PRINT_LABEL,
  QUANTITY_LABEL,
  REFERENCE_LABEL,
} from "@/messages/common";
import { NO_PRODUCTIONS_MESSAGE, ORDER_LABEL, PRINT_LABEL_LABEL } from "@/messages/production-order";
import { SELL_ORDER_LABEL } from "@/messages/sell-order";
import type { TPartProductionHistory } from "@/queries/part-production";
import { getMachineProductionHistoryQueryProps, useQueryPartProductionHistory } from "@/queries/part-production";
import type { TTablePartProductionState } from "@/schemas/part-production";
import { CellDataType } from "@/types";

const DEFAULT_SORTS: TTablePartProductionState["sorts"] = [{ desc: true, id: "date" }];

type TableMachineProductionHistoryProps = PublicBaseTableProps<TPartProductionHistory, TTablePartProductionState> & {
  machineId: number | undefined;
  skip?: boolean;
};

const columnHelper = createTableColumnHelper<TPartProductionHistory>();

function getColumns(printControls: TPrintControls, isAdmin: boolean) {
  return [
    columnHelper.accessor((row) => row.productionOrder?.sellOrderLine?.partReference?.reference, {
      cell: ({ row }) => {
        const productionOrder = row.original.productionOrder;
        return (
          <ButtonCopyLayout value={productionOrder?.sellOrderLine?.partReference?.reference}>
            {!productionOrder?.sellOrderLine && (
              <TooltipPartReferences references={productionOrder?.part?.references ?? []} />
            )}
            <ButtonLink to="/part/$id" params={{ id: productionOrder?.part?.id }} target="_blank">
              {productionOrder?.sellOrderLine?.partReference?.reference ?? PART_LABEL}
            </ButtonLink>
          </ButtonCopyLayout>
        );
      },
      enableColumnFilter: true,
      header: REFERENCE_LABEL,
      id: "partReference",
      meta: { dataType: CellDataType.String },
      size: DEFAULT_REFERENCE_COLUMN_SIZE,
    }),
    columnHelper.accessor((row) => row.productionOrder?.part?.description, {
      enableColumnFilter: true,
      enableResizing: true,
      header: DESCRIPTION_LABEL,
      id: "partDescription",
      meta: { dataType: CellDataType.String },
      size: DEFAULT_DESCRIPTION_COLUMN_SIZE,
    }),
    columnHelper.display({
      cell: ({ row }) => (
        <ButtonLink to="/production-order/$id" params={{ id: row.original.productionOrder?.id }} target="_blank">
          {row.original.productionOrder?.id}
        </ButtonLink>
      ),
      header: ORDER_LABEL,
    }),
    columnHelper.accessor((row) => row.productionOrder?.sellOrderLine?.sellOrder?.clientReference, {
      cell: ({ row }) => {
        const sellOrder = row.original.productionOrder?.sellOrderLine?.sellOrder;
        return (
          sellOrder && (
            <ButtonLink to="/sell-order/$id" params={{ id: sellOrder.id }} target="_blank">
              {sellOrder.clientReference ?? String(sellOrder.id)}
            </ButtonLink>
          )
        );
      },
      enableColumnFilter: true,
      header: SELL_ORDER_LABEL,
      id: "sellOrderReference",
      meta: { dataType: CellDataType.String },
      size: DEFAULT_SELL_ORDER_COLUMN_SIZE,
    }),
    columnHelper.accessor((row) => row.productionOrder?.sellOrderLine?.sellOrder?.client?.name, {
      cell: ({ row }) => (
        <TableCellClientName client={row.original.productionOrder?.sellOrderLine?.sellOrder?.client} />
      ),
      enableColumnFilter: true,
      enableResizing: true,
      header: CLIENT_LABEL,
      id: "clientName",
      meta: { dataType: CellDataType.String },
      size: DEFAULT_CLIENT_COLUMN_SIZE,
    }),
    columnHelper.accessor((row) => row.machine?.name, {
      cell: ({ row }) => {
        const machine = row.original.machine;
        return isAdmin ? (
          <ButtonLink to="/machine/$id" params={{ id: machine?.id }} target="_blank">
            {machine?.name}
          </ButtonLink>
        ) : (
          machine?.name
        );
      },
      enableColumnFilter: true,
      header: MACHINE_LABEL,
      id: "machineId",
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
      },
      size: DEFAULT_MACHINE_COLUMN_SIZE,
    }),
    columnHelper.accessor((partProduction) => partProduction.quantity, {
      header: QUANTITY_LABEL,
      meta: { dataType: CellDataType.Number },
    }),
    columnHelper.accessor("date", {
      cell: ({ row }) => formatDate(row.original.date),
      header: DATE_LABEL,
      size: DEFAULT_DATE_COLUMN_SIZE,
      meta: { dataType: CellDataType.Date, filterFieldName: "date" },
    }),
    columnHelper.display({
      cell: ({ row }) => {
        const productionOrder = row.original.productionOrder;
        return (
          <ModelActions
            extraComponentsStart={
              <>
                <DialogBlueprintViewer
                  title={`${BLUEPRINTS_OF_PART_TITLE} "${productionOrder?.sellOrderLine?.partReference?.reference ?? productionOrder?.part?.description}"`}
                  blueprints={productionOrder?.part?.blueprints}
                />
                <DialogPrintPartProductionTag
                  printControls={printControls}
                  productionOrderId={row.original.productionOrderId}
                  partQuantity={row.original.quantity}
                />
              </>
            }
          />
        );
      },
      header: ACTIONS_LABEL,
      id: "actions",
    }),
  ];
}

function DialogPrintPartProductionTag({
  printControls,
  productionOrderId,
  partQuantity,
}: {
  printControls: TPrintControls;
  productionOrderId: number;
  partQuantity: number;
}) {
  const [open, setOpen] = useState(false);
  const { isPrintingTag, printTag } = usePrintProductionOrderTag(printControls);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        testId={BUTTON_PRINT_TAG_PART_PRODUCTION_TEST_ID}
        size="icon"
        title={PRINT_LABEL_LABEL}
        disabled={isPrintingTag || partQuantity <= 0}
      >
        {isPrintingTag ? <LoaderIcon className="animate-spin" /> : <PrinterIcon />}
      </DialogTrigger>
      <DialogContent data-testid={DIALOG_CONTENT_PRINT_TAG_PART_PRODUCTION_TEST_ID}>
        <DialogHeader>
          <DialogTitle>{PRINT_LABEL_LABEL}</DialogTitle>
        </DialogHeader>
        <DialogFooter>
          <ComboboxPrinter printControls={printControls} />
          <Button
            testId={BUTTON_CONFIRM_PRINT_TAG_PART_PRODUCTION_TEST_ID}
            disabled={printControls.isBusy}
            onClick={async () => {
              setOpen(false);
              await printTag(productionOrderId, partQuantity);
            }}
          >
            <PrinterIcon />
            {PRINT_LABEL}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// machineId is only the initial Máquina filter, which can be changed or cleared
export default function TableMachineProductionHistory({
  testId = TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID,
  machineId,
  skip = false,
  state,
  ...props
}: TableMachineProductionHistoryProps) {
  const defaultState = useMemo<TTablePartProductionState>(
    () => ({ filters: getMachineProductionHistoryQueryProps(machineId, undefined).filters, sorts: DEFAULT_SORTS }),
    [machineId],
  );
  const queryProps = getMachineProductionHistoryQueryProps(machineId, state);
  const { pagination } = queryProps;

  const { data: partProductions, isLoading, rowCount } = useQueryPartProductionHistory({ skip, ...queryProps });

  // One printer for the tags of every row
  const printControls = usePrintControls({ forTags: true });
  const { isAdmin } = useAppContext();

  return (
    <BaseTable
      testId={testId}
      columns={getColumns(printControls, isAdmin)}
      rows={partProductions}
      rowCount={rowCount}
      defaultState={defaultState}
      state={{ ...state, pagination }}
      isLoading={isLoading}
      noDataMessage={NO_PRODUCTIONS_MESSAGE}
      {...props}
    />
  );
}
