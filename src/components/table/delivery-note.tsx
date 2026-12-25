import { useNavigate } from "@tanstack/react-router";
import type { Row } from "@tanstack/react-table";
import { FunnelIcon, PlusIcon } from "lucide-react";
import { useCallback, useMemo } from "react";

import ComboboxClient from "@/components/combobox/client";
import CreateEditDeliveryNoteDialog from "@/components/dialog/create-edit-delivery-note";
import DialogPrintDeliveryNote from "@/components/dialog/print-delivery-note";
import PopoverPartPickerFilter from "@/components/popover/part-picker-filter";
import type { PublicBaseTableProps, TBaseTableFeatures } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import { DEFAULT_CLIENT_COLUMN_SIZE, createTableColumnHelper } from "@/components/table/column-helper";
import { TableCellClientName } from "@/components/table/table-cell-client-name";
import ButtonLink from "@/components/ui/button-link";
import { ModelActions } from "@/components/ui/model-actions";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAppContext } from "@/contexts/app-context";
import { FormContextProvider } from "@/form";
import FormDeliveryNote from "@/form/forms/delivery-note";
import useDeliveryNoteForm from "@/form/hooks/use-delivery-note";
import { formatDate } from "@/lib/formatters";
import type { TPreloadedRowCount } from "@/lib/preload-live-queries";
import { serializeDeliveryNote } from "@/lib/serializers";
import {
  COMBOBOX_FILTER_CLIENT_TEST_ID,
  POPOVER_DELIVERY_NOTE_FILTERS_TEST_ID,
  TABLE_DELIVERY_NOTE_TEST_ID,
} from "@/lib/test-ids";
import { ACTIONS_LABEL, CLIENT_LABEL, DATE_LABEL, NUMBER_LABEL, PARTS_LABEL } from "@/messages/common";
import {
  DELIVERY_NOTE_DELETE_MESSAGE,
  DELIVERY_NOTE_DELETE_TITLE,
  DELIVERY_NOTE_CREATE_TITLE,
  DELIVERY_NOTE_DELETED_DESCRIPTION,
  DELIVERY_NOTE_DELETED_MESSAGE,
} from "@/messages/delivery-note";
import type { TDeliveryNote } from "@/queries/delivery-note";
import { useQueryDeliveryNotes } from "@/queries/delivery-note";
import type { TTableDeliveryNoteState } from "@/schemas/delivery-note";
import trpc from "@/trpc/trpc-client";
import { CellDataType, FormMode, TableMode } from "@/types";

const DEFAULT_STATE: TTableDeliveryNoteState = { sorts: [{ desc: true, id: "id" }] };

interface TableMaintenanceDeliveryNoteProps extends PublicBaseTableProps<TDeliveryNote, TTableDeliveryNoteState> {
  tableMode: TableMode;
  createDeliveryNote?: boolean;
  createDeliveryNoteLine?: boolean;
  editDeliveryNoteId?: number;
  fillDeliveryNoteGapId?: number;
  printTagDeliveryNoteLineId?: number;
  tableClassName?: string;
  preloadedRowCount?: TPreloadedRowCount;
}

const columnHelper = createTableColumnHelper<TDeliveryNote>();

