import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";

import ComboboxDeliveryNote from "@/components/combobox/delivery-note";
import ComboboxDeliveryNoteGap from "@/components/combobox/delivery-note-gap";
import DeliveryNoteGapsWarning from "@/components/delivery-note-gaps-warning";
import DialogQueryError from "@/components/dialog/query-error";
import TableDeliveryNote from "@/components/table/delivery-note";
import { TablePendingSellOrderLines } from "@/components/table/pending-sell-order-lines";
import { TableStagedOrderLine } from "@/components/table/staged-sell-order-line";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Card, CardTitle } from "@/components/ui/card";
import { InfoPopoverTrigger } from "@/components/ui/info-popover";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { FormContextProvider } from "@/form";
import { StageSellOrderLinesFormMode, useStageSellOrderLinesForm } from "@/form/hooks/use-stage-sell-order-lines";
import { resetForm } from "@/form/utils";
import { preloadLiveQueries, preloadTableQueries } from "@/lib/preload-live-queries";
import {
  ALERT_DIALOG_CONFIRMATION_CANCEL_DELIVERY_NOTE_CONTENT_TEST_ID,
  BUTTON_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID,
  BUTTON_CANCEL_SWITCH_CLIENT_TEST_ID,
  BUTTON_DISCARD_SERVED_LINES_TEST_ID,
  BUTTON_SUBMIT_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID,
  BUTTON_SUBMIT_FORM_DELIVERY_NOTE_TEST_ID,
  CARD_CLIENT_NOTES_TEST_ID,
  COMBOBOX_CLIENT_FORM_DELIVERY_NOTE_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  COMBOBOX_DELIVERY_METHOD_FORM_DELIVERY_NOTE_TEST_ID,
  COMBOBOX_DELIVERY_METHOD_TEST_ID,
  COMBOBOX_DELIVERY_NOTE_GAP_TEST_ID,
  COMBOBOX_DELIVERY_NOTE_TEST_ID,
  DIALOG_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_CONTENT_TEST_ID,
  DIALOG_ERROR_GET_PENDING_SELL_ORDERS_QUERY_TEST_ID,
  TABLE_PENDING_SELL_ORDERS_TEST_ID,
  TOOLTIP_SPLIT_SELL_ORDERS_TEST_ID,
} from "@/lib/test-ids";
import { useDropPrintTagSearchOnLoad } from "@/lib/use-drop-print-tag-search";
import { CLIENT_NOTES_TITLE } from "@/messages/client";
import { CANCEL_LABEL } from "@/messages/common";
import {
  ADD_LINES_LABEL,
  ADD_LINES_TO_DELIVERY_NOTE_INVOICED_MESSAGE,
  ADD_LINES_TO_DELIVERY_NOTE_MESSAGE,
  ADD_LINES_TO_DELIVERY_NOTE_TITLE,
  ADD_TO_DELIVERY_NOTE_LABEL,
  CANCEL_DELIVERY_NOTE_CREATION_MESSAGE,
  CANCEL_DELIVERY_NOTE_CREATION_TITLE,
  CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
  DELIVERY_NOTE_CREATE_TITLE,
  LAST_DELIVERY_NOTES_TITLE,
  PARTS_TO_SERVE_TITLE,
  PENDING_SELL_ORDERS_FETCH_ERROR_MESSAGE,
  PENDING_SELL_ORDERS_FETCH_ERROR_TITLE,
  DISCARD_SERVED_LINES_LABEL,
} from "@/messages/delivery-note";
import { SERVE_PARTS_LABEL } from "@/messages/home";
import { PENDING_SELL_ORDERS_TITLE } from "@/messages/sell-order";
import { clientByIdQuery, useQueryClientById } from "@/queries/client";
import { deliveryNoteTableQueries } from "@/queries/delivery-note";
import { pendingSellOrderLinesQuery } from "@/queries/sell-order-line";
import { optionalIdSchema } from "@/schemas";
import type { TTableState } from "@/schemas";
import { dropOrphanCreateDeliveryNoteLine, tableDeliveryNoteStateSchema } from "@/schemas/delivery-note";
import { tablePendingSellOrderLineStateSchema } from "@/schemas/sell-order-line";
import { TableMode } from "@/types";

