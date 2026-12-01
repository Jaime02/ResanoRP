import { useFormContext } from "@/form";
import { DIALOG_CREATE_EDIT_COATING_NAME_TEST_ID } from "@/lib/test-ids";
import { NAME_LABEL } from "@/messages/common";

export default function FormCoating() {
  const { form } = useFormContext();
  return (
    <form.AppField
      name="name"
      children={(field) => <field.TextInput id={DIALOG_CREATE_EDIT_COATING_NAME_TEST_ID} label={NAME_LABEL} />}
    />
  );
}
