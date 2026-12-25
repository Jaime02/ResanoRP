import type { Row } from "@tanstack/react-table";
import { MailIcon, PlusIcon } from "lucide-react";
import { useMemo } from "react";

import DialogAccountInvoices from "@/components/dialog/account-invoices";
import CreateInvoiceDialog from "@/components/dialog/create-invoice";
import DialogPrintInvoice from "@/components/dialog/print-invoice";
import DialogUnaccountInvoice from "@/components/dialog/unaccount-invoice";
import type { PublicBaseTableProps, TBaseTableFeatures } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import {
  DEFAULT_CLIENT_COLUMN_SIZE,
  DEFAULT_PRICE_COLUMN_SIZE,
  createTableColumnHelper,
} from "@/components/table/column-helper";
import { TableCellClientName } from "@/components/table/table-cell-client-name";
import { Button } from "@/components/ui/button";
import ButtonLink from "@/components/ui/button-link";
import { Checkbox } from "@/components/ui/checkbox";
import { ModelActions } from "@/components/ui/model-actions";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAppContext } from "@/contexts/app-context";
import { formatDate } from "@/lib/formatters";
import type { TPreloadedRowCount } from "@/lib/preload-live-queries";
import { formatCents } from "@/lib/prices";
import { downloadUrl } from "@/lib/print";
import { serializeInvoice } from "@/lib/serializers";
import {
  BUTTON_SEND_INVOICE_TEST_ID,
  CHECKBOX_ACCOUNTED_TEST_ID,
  CHECKBOX_SENT_TEST_ID,
  TABLE_INVOICE_DELIVERY_NOTE_TEST_ID,
  TABLE_INVOICE_TEST_ID,
} from "@/lib/test-ids";
import { ACTIONS_LABEL, CLIENT_LABEL, DATE_LABEL, NUMBER_LABEL, PARTS_LABEL, TOTAL_LABEL } from "@/messages/common";
import { DELIVERY_NOTE_LABEL, DELIVERY_NOTES_LABEL } from "@/messages/delivery-note";
import {
  INVOICE_DELETE_MESSAGE,
  INVOICE_DELETE_TITLE,
  INVOICE_DELETED_DESCRIPTION,
  INVOICE_DELETED_MESSAGE,
  INVOICE_NO_DELIVERY_NOTES_MESSAGE,
  DUE_DATE_LABEL,
  INVOICE_ACCOUNTED_LABEL,
  INVOICE_SENT_LABEL,
  INVOICE_CREATE_TITLE,
  SEND_INVOICE_LABEL,
} from "@/messages/invoice";
import { BASE_LABEL } from "@/messages/part-price";
import type { TInvoiceDeliveryNote, TInvoiceTableRow } from "@/queries/invoice";
import { DEFAULT_INVOICE_SORTING, useQueryInvoiceTable } from "@/queries/invoice";
import type { TTableInvoiceState } from "@/schemas/invoice";
import trpc from "@/trpc/trpc-client";
import { CellDataType } from "@/types";

const DEFAULT_STATE: TTableInvoiceState = { sorts: DEFAULT_INVOICE_SORTING };

interface TableInvoiceProps extends PublicBaseTableProps<TInvoiceTableRow, TTableInvoiceState> {
  createInvoice?: boolean;
  preloadedRowCount?: TPreloadedRowCount;
}

const INVOICE_ACTIONS_COLUMN_SIZE = 190;

const columnHelper = createTableColumnHelper<TInvoiceTableRow>();

