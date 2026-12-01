import { useFormContext } from "@/form";
import {
  COMBOBOX_CLIENT_DIALOG_CREATE_EDIT_PART_REFERENCE_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  INPUT_CLIENT_DESCRIPTION_EDIT_PART_REFERENCE_DIALOG_TEST_ID,
  INPUT_REFERENCE_EDIT_PART_REFERENCE_DIALOG_TEST_ID,
  INPUT_REFERENCE_TEST_ID,
} from "@/lib/test-ids";
import { REFERENCE_LABEL } from "@/messages/common";
import { CLIENT_REFERENCE_DESCRIPTION_LABEL } from "@/messages/part";

export default function FormPartReference() {
  const { form } = useFormContext();
  return (
    <>
      <form.AppField
        name="reference"
        children={(field) => (
          <field.TextInput
            id={INPUT_REFERENCE_EDIT_PART_REFERENCE_DIALOG_TEST_ID}
            testId={INPUT_REFERENCE_TEST_ID}
            label={REFERENCE_LABEL}
          />
        )}
      />
      <form.AppField
        name="clientDescription"
        children={(field) => (
          <field.TextInput
            id={INPUT_CLIENT_DESCRIPTION_EDIT_PART_REFERENCE_DIALOG_TEST_ID}
            label={CLIENT_REFERENCE_DESCRIPTION_LABEL}
          />
        )}
      />
      <form.AppField
        name="clientId"
        children={(field) => (
          <field.ClientCombobox
            testId={COMBOBOX_CLIENT_TEST_ID}
            id={COMBOBOX_CLIENT_DIALOG_CREATE_EDIT_PART_REFERENCE_TEST_ID}
            nullable
          />
        )}
      />
    </>
  );
}
