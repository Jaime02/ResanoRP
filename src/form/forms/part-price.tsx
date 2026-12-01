import { useFormContext } from "@/form";
import {
  COMBOBOX_CLIENT_TEST_ID,
  INPUT_CLIENT_CREATE_EDIT_PART_PRICE_DIALOG_TEST_ID,
  INPUT_CREATED_AT_CREATE_EDIT_PART_PRICE_DIALOG_TEST_ID,
  INPUT_PRICE_CREATE_EDIT_PART_PRICE_DIALOG_TEST_ID,
  INPUT_QUANTITY_CREATE_EDIT_PART_PRICE_DIALOG_TEST_ID,
} from "@/lib/test-ids";
import { PRICE_LABEL, QUANTITY_LABEL } from "@/messages/common";

interface FormPartPriceProps {
  showClient?: boolean;
}

export default function FormPartPrice({ showClient = true }: FormPartPriceProps) {
  const { form } = useFormContext();
  return (
    <>
      <div className="flex flex-row gap-2">
        <form.AppField
          name="price"
          children={(field) => (
            <field.PriceInput id={INPUT_PRICE_CREATE_EDIT_PART_PRICE_DIALOG_TEST_ID} label={PRICE_LABEL} />
          )}
        />
        <form.AppField
          name="quantity"
          children={(field) => (
            <field.NumberInput id={INPUT_QUANTITY_CREATE_EDIT_PART_PRICE_DIALOG_TEST_ID} label={QUANTITY_LABEL} />
          )}
        />
      </div>
      {showClient && (
        <form.AppField
          name="clientId"
          children={(field) => (
            <field.ClientCombobox
              testId={COMBOBOX_CLIENT_TEST_ID}
              id={INPUT_CLIENT_CREATE_EDIT_PART_PRICE_DIALOG_TEST_ID}
              nullable
            />
          )}
        />
      )}
      <form.AppField
        name="createdAt"
        children={(field) => <field.DateInput id={INPUT_CREATED_AT_CREATE_EDIT_PART_PRICE_DIALOG_TEST_ID} />}
      />
    </>
  );
}