export default function TableInvoice({
  testId = TABLE_INVOICE_TEST_ID,
  state,
  createInvoice,
  preloadedRowCount,
  ...props
}: TableInvoiceProps) {
  const { isAdmin, showToastOnTRPCMutation } = useAppContext();

  const {
    data: invoices,
    rowCount,
    isLoading: isLoadingInvoices,
  } = useQueryInvoiceTable(
    {
      filters: state?.filters ?? DEFAULT_STATE.filters,
      pagination: state?.pagination ?? DEFAULT_STATE.pagination,
      sorts: state?.sorts ?? DEFAULT_STATE.sorts,
    },
    preloadedRowCount,
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor("id", {
        header: NUMBER_LABEL,
        id: "id",
        enableColumnFilter: true,
        enableSorting: true,
        meta: { dataType: CellDataType.Number },
      }),
      columnHelper.accessor((invoice) => invoice.client?.name, {
        cell: ({ row }) => <TableCellClientName client={row.original.client} />,
        header: CLIENT_LABEL,
        id: "client",
        enableResizing: true,
        size: DEFAULT_CLIENT_COLUMN_SIZE,
        meta: { dataType: CellDataType.String },
      }),
      columnHelper.accessor((invoice) => invoice.deliveryNotes.length, {
        header: DELIVERY_NOTES_LABEL,
        id: "deliveryNotesCount",
        meta: { dataType: CellDataType.Number },
      }),
      columnHelper.accessor("createdAt", {
        cell: (info) => formatDate(info.getValue()),
        header: DATE_LABEL,
        id: "createdAt",
        enableSorting: true,
        meta: { dataType: CellDataType.Date },
      }),
      columnHelper.accessor("dueDate", {
        cell: (info) => formatDate(info.getValue()),
        header: DUE_DATE_LABEL,
        id: "dueDate",
        meta: { dataType: CellDataType.Date },
      }),
      columnHelper.accessor("taxableBaseInCents", {
        cell: (info) => formatCents(info.getValue()),
        header: BASE_LABEL,
        id: "taxableBase",
        size: DEFAULT_PRICE_COLUMN_SIZE,
        meta: { dataType: CellDataType.Price },
      }),
      columnHelper.accessor("totalInCents", {
        cell: (info) => formatCents(info.getValue()),
        header: TOTAL_LABEL,
        id: "total",
        size: DEFAULT_PRICE_COLUMN_SIZE,
        meta: { dataType: CellDataType.Price },
      }),
      columnHelper.accessor("accounted", {
        cell: (info) => (
          <Checkbox testId={CHECKBOX_ACCOUNTED_TEST_ID} className="mx-auto" checked={info.getValue()} readOnly />
        ),
        header: INVOICE_ACCOUNTED_LABEL,
        id: "accounted",
        enableColumnFilter: true,
        meta: { dataType: CellDataType.Boolean },
      }),
      columnHelper.accessor("sent", {
        cell: (info) => (
          <Checkbox testId={CHECKBOX_SENT_TEST_ID} className="mx-auto" checked={info.getValue()} readOnly />
        ),
        header: INVOICE_SENT_LABEL,
        id: "sent",
        enableColumnFilter: true,
        meta: { dataType: CellDataType.Boolean },
      }),
      ...(isAdmin
        ? [
            columnHelper.display({
              cell: ({ row }) => (
                <ModelActions
                  deleteButton={{
                    disabled: row.original.accounted || row.original.sent,
                    dialogTitle: INVOICE_DELETE_TITLE,
                    dialogDescription: INVOICE_DELETE_MESSAGE,
                    serializedModel: serializeInvoice(row.original),
                    onConfirm: async () =>
                      showToastOnTRPCMutation({
                        mutation: trpc.invoice.delete.mutate({ id: row.original.id }),
                        onSuccess: {
                          title: INVOICE_DELETED_MESSAGE,
                          description: INVOICE_DELETED_DESCRIPTION(row.original.id),
                        },
                      }),
                  }}
                  extraComponentsStart={
                    <>
                      <DialogUnaccountInvoice invoiceId={row.original.id} disabled={row.original.accounted === false} />
                      <DialogPrintInvoice invoiceId={row.original.id} />
                      <ButtonSendInvoice invoice={row.original} />
                    </>
                  }
                />
              ),
              size: INVOICE_ACTIONS_COLUMN_SIZE,
              header: ACTIONS_LABEL,
              id: "actions",
            }),
          ]
        : []),
    ],
    [isAdmin, showToastOnTRPCMutation],
  );

  return (
    <>
      <BaseTable
        testId={testId}
        columns={columns}
        rows={invoices}
        rowCount={rowCount}
        state={state}
        isLoading={props.isLoading === true || isLoadingInvoices}
        defaultState={DEFAULT_STATE}
        renderSubRows={InvoiceSubRow}
        headerEndContent={
          isAdmin && (
            <>
              <DialogAccountInvoices />
              <ButtonLink variant="success" to="." search={(prev) => ({ ...prev, createInvoice: true })}>
                <PlusIcon /> {INVOICE_CREATE_TITLE}
              </ButtonLink>
            </>
          )
        }
        title={({ rowCount }) => <>{rowCount} Facturas</>}
        {...props}
      />
      <CreateInvoiceDialog createInvoice={createInvoice} />
    </>
  );
}

