import { SendIcon } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { FormContextProvider } from "@/form";
import useSendPartTreatmentForm from "@/form/hooks/use-send-part-treatment";
import { resetForm } from "@/form/utils";
import {
  BUTTON_CONFIRM_SEND_PART_TREATMENT_TEST_ID,
  BUTTON_SEND_PART_TREATMENT_TEST_ID,
  DIALOG_SEND_PART_TREATMENT_TEST_ID,
  INPUT_SEND_PART_TREATMENT_QUANTITY_TEST_ID,
  PICKER_SEND_PART_TREATMENT_TEST_ID,
} from "@/lib/test-ids";
import { PART_LABEL, QUANTITY_LABEL } from "@/messages/common";
import { SEND_LABEL, SEND_PART_TO_TREATMENT_WITHOUT_ORDER_TITLE, SEND_WITHOUT_ORDER_LABEL } from "@/messages/treatment";
import type { TPartFilters } from "@/schemas/part";
import { TablePartPickerMode } from "@/types";

const COATED_PART_FILTERS: TPartFilters = [{ id: "hasCoating", value: true }];

export default function DialogSendPartTreatment() {
  const [isOpen, setIsOpen] = useState(false);

  const { form, formMode, isLoading, validationSchema } = useSendPartTreatmentForm({
    onSubmit: async () => setIsOpen(false),
  });

  const onOpenChange = (open: boolean) => {
    setIsOpen(open);
    resetForm(form);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogTrigger data-testid={BUTTON_SEND_PART_TREATMENT_TEST_ID} variant="secondary">
        <SendIcon /> {SEND_WITHOUT_ORDER_LABEL}
      </DialogTrigger>
      <DialogContent data-testid={DIALOG_SEND_PART_TREATMENT_TEST_ID} isLoading={isLoading}>
        <FormContextProvider form={form} formMode={formMode} isLoading={isLoading} validationSchema={validationSchema}>
          <DialogHeader>
            <DialogTitle>{SEND_PART_TO_TREATMENT_WITHOUT_ORDER_TITLE}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-row items-end gap-3">
            <form.AppField
              name="partId"
              children={(field) => (
                <field.PickerPart
                  id={PICKER_SEND_PART_TREATMENT_TEST_ID}
                  testId={PICKER_SEND_PART_TREATMENT_TEST_ID}
                  label={PART_LABEL}
                  pickerMode={TablePartPickerMode.PickParts}
                  defaultFilters={COATED_PART_FILTERS}
                  onRowSelect={(row) => field.handleChange(row?.partId ?? null)}
                />
              )}
            />
            <form.AppField
              name="quantity"
              children={(field) => (
                <field.NumberInput
                  id={INPUT_SEND_PART_TREATMENT_QUANTITY_TEST_ID}
                  testId={INPUT_SEND_PART_TREATMENT_QUANTITY_TEST_ID}
                  label={QUANTITY_LABEL}
                />
              )}
            />
          </div>
          <DialogFooter>
            <form.ButtonSubmit
              testId={BUTTON_CONFIRM_SEND_PART_TREATMENT_TEST_ID}
              icon={<SendIcon />}
              customText={SEND_LABEL}
            />
          </DialogFooter>
        </FormContextProvider>
      </DialogContent>
    </Dialog>
  );
}
