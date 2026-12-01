import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useFormContext } from "@/form";
import FormPartPriceFields from "@/form/forms/part-price-fields";
import {
  CHECKBOX_CUSTOM_LINE_TEST_ID,
  DIALOG_CREATE_SELL_ORDER_LINE_DESCRIPTION_TEST_ID,
  DIALOG_CREATE_SELL_ORDER_LINE_NOTES_TEST_ID,
  DIALOG_CREATE_SELL_ORDER_LINE_PART_TEST_ID,
  DIALOG_CREATE_SELL_ORDER_LINE_REQUESTED_DELIVERY_DATE_TEST_ID,
  DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID,
} from "@/lib/test-ids";
import { DESCRIPTION_LABEL, NOTES_LABEL } from "@/messages/common";
import { LINE_WITHOUT_REFERENCE_LABEL, REQUESTED_DELIVERY_DATE_LABEL } from "@/messages/sell-order";
import { TablePartPickerMode } from "@/types";

interface FormSellOrderLineProps {
  currentClientId?: number | null;
  editPartPriceId?: number;
  isCustomLine: boolean;
  changeIsCustomLine: (isCustomLine: boolean) => void;
}

export default function FormSellOrderLine({
  currentClientId,
  editPartPriceId,
  isCustomLine,
  changeIsCustomLine,
}: FormSellOrderLineProps) {
  const { form, isLoading } = useFormContext();

  return (
    <>
      <Label className="flex flex-row items-center gap-2">
        <Checkbox
          testId={CHECKBOX_CUSTOM_LINE_TEST_ID}
          checked={isCustomLine}
          onCheckedChange={changeIsCustomLine}
          disabled={isLoading}
        />
        {LINE_WITHOUT_REFERENCE_LABEL}
      </Label>
      {isCustomLine ? (
        <form.AppField
          name="description"
          children={(field) => (
            <field.TextInput id={DIALOG_CREATE_SELL_ORDER_LINE_DESCRIPTION_TEST_ID} label={DESCRIPTION_LABEL} />
          )}
        />
      ) : (
        <form.AppField
          name="partReferenceId"
          children={(field) => (
            <field.PickerPart
              id={DIALOG_CREATE_SELL_ORDER_LINE_PART_TEST_ID}
              currentClientId={currentClientId}
              pickerMode={TablePartPickerMode.PickReferences}
              onRowSelect={(params) => {
                form.setFieldValue("partReferenceId", params?.partReferenceId ?? null);
                form.setFieldValue("partId", params?.partId ?? null);
              }}
            />
          )}
        />
      )}
      <FormPartPriceFields
        idPrefix={DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID}
        priceFieldName="partPrice"
        currentClientId={currentClientId}
        editPartPriceId={editPartPriceId}
        isCustomLine={isCustomLine}
      />
      <form.AppField
        name="requestedDeliveryDate"
        children={(field) => (
          <field.DateInput
            id={DIALOG_CREATE_SELL_ORDER_LINE_REQUESTED_DELIVERY_DATE_TEST_ID}
            label={REQUESTED_DELIVERY_DATE_LABEL}
            disabled={isLoading}
          />
        )}
      />
      <form.AppField
        name="notes"
        children={(field) => (
          <field.TextareaInput id={DIALOG_CREATE_SELL_ORDER_LINE_NOTES_TEST_ID} label={NOTES_LABEL} />
        )}
      />
    </>
  );
}
