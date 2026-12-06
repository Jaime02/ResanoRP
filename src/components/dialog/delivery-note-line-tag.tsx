import { useNavigate } from "@tanstack/react-router";
import { PlusIcon, PrinterIcon, Trash2Icon } from "lucide-react";
import { useCallback } from "react";

import { ComboboxPrinter } from "@/components/print/print-controls";
import { usePrintControls } from "@/components/print/use-print-controls";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import NumberInput from "@/components/ui/number-input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormContextProvider } from "@/form";
import usePartTagForm from "@/form/hooks/use-delivery-note-line-tag";
import {
  BUTTON_ADD_TAG_GROUP_TEST_ID,
  DIALOG_TAG_PRINT_CONTENT_TEST_ID,
  INPUT_TAG_PART_QUANTITY_TEST_ID,
} from "@/lib/test-ids";
import { NO_PRINT_TAG_SEARCH } from "@/lib/use-drop-print-tag-search";
import { ACTIONS_LABEL, PRINT_LABEL, TOTAL_LABEL } from "@/messages/common";
import {
  ADD_LABEL_GROUP_LABEL,
  LABELS_LABEL,
  PRINT_LABELS_TITLE,
  REMOVE_LABEL_GROUP_LABEL,
  UNITS_PER_LABEL_LABEL,
} from "@/messages/delivery-note";
import type { TPrintTagPartSellOrderLines } from "@/schemas/delivery-note-line";
import { FormMode } from "@/types";

interface DialogPartTagProps {
  printTagDeliveryNoteLineId?: number;
  printTagSellOrderLines?: TPrintTagPartSellOrderLines;
  partQuantity?: number;
}

export default function DialogPartTag({
  printTagDeliveryNoteLineId,
  printTagSellOrderLines,
  partQuantity,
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
    defaultPartQuantity: partQuantity,
    printControls,
    onSubmit: onClose,
  });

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
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableHeader>{UNITS_PER_LABEL_LABEL}</TableHeader>
                      <TableHeader>{LABELS_LABEL}</TableHeader>
                      <TableHeader>{TOTAL_LABEL}</TableHeader>
                      <TableHeader>{ACTIONS_LABEL}</TableHeader>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {field.state.value.map((_, i) => (
                      <TableRow key={i}>
                        <TableCell className="text-center">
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
                        </TableCell>
                        <TableCell className="text-center">
                          <form.Field name={`tagGroups[${i}].tagQuantity`}>
                            {(subField) => (
                              <NumberInput
                                value={String(subField.state.value)}
                                onChange={(e) => {
                                  subField.handleChange(Number(e.target.value));
                                }}
                              />
                            )}
                          </form.Field>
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
                            disabled={field.state.value.length === 1}
                          >
                            <Trash2Icon />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="flex flex-row items-center gap-2">
                  <Button
                    testId={BUTTON_ADD_TAG_GROUP_TEST_ID}
                    variant="success"
                    onClick={() => {
                      field.pushValue({ partQuantity: 0, tagQuantity: 1 });
                    }}
                    className="mx-auto w-fit"
                  >
                    <PlusIcon /> {ADD_LABEL_GROUP_LABEL}
                  </Button>
                  <form.Subscribe
                    selector={(state) => [state.values.tagGroups] as const}
                    children={([tagGroups]) => (
                      <span className="text-right font-bold">
                        Total:{" "}
                        {tagGroups.reduce((total, tagGroup) => total + tagGroup.partQuantity * tagGroup.tagQuantity, 0)}{" "}
                        unidades
                      </span>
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
            />
          </DialogFooter>
        </FormContextProvider>
      </DialogContent>
    </Dialog>
  );
}