export default function TableDeliveryNote({
  testId = TABLE_DELIVERY_NOTE_TEST_ID,
  tableMode,
  state,
  createDeliveryNote,
  createDeliveryNoteLine,
  editDeliveryNoteId,
  fillDeliveryNoteGapId,
  printTagDeliveryNoteLineId,
  preloadedRowCount,
  ...props
}: TableMaintenanceDeliveryNoteProps) {
  const navigate = useNavigate();

  const { isAdmin, showToastOnTRPCMutation } = useAppContext();

  const handleOpenEditDialog = useCallback(
    async (deliveryNoteId: number) => {
      await navigate({
        search: (prev) => ({ ...prev, editDeliveryNoteId: deliveryNoteId }),
        to: ".",
      });
    },
    [navigate],
  );

  const { data: deliveryNotes, isLoading, rowCount } = useQueryDeliveryNotes(state, preloadedRowCount);

  const columns = useMemo(
    () => [
      columnHelper.accessor("id", {
        header: NUMBER_LABEL,
        id: "id",
        enableColumnFilter: true,
        enableSorting: true,
        meta: { dataType: CellDataType.Number },
      }),
      columnHelper.accessor((deliveryNote) => deliveryNote.client?.name, {
        cell: ({ row }) => <TableCellClientName client={row.original.client} />,
        header: CLIENT_LABEL,
        id: "client",
        enableColumnFilter: true,
        enableSorting: true,
        size: DEFAULT_CLIENT_COLUMN_SIZE,
        meta: {
          dataType: CellDataType.Combobox,
          fillWidth: true,
          renderFilter: ({ value, onChange }) => (
            <ComboboxClient
              testId={COMBOBOX_FILTER_CLIENT_TEST_ID}
              activeItemId={value}
              onValueChange={(client) => onChange(client?.id ?? null)}
              placeholder={<FunnelIcon />}
              showChevron={false}
              nullable
              triggerProps={{ variant: "secondary" }}
              className="w-fit"
            />
          ),
          filterFieldName: "clientId",
        },
      }),
      columnHelper.accessor((deliveryNote) => deliveryNote.deliveryNoteLines.length, {
        header: PARTS_LABEL,
        id: "linesCount",
        meta: { dataType: CellDataType.Number },
      }),
      columnHelper.accessor("deliveryDate", {
        cell: (info) => formatDate(info.getValue()),
        header: DATE_LABEL,
        id: "deliveryDate",
        enableSorting: true,
      }),
      columnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            {...(isAdmin
              ? {
                  deleteButton: {
                    dialogTitle: DELIVERY_NOTE_DELETE_TITLE,
                    dialogDescription: DELIVERY_NOTE_DELETE_MESSAGE,
                    serializedModel: serializeDeliveryNote(row.original),
                    onConfirm: async () =>
                      showToastOnTRPCMutation({
                        mutation: trpc.deliveryNote.delete.mutate({ id: row.original.id }),
                        onSuccess: {
                          title: DELIVERY_NOTE_DELETED_MESSAGE,
                          description: DELIVERY_NOTE_DELETED_DESCRIPTION(row.original.id),
                        },
                      }),
                  },
                  onEdit: async () => handleOpenEditDialog(row.original.id),
                }
              : {})}
            extraComponentsStart={<DialogPrintDeliveryNote deliveryNoteId={row.original.id} iconOnly />}
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
        size: isAdmin ? 150 : 80,
      }),
    ],
    [isAdmin, handleOpenEditDialog, showToastOnTRPCMutation],
  );

  const renderSubRows = useCallback(
    ({ row }: { row: Row<TBaseTableFeatures, TDeliveryNote> }) => (
      <DeliveryNoteSubRow row={row} printTagDeliveryNoteLineId={printTagDeliveryNoteLineId} />
    ),
    [printTagDeliveryNoteLineId],
  );

  return (
    <>
      <BaseTable
        testId={testId}
        columns={columns}
        rows={deliveryNotes}
        rowCount={rowCount}
        state={state}
        isLoading={isLoading}
        defaultState={DEFAULT_STATE}
        renderSubRows={renderSubRows}
        customFiltersComponent={
          <PopoverPartPickerFilter
            testId={POPOVER_DELIVERY_NOTE_FILTERS_TEST_ID}
            filters={state?.filters}
            tableName={testId}
            defaultState={DEFAULT_STATE}
            onStateChange={props.onStateChange}
          />
        }
        headerEndContent={
          tableMode == TableMode.Editable ? (
            <ButtonLink variant="success" to="." search={(prev) => ({ ...prev, createDeliveryNote: true })}>
              <PlusIcon /> {DELIVERY_NOTE_CREATE_TITLE}
            </ButtonLink>
          ) : undefined
        }
        {...props}
      />
      <CreateEditDeliveryNoteDialog
        createDeliveryNote={createDeliveryNote}
        createDeliveryNoteLine={createDeliveryNoteLine}
        editDeliveryNoteId={editDeliveryNoteId}
        fillDeliveryNoteGapId={fillDeliveryNoteGapId}
        printTagDeliveryNoteLineId={printTagDeliveryNoteLineId}
      />
    </>
  );
}

interface DeliveryNoteSubRowProps {
  row: Row<TBaseTableFeatures, TDeliveryNote>;
  printTagDeliveryNoteLineId?: number;
}

function DeliveryNoteSubRow({ row, printTagDeliveryNoteLineId }: DeliveryNoteSubRowProps) {
  const { form, validationSchema, isLoading } = useDeliveryNoteForm({
    controlledDeliveryNote: row.original,
    requestedFormMode: FormMode.ReadOnly,
  });

  return (
    <TableRow testId={String(row.original.id)} variant="subrow" rowType="subrow">
      <TableCell colSpan={row.getAllCells().length} className="p-4">
        <FormContextProvider
          form={form}
          formMode={FormMode.ReadOnly}
          isLoading={isLoading}
          validationSchema={validationSchema}
        >
          <FormDeliveryNote
            key={JSON.stringify(row.original)}
            deliveryNote={row.original}
            printTagDeliveryNoteLineId={printTagDeliveryNoteLineId}
          />
        </FormContextProvider>
      </TableCell>
    </TableRow>
  );
}
