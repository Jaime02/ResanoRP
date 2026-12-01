import { useFormContext } from "@/form";
import {
  DIALOG_CREATE_EDIT_MACHINE_MAX_DIAMETER_TEST_ID,
  DIALOG_CREATE_EDIT_MACHINE_MIN_DIAMETER_TEST_ID,
  DIALOG_CREATE_EDIT_MACHINE_NAME_TEST_ID,
} from "@/lib/test-ids";
import { NAME_LABEL } from "@/messages/common";
import { MACHINE_MAX_DIAMETER_LABEL, MACHINE_MIN_DIAMETER_LABEL } from "@/messages/machine";

export default function FormMachine() {
  const { form } = useFormContext();
  return (
    <>
      <form.AppField
        name="name"
        children={(field) => <field.TextInput id={DIALOG_CREATE_EDIT_MACHINE_NAME_TEST_ID} label={NAME_LABEL} />}
      />
      <form.AppField
        name="minDiameter"
        children={(field) => (
          <field.NumberInput
            id={DIALOG_CREATE_EDIT_MACHINE_MIN_DIAMETER_TEST_ID}
            label={MACHINE_MIN_DIAMETER_LABEL}
            suffix=" mm"
          />
        )}
      />
      <form.AppField
        name="maxDiameter"
        children={(field) => (
          <field.NumberInput
            id={DIALOG_CREATE_EDIT_MACHINE_MAX_DIAMETER_TEST_ID}
            label={MACHINE_MAX_DIAMETER_LABEL}
            suffix=" mm"
          />
        )}
      />
    </>
  );
}
