import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, PlusIcon, PrinterIcon, Trash2Icon, XIcon } from "lucide-react";
import { Fragment, useCallback, useState } from "react";

import { ComboboxPrinter } from "@/components/print/print-controls";
import { usePrintControls } from "@/components/print/use-print-controls";
import TooltipWarning from "@/components/tooltip/warning";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import NumberInput from "@/components/ui/number-input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormContextProvider } from "@/form";
import usePartTagForm, { getMergedTagGroup } from "@/form/hooks/use-delivery-note-line-tag";
import type { TTagSellOrderUnits } from "@/lib/part-tag";
import { MAX_UNCONFIRMED_TAGS } from "@/lib/print";
import {
  BUTTON_ADD_TAG_GROUP_TEST_ID,
  BUTTON_CANCEL_TEST_ID,
  CHECKBOX_MERGE_TAG_SELL_ORDERS_TEST_ID,
  BUTTON_TAG_QUANTITY_WARNING_TEST_ID,
  BUTTON_TAG_SELL_ORDER_WARNING_TEST_ID,
  DIALOG_CONFIRM_PRINT_TAGS_TEST_ID,
  DIALOG_TAG_PRINT_CONTENT_TEST_ID,
  INPUT_TAG_PART_QUANTITY_TEST_ID,
  INPUT_TAG_QUANTITY_TEST_ID,
  SPAN_TAG_LINE_SELL_ORDER_TEST_ID,
  SPAN_TAG_LINES_QUANTITY_TEST_ID,
  SPAN_TAG_SELL_ORDER_TEST_ID,
} from "@/lib/test-ids";
import { NO_PRINT_TAG_SEARCH } from "@/lib/use-drop-print-tag-search";
import { ACTIONS_LABEL, CANCEL_LABEL, PRINT_LABEL, QUANTITY_LABEL, TOTAL_LABEL } from "@/messages/common";
import {
  ADD_LABEL_GROUP_LABEL,
  getPrintTagsConfirmationMessage,
  MERGE_TAG_SELL_ORDERS_LABEL,
  LABELS_LABEL,
  PRINT_LABELS_TITLE,
  REMOVE_LABEL_GROUP_LABEL,
  SERVED_QUANTITY_LABEL,
  TAGS_QUANTITY_MISMATCH_MESSAGE,
  TAGS_SELL_ORDER_QUANTITY_MISMATCH_MESSAGE,
} from "@/messages/delivery-note";
import { SELL_ORDER_LABEL } from "@/messages/sell-order";
import type { TPrintTagPartSellOrderLines } from "@/schemas/delivery-note-line";
import { FormMode } from "@/types";

function getUnitsTotal(units: Array<{ quantity: number }>) {
  return units.reduce((total, { quantity }) => total + quantity, 0);
}

// The units of a Pedido in all the tags
function getSellOrderTagsTotal(
  tagGroups: Array<{ tagQuantity: number; sellOrders?: Array<TTagSellOrderUnits> }>,
  sellOrderId: number,
) {
  return tagGroups.reduce(
    (total, group) =>
      total + (group.sellOrders?.find(({ id }) => id === sellOrderId)?.quantity ?? 0) * group.tagQuantity,
    0,
  );
}

function getTagsTotal(tagGroups: Array<{ partQuantity: number; tagQuantity: number }>) {
  return tagGroups.reduce((total, tagGroup) => total + tagGroup.partQuantity * tagGroup.tagQuantity, 0);
}

interface DialogPartTagProps {
  printTagDeliveryNoteLineId?: number;
  printTagSellOrderLines?: TPrintTagPartSellOrderLines;
  partQuantity?: number;
  // The Pedidos of the staged lines, whose units are split in the tags
  sellOrders?: Array<{ id: number; reference: string; quantity: number }>;
  // The Pedido of a Línea of an Albarán
  sellOrderReference?: string;
}

