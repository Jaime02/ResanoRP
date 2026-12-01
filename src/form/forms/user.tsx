import { useFormContext } from "@/form";
import { DIALOG_CREATE_EDIT_USER_IP_TEST_ID, DIALOG_CREATE_EDIT_USER_NAME_TEST_ID } from "@/lib/test-ids";
import { IP_LABEL } from "@/messages/backoffice";
import { NAME_LABEL } from "@/messages/common";

export default function FormUser() {
  const { form } = useFormContext();
  return (
    <>
      <form.AppField
        name="name"
        children={(field) => <field.TextInput id={DIALOG_CREATE_EDIT_USER_NAME_TEST_ID} label={NAME_LABEL} />}
      />
      <form.AppField
        name="ip"
        children={(field) => <field.TextInput id={DIALOG_CREATE_EDIT_USER_IP_TEST_ID} label={IP_LABEL} />}
      />
    </>
  );
}