const routeSearchSchema = z
  .object({
    clientId: optionalIdSchema.catch(undefined),
    createDeliveryNoteLine: z.boolean().optional().catch(undefined),
    editDeliveryNoteId: optionalIdSchema.catch(undefined),
    printTagDeliveryNoteLineId: optionalIdSchema.catch(undefined),
    printTagSellOrderLineId: optionalIdSchema.catch(undefined),
    [TABLE_PENDING_SELL_ORDERS_TEST_ID]: tablePendingSellOrderLineStateSchema.optional().catch(undefined),
  })
  .transform(dropOrphanCreateDeliveryNoteLine);

const LATEST_DELIVERY_NOTES_TABLE_STATE: TTableState = { pagination: { pageSize: 6 } };

export const Route = createFileRoute("/create-delivery-note")({
  beforeLoad: () => ({
    title: SERVE_PARTS_LABEL,
  }),
  loaderDeps: ({ search: { clientId } }) => ({ clientId }),
  loader: async ({ context, deps: { clientId } }) => {
    const { count, deliveryNotes } = deliveryNoteTableQueries(
      tableDeliveryNoteStateSchema.safeParse(LATEST_DELIVERY_NOTES_TABLE_STATE).data,
    );
    // Apart, so a Cliente whose lines Postgres cannot load does not keep the delivery notes from rendering too
    const [preloadedRowCount] = await Promise.all([
      preloadTableQueries(context.dbClient, count, deliveryNotes),
      clientId === undefined
        ? undefined
        : preloadLiveQueries(context.dbClient, [pendingSellOrderLinesQuery(clientId), clientByIdQuery(clientId)]),
    ]);
    return { preloadedRowCount };
  },
  component: RouteComponent,
  staticData: { userModes: [UserMode.Admin, UserMode.User] },
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const {
    clientId,
    createDeliveryNoteLine,
    editDeliveryNoteId,
    printTagDeliveryNoteLineId,
    printTagSellOrderLineId,
    [TABLE_PENDING_SELL_ORDERS_TEST_ID]: tablePendingSellOrderLineState,
  } = Route.useSearch();
  const { preloadedRowCount } = Route.useLoaderData();
  const navigate = useNavigate();

  const [tableState, setTableState] = useState<TTableState | undefined>(LATEST_DELIVERY_NOTES_TABLE_STATE);
  const tableDeliveryNoteState = useMemo(() => tableDeliveryNoteStateSchema.safeParse(tableState).data, [tableState]);

  const [isOpenDialogConfirmationCancelDeliveryNote, setIsOpenDialogConfirmationCancelDeliveryNote] = useState(false);
  const [clientIdToSwitchTo, setClientIdToSwitchTo] = useState<number | null>(null);
  const { isAdmin } = useAppContext();

  const {
    form,
    formMode,
    pendingSellOrderLines,
    getPendingSellOrdersError,
    stagedSellOrderLines,
    stagedPartRows,
    hasEmptyStagedPart,
    stageSellOrderLinesFormMode,
    setStageSellOrderLinesFormMode,
    stageSellOrderLine,
    canStageSellOrderLine,
    splitSellOrdersInDeliveryNotes,
    unstageSellOrderLines,
    updateStagedGroupQuantity,
    isLoading,
    validationSchema,
  } = useStageSellOrderLinesForm({ defaultClientId: clientId });

  const onAddLinesToExistingDeliveryNoteDialogOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        form.setFieldValue("deliveryNoteId", null);
      }
      setStageSellOrderLinesFormMode(
        open
          ? StageSellOrderLinesFormMode.AppendToExistingDeliveryNote
          : StageSellOrderLinesFormMode.CreateNewDeliveryNote,
      );
    },
    [form, setStageSellOrderLinesFormMode],
  );
  const currentClientId = useSelector(form.store, (state) => state.values.clientId);
  const clientNotes = useQueryClientById(currentClientId ?? undefined).data?.notes ?? "";

  useEffect(() => {
    if (currentClientId === (clientId ?? null)) return;
    void navigate({
      replace: true,
      search: (prev) => ({ ...prev, clientId: currentClientId ?? undefined }),
      to: ".",
    });
  }, [navigate, clientId, currentClientId]);

  const onDialogQueryErrorClose = useCallback(async () => {
    await navigate({ to: "/" });
  }, [navigate]);

  useDropPrintTagSearchOnLoad();

  if (getPendingSellOrdersError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_PENDING_SELL_ORDERS_QUERY_TEST_ID}
        title={PENDING_SELL_ORDERS_FETCH_ERROR_TITLE}
        errorMessage={PENDING_SELL_ORDERS_FETCH_ERROR_MESSAGE}
        onClose={onDialogQueryErrorClose}
      />
    );
  }

  return (
    <>
      <DeliveryNoteGapsWarning />
      <FormContextProvider form={form as any} formMode={formMode} validationSchema={validationSchema}>
        {clientNotes !== "" && (
          <>
            <Card data-testid={CARD_CLIENT_NOTES_TEST_ID}>
              <CardTitle>{CLIENT_NOTES_TITLE}</CardTitle>
              <p className="whitespace-pre-wrap">{clientNotes}</p>
            </Card>
            <Separator />
          </>
        )}
        <TablePendingSellOrderLines
          title={PENDING_SELL_ORDERS_TITLE}
          clientId={currentClientId}
          pendingSellOrderLines={pendingSellOrderLines}
          state={tablePendingSellOrderLineState}
          stagedSellOrderLines={stagedSellOrderLines}
          stageSellOrderLine={stageSellOrderLine}
          canStageSellOrderLine={canStageSellOrderLine}
          isLoading={isLoading}
          className="self-center"
          headerEndContent={
            <>
              <form.AppField
                name="clientId"
                children={(field) => (
                  <field.ClientCombobox
                    testId={COMBOBOX_CLIENT_TEST_ID}
                    id={COMBOBOX_CLIENT_FORM_DELIVERY_NOTE_TEST_ID}
                    label={null}
                    hideError
                    nullable
                    onValueChange={(newValue) => {
                      if (stagedSellOrderLines && stagedSellOrderLines.length > 0) {
                        setClientIdToSwitchTo(newValue?.id ?? null);
                        setIsOpenDialogConfirmationCancelDeliveryNote(true);
                      } else {
                        field.handleChange(newValue?.id ?? null);
                        form.setFieldValue("stagedSellOrderLines", undefined);
                      }
                    }}
                  />
                )}
              />
              {splitSellOrdersInDeliveryNotes && (
                <Popover>
                  <InfoPopoverTrigger
                    data-testid={TOOLTIP_SPLIT_SELL_ORDERS_TEST_ID}
                    Icon={TriangleAlertIcon}
                    className="text-amber-500"
                  />
                  <PopoverContent>{CLIENT_SPLITS_SELL_ORDERS_MESSAGE}</PopoverContent>
                </Popover>
              )}
            </>
          }
        />
        <Separator />
        <TableStagedOrderLine
          title={PARTS_TO_SERVE_TITLE}
          isLoading={isLoading}
          stagedSellOrderLines={stagedSellOrderLines}
          stagedPartRows={stagedPartRows}
          updateStagedGroupQuantity={updateStagedGroupQuantity}
          unstageSellOrderLines={unstageSellOrderLines}
          skeletonRowsCount={1}
          className="self-center"
          printTagSellOrderLineId={printTagSellOrderLineId}
        />
        <div className="flex flex-row flex-wrap justify-end gap-2">
          {currentClientId !== null && (
            <form.AppField
              name="deliveryMethodId"
              children={(field) => (
                <field.DeliveryMethodCombobox
                  testId={COMBOBOX_DELIVERY_METHOD_TEST_ID}
                  id={COMBOBOX_DELIVERY_METHOD_FORM_DELIVERY_NOTE_TEST_ID}
                  label={null}
                  nullable
                />
              )}
            />
          )}
          <form.Field
            name="fillDeliveryNoteGapId"
            children={(field) => (
              <ComboboxDeliveryNoteGap
                testId={COMBOBOX_DELIVERY_NOTE_GAP_TEST_ID}
                activeItemId={field.state.value}
                onValueChange={(value) => {
                  field.handleChange(value?.id ?? null);
                }}
              />
            )}
          />
          <AlertDialog
            open={stageSellOrderLinesFormMode === StageSellOrderLinesFormMode.AppendToExistingDeliveryNote}
            onOpenChange={onAddLinesToExistingDeliveryNoteDialogOpenChange}
          >
            <form.Subscribe
              selector={(state) => [state.isValid, state.isPristine] as const}
              children={([isValid, isPristine]) => (
                <AlertDialogTrigger
                  testId={BUTTON_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID}
                  disabled={!isValid || isPristine || isLoading || hasEmptyStagedPart}
                  onClick={() => {
                    onAddLinesToExistingDeliveryNoteDialogOpenChange(true);
                  }}
                >
                  <PlusIcon />
                  {ADD_TO_DELIVERY_NOTE_LABEL}
                </AlertDialogTrigger>
              )}
            />
            <AlertDialogContent data-testid={DIALOG_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_CONTENT_TEST_ID}>
              <AlertDialogTitle>{ADD_LINES_TO_DELIVERY_NOTE_TITLE}</AlertDialogTitle>
              <AlertDialogDescription>
                {isAdmin ? ADD_LINES_TO_DELIVERY_NOTE_INVOICED_MESSAGE : ADD_LINES_TO_DELIVERY_NOTE_MESSAGE}
              </AlertDialogDescription>
              <form.Field
                name="deliveryNoteId"
                children={(field) => (
                  <ComboboxDeliveryNote
                    testId={COMBOBOX_DELIVERY_NOTE_TEST_ID}
                    clientId={currentClientId}
                    activeItemId={field.state.value ?? undefined}
                    onValueChange={(value) => {
                      field.handleChange(value?.id ?? null);
                    }}
                    className="self-center"
                  />
                )}
              />
              <AlertDialogFooter>
                <form.ButtonSubmit
                  testId={BUTTON_SUBMIT_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID}
                  customText={ADD_LINES_LABEL}
                  disabled={hasEmptyStagedPart}
                />
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <form.ButtonSubmit
            testId={BUTTON_SUBMIT_FORM_DELIVERY_NOTE_TEST_ID}
            customText={DELIVERY_NOTE_CREATE_TITLE}
            disabled={hasEmptyStagedPart}
          />
        </div>
        <AlertDialog
          open={isOpenDialogConfirmationCancelDeliveryNote}
          onOpenChange={setIsOpenDialogConfirmationCancelDeliveryNote}
        >
          <AlertDialogContent data-testid={ALERT_DIALOG_CONFIRMATION_CANCEL_DELIVERY_NOTE_CONTENT_TEST_ID}>
            <AlertDialogTitle>{CANCEL_DELIVERY_NOTE_CREATION_TITLE}</AlertDialogTitle>
            <AlertDialogDescription>{CANCEL_DELIVERY_NOTE_CREATION_MESSAGE}</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogAction testId={BUTTON_CANCEL_SWITCH_CLIENT_TEST_ID} variant="success">
                {CANCEL_LABEL}
              </AlertDialogAction>
              <AlertDialogAction
                testId={BUTTON_DISCARD_SERVED_LINES_TEST_ID}
                onClick={() => {
                  resetForm(form);
                  form.setFieldValue("clientId", clientIdToSwitchTo);
                }}
              >
                {DISCARD_SERVED_LINES_LABEL}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Separator />
      </FormContextProvider>
      <TableDeliveryNote
        title={LAST_DELIVERY_NOTES_TITLE}
        state={tableDeliveryNoteState}
        preloadedRowCount={preloadedRowCount}
        onStateChange={setTableState}
        tableMode={TableMode.ReadOnly}
        createDeliveryNoteLine={createDeliveryNoteLine}
        editDeliveryNoteId={editDeliveryNoteId}
        printTagDeliveryNoteLineId={printTagDeliveryNoteLineId}
        className="mx-auto"
      />
    </>
  );
}