export default function DialogPartTag({
  printTagDeliveryNoteLineId,
  printTagSellOrderLines,
  partQuantity,
  sellOrders,
  sellOrderReference,
}: DialogPartTagProps) {
  const navigate = useNavigate();

  const onClose = useCallback(
    async () =>
      navigate({
        replace: true,
        search: (prev) => ({ ...prev, ...NO_PRINT_TAG_SEARCH }),
        to: ".",
      }),
    [navigate],
  );

  const printControls = usePrintControls({ forTags: true });
  const { form, validationSchema } = usePartTagForm({
    deliveryNoteLineId: printTagDeliveryNoteLineId,
    sellOrderLines: printTagSellOrderLines,
    sellOrders,
    defaultPartQuantity: partQuantity,
    printControls,
    onSubmit: onClose,
  });

  const [tagsToConfirm, setTagsToConfirm] = useState<number>();

  const renderSellOrderProgress = (sellOrder: NonNullable<DialogPartTagProps["sellOrders"]>[number]) => (
    <form.Subscribe
      selector={(state) => getSellOrderTagsTotal(state.values.tagGroups, sellOrder.id) === sellOrder.quantity}
      children={(matches) => (
        <span
          data-testid={SPAN_TAG_SELL_ORDER_TEST_ID}
          data-matches={matches}
          className="flex flex-row items-center gap-1"
        >
          {sellOrder.reference}: {sellOrder.quantity}
          {matches ? (
            <CheckIcon className="text-success" />
          ) : (
            <TooltipWarning
              testId={BUTTON_TAG_SELL_ORDER_WARNING_TEST_ID}
              message={TAGS_SELL_ORDER_QUANTITY_MISMATCH_MESSAGE}
            >
              {null}
            </TooltipWarning>
          )}
        </span>
      )}
    />
  );

  return (
    <Dialog
      open={printTagDeliveryNoteLineId !== undefined || printTagSellOrderLines !== undefined}
      onOpenChange={async (open) => !open && onClose()}
    >
      <DialogContent data-testid={DIALOG_TAG_PRINT_CONTENT_TEST_ID}>
        <FormContextProvider form={form as any} formMode={FormMode.Create} validationSchema={validationSchema}>
          <DialogHeader>
            <DialogTitle>{PRINT_LABELS_TITLE}</DialogTitle>
          </DialogHeader>
          <form.AppField
            name="tagGroups"
            mode="array"
            children={(field) => (
              <>
                <div className="flex flex-row flex-wrap items-center gap-2">
                  {partQuantity !== undefined && (
                    <form.Subscribe
                      selector={(state) => getTagsTotal(state.values.tagGroups) === partQuantity}
                      children={(matches) => (
                        <span
                          data-testid={SPAN_TAG_LINES_QUANTITY_TEST_ID}
                          data-quantity={partQuantity}
                          data-matches={matches}
                          className="flex flex-row items-center gap-2 font-bold"
                        >
                          {SERVED_QUANTITY_LABEL}: {partQuantity}
                          {matches ? (
                            <CheckIcon className="text-success" />
                          ) : (
                            <TooltipWarning
                              testId={BUTTON_TAG_QUANTITY_WARNING_TEST_ID}
                              message={TAGS_QUANTITY_MISMATCH_MESSAGE}
                            >
                              {null}
                            </TooltipWarning>
                          )}
                        </span>
                      )}
                    />
                  )}
                  {sellOrders !== undefined && sellOrders.length > 1 && (
                    <form.Field name="mergeSellOrders">
                      {(mergeField) => (
                        <div className="ml-auto flex flex-row items-center gap-2">
                          <Checkbox
                            id={CHECKBOX_MERGE_TAG_SELL_ORDERS_TEST_ID}
                            testId={CHECKBOX_MERGE_TAG_SELL_ORDERS_TEST_ID}
                            checked={mergeField.state.value === true}
                            onCheckedChange={(checked) => {
                              mergeField.handleChange(checked);
                              form.setFieldValue(
                                "tagGroups",
                                checked
                                  ? [getMergedTagGroup(sellOrders)]
                                  : sellOrders.map((sellOrder) => getMergedTagGroup([sellOrder])),
                              );
                            }}
                          />
                          <Label htmlFor={CHECKBOX_MERGE_TAG_SELL_ORDERS_TEST_ID}>{MERGE_TAG_SELL_ORDERS_LABEL}</Label>
                        </div>
                      )}
                    </form.Field>
                  )}
                </div>
                {sellOrderReference !== undefined && (
                  <span data-testid={SPAN_TAG_LINE_SELL_ORDER_TEST_ID} className="font-bold">
                    {SELL_ORDER_LABEL}: {sellOrderReference}
                  </span>
                )}
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableHeader>{LABELS_LABEL}</TableHeader>
                      <TableHeader>{QUANTITY_LABEL}</TableHeader>
                      <TableHeader>{TOTAL_LABEL}</TableHeader>
                      <TableHeader>{ACTIONS_LABEL}</TableHeader>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <form.Subscribe
                      selector={(state) => [state.values.mergeSellOrders, state.values.tagGroups.length] as const}
                      children={([isMerged]) => {
                        const renderRow = (i: number, isOnly: boolean) => (
                          <TableRow key={i}>
                            <TableCell className="text-center">
                              <form.Field name={`tagGroups[${i}].tagQuantity`}>
                                {(subField) => (
                                  <NumberInput
                                    testId={INPUT_TAG_QUANTITY_TEST_ID}
                                    value={String(subField.state.value)}
                                    onChange={(e) => {
                                      subField.handleChange(Number(e.target.value));
                                    }}
                                  />
                                )}
                              </form.Field>
                            </TableCell>
                            <TableCell className="text-center">
                              {sellOrders === undefined ? (
                                <form.Field name={`tagGroups[${i}].partQuantity`}>
                                  {(subField) => (
                                    <NumberInput
                                      testId={INPUT_TAG_PART_QUANTITY_TEST_ID}
                                      value={String(subField.state.value)}
                                      onChange={(e) => {
                                        subField.handleChange(Number(e.target.value));
                                      }}
                                    />
                                  )}
                                </form.Field>
                              ) : (
                                <div className="flex flex-col gap-2">
                                  {field.state.value[i]?.sellOrders?.map(({ id }, j) => {
                                    const sellOrder = sellOrders.find((other) => other.id === id);
                                    // A Pedido can leave the row before the form is reset, as when another user serves it
                                    if (sellOrder === undefined) return null;
                                    return (
                                      <div key={id} className="flex flex-row items-center justify-center gap-2">
                                        {isMerged === true && renderSellOrderProgress(sellOrder)}
                                        <form.Field name={`tagGroups[${i}].sellOrders[${j}].quantity`}>
                                          {(subField) => (
                                            <NumberInput
                                              aria-label={sellOrder.reference}
                                              testId={INPUT_TAG_PART_QUANTITY_TEST_ID}
                                              value={String(subField.state.value)}
                                              onChange={(e) => {
                                                subField.handleChange(Number(e.target.value));
                                                form.setFieldValue(
                                                  `tagGroups[${i}].partQuantity`,
                                                  getUnitsTotal(form.getFieldValue(`tagGroups[${i}].sellOrders`) ?? []),
                                                );
                                              }}
                                            />
                                          )}
                                        </form.Field>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <form.Subscribe
                                selector={(state) => [state.values.tagGroups[i]] as const}
                                children={([tagGroup]) => tagGroup.partQuantity * tagGroup.tagQuantity}
                              />
                            </TableCell>
                            <TableCell className="text-center">
                              <Button
                                variant="destructive"
                                size="icon"
                                title={REMOVE_LABEL_GROUP_LABEL}
                                onClick={() => {
                                  field.removeValue(i);
                                }}
                                disabled={isOnly}
                              >
                                <Trash2Icon />
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                        if (isMerged === true || sellOrders === undefined) {
                          return field.state.value.map((_, i) => renderRow(i, field.state.value.length === 1));
                        }
                        return sellOrders.map((sellOrder) => {
                          const indexes = field.state.value.flatMap((group, i) =>
                            group.sellOrders?.[0]?.id === sellOrder.id ? [i] : [],
                          );
                          return (
                            <Fragment key={sellOrder.id}>
                              <TableRow>
                                <TableCell colSpan={4} className="font-bold">
                                  <div className="flex flex-row items-center justify-between gap-2">
                                    {renderSellOrderProgress(sellOrder)}
                                    <Button
                                      testId={BUTTON_ADD_TAG_GROUP_TEST_ID}
                                      variant="success"
                                      onClick={() => {
                                        const left = Math.max(
                                          0,
                                          sellOrder.quantity - getSellOrderTagsTotal(field.state.value, sellOrder.id) ||
                                            0,
                                        );
                                        // After the other tags of the Pedido, as the tags are printed in this order
                                        field.insertValue(indexes.at(-1)! + 1, {
                                          partQuantity: left,
                                          tagQuantity: 1,
                                          sellOrders: [{ id: sellOrder.id, quantity: left }],
                                        });
                                      }}
                                    >
                                      <PlusIcon /> {ADD_LABEL_GROUP_LABEL}
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                              {indexes.map((i) => renderRow(i, indexes.length === 1))}
                            </Fragment>
                          );
                        });
                      }}
                    />
                  </TableBody>
                </Table>
                <div className="flex flex-row flex-wrap items-center gap-2">
                  <form.Subscribe
                    selector={(state) => state.values.mergeSellOrders}
                    children={(isMerged) =>
                      (isMerged === true || sellOrders === undefined) && (
                        <Button
                          testId={BUTTON_ADD_TAG_GROUP_TEST_ID}
                          variant="success"
                          onClick={() => {
                            if (sellOrders === undefined) {
                              field.pushValue({ partQuantity: 0, tagQuantity: 1 });
                              return;
                            }
                            // It starts with the units of each Pedido that the other tags do not hold yet
                            field.pushValue(
                              getMergedTagGroup(
                                sellOrders.map(({ id, quantity }) => ({
                                  id,
                                  quantity: Math.max(0, quantity - getSellOrderTagsTotal(field.state.value, id) || 0),
                                })),
                              ),
                            );
                          }}
                          className="mx-auto w-fit"
                        >
                          <PlusIcon /> {ADD_LABEL_GROUP_LABEL}
                        </Button>
                      )
                    }
                  />
                  <form.Subscribe
                    selector={(state) => [state.values.tagGroups] as const}
                    children={([tagGroups]) => (
                      <span className="ml-auto text-right font-bold">Total: {getTagsTotal(tagGroups)} unidades</span>
                    )}
                  />
                </div>
              </>
            )}
          />
          <DialogFooter>
            <ComboboxPrinter printControls={printControls} />
            <form.ButtonSubmit
              icon={<PrinterIcon />}
              customText={PRINT_LABEL}
              disableIfPristine={false}
              disabled={printControls.isBusy}
              onClick={async () => {
                const count = form.state.values.tagGroups.reduce((total, { tagQuantity }) => total + tagQuantity, 0);
                if (count > MAX_UNCONFIRMED_TAGS) {
                  setTagsToConfirm(count);
                  return;
                }
                await form.handleSubmit();
              }}
            />
          </DialogFooter>
          <AlertDialog open={tagsToConfirm !== undefined} onOpenChange={(open) => !open && setTagsToConfirm(undefined)}>
            <AlertDialogContent data-testid={DIALOG_CONFIRM_PRINT_TAGS_TEST_ID}>
              <AlertDialogTitle>{PRINT_LABELS_TITLE}</AlertDialogTitle>
              <AlertDialogDescription>{getPrintTagsConfirmationMessage(tagsToConfirm ?? 0)}</AlertDialogDescription>
              <AlertDialogFooter>
                <AlertDialogAction testId={BUTTON_CANCEL_TEST_ID}>
                  <XIcon />
                  {CANCEL_LABEL}
                </AlertDialogAction>
                <AlertDialogAction variant="success" onClick={async () => form.handleSubmit()}>
                  <PrinterIcon />
                  {PRINT_LABEL}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </FormContextProvider>
      </DialogContent>
    </Dialog>
  );
}