interface ButtonSendInvoiceProps {
  invoice: TInvoiceTableRow;
}

function ButtonSendInvoice({ invoice }: ButtonSendInvoiceProps) {
  const { showToastOnTRPCMutation } = useAppContext();

  async function sendInvoice() {
    await showToastOnTRPCMutation({
      mutation: trpc.invoice.print.mutate({ id: invoice.id }),
      onSubmit: async () => {
        const downloadEmail = () => {
          downloadUrl(
            `/api/files/invoice/${invoice.id}?format=eml&generatedAt=${Date.now()}`,
            `Factura ${invoice.id}.eml`,
          );
        };
        if (invoice.sent) {
          downloadEmail();
          return;
        }
        // The email is only downloaded once the Factura can be sent
        await showToastOnTRPCMutation({
          mutation: trpc.invoice.send.mutate({ id: invoice.id }),
          onSubmit: async () => downloadEmail(),
        });
      },
    });
  }

  return (
    <Button
      testId={BUTTON_SEND_INVOICE_TEST_ID}
      size="icon"
      title={SEND_INVOICE_LABEL}
      onClick={async () => sendInvoice()}
    >
      <MailIcon />
    </Button>
  );
}

interface InvoiceSubRowProps {
  row: Row<TBaseTableFeatures, TInvoiceTableRow>;
}

function InvoiceSubRow({ row }: InvoiceSubRowProps) {
  return (
    <TableRow testId={String(row.original.id)} variant="subrow" rowType="subrow">
      <TableCell colSpan={row.getAllCells().length} className="p-4">
        <TableInvoiceDeliveryNote deliveryNotes={row.original.deliveryNotes} className="mx-auto" />
      </TableCell>
    </TableRow>
  );
}

const deliveryNoteColumnHelper = createTableColumnHelper<TInvoiceDeliveryNote>();

interface TableInvoiceDeliveryNoteProps extends PublicBaseTableProps<TInvoiceDeliveryNote> {
  deliveryNotes: Array<TInvoiceDeliveryNote>;
}

function TableInvoiceDeliveryNote({
  testId = TABLE_INVOICE_DELIVERY_NOTE_TEST_ID,
  deliveryNotes,
  ...props
}: TableInvoiceDeliveryNoteProps) {
  const columns = useMemo(
    () => [
      deliveryNoteColumnHelper.accessor("id", {
        cell: ({ row }) => (
          <ButtonLink to="/delivery-note/$id" params={{ id: row.original.id }}>
            Albarán {row.original.id}
          </ButtonLink>
        ),
        header: DELIVERY_NOTE_LABEL,
        id: "id",
      }),
      deliveryNoteColumnHelper.accessor("deliveryDate", {
        cell: (info) => formatDate(info.getValue()),
        header: DATE_LABEL,
        id: "deliveryDate",
      }),
      deliveryNoteColumnHelper.accessor((deliveryNote) => deliveryNote.deliveryNoteLines.length, {
        header: PARTS_LABEL,
        id: "linesCount",
        meta: { dataType: CellDataType.Number },
      }),
      deliveryNoteColumnHelper.accessor("totalInCents", {
        cell: (info) => formatCents(info.getValue()),
        header: TOTAL_LABEL,
        id: "total",
        meta: { dataType: CellDataType.Price },
      }),
    ],
    [],
  );

  return (
    <BaseTable
      testId={testId}
      columns={columns}
      rows={deliveryNotes}
      noDataMessage={INVOICE_NO_DELIVERY_NOTES_MESSAGE}
      skeletonRowsCount={3}
      {...props}
    />
  );
}
