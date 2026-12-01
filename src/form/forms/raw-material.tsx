import { useFormContext } from "@/form";
import {
  DIALOG_CREATE_EDIT_RAW_MATERIAL_DENSITY_TEST_ID,
  DIALOG_CREATE_EDIT_RAW_MATERIAL_NAME_TEST_ID,
  DIALOG_CREATE_EDIT_RAW_MATERIAL_PRICE_TEST_ID,
} from "@/lib/test-ids";
import { NAME_LABEL } from "@/messages/common";
import { RAW_MATERIAL_DENSITY_LABEL, RAW_MATERIAL_PRICE_LABEL } from "@/messages/material";

export default function FormRawMaterial() {
  const { form } = useFormContext();
  return (
    <>
      <form.AppField
        name="name"
        children={(field) => <field.TextInput id={DIALOG_CREATE_EDIT_RAW_MATERIAL_NAME_TEST_ID} label={NAME_LABEL} />}
      />
      <form.AppField
        name="price"
        children={(field) => (
          <field.PriceInput id={DIALOG_CREATE_EDIT_RAW_MATERIAL_PRICE_TEST_ID} label={RAW_MATERIAL_PRICE_LABEL} />
        )}
      />
      <form.AppField
        name="density"
        children={(field) => (
          <field.DecimalInput
            id={DIALOG_CREATE_EDIT_RAW_MATERIAL_DENSITY_TEST_ID}
            label={RAW_MATERIAL_DENSITY_LABEL}
            suffix=" g/cm³"
            decimalScale={3}
          />
        )}
      />
    </>
  );
}
