import { useFormContext } from "@/form";
import {
  DIALOG_CREATE_EDIT_PAYMENT_METHOD_GENERATES_RECEIPT_TEST_ID,
  DIALOG_CREATE_EDIT_PAYMENT_METHOD_NAME_TEST_ID,
  DIALOG_CREATE_EDIT_PAYMENT_METHOD_PAYMENT_DEADLINE_DAYS_TEST_ID,
} from "@/lib/test-ids";
import { NAME_LABEL } from "@/messages/common";
import { PAYMENT_METHOD_DUE_DAYS_LABEL, PAYMENT_METHOD_GENERATES_RECEIPT_LABEL } from "@/messages/payment-method";

export default function FormPaymentMethod() {
  const { form } = useFormContext();
  return (
    <>
      <form.AppField
        name="name"
        children={(field) => <field.TextInput id={DIALOG_CREATE_EDIT_PAYMENT_METHOD_NAME_TEST_ID} label={NAME_LABEL} />}
      />
      <form.AppField
        name="paymentDeadlineDays"
        children={(field) => (
          <field.NumberInput
            id={DIALOG_CREATE_EDIT_PAYMENT_METHOD_PAYMENT_DEADLINE_DAYS_TEST_ID}
            label={PAYMENT_METHOD_DUE_DAYS_LABEL}
            suffix=" días"
          />
        )}
      />
      <form.AppField
        name="generatesReceipt"
        children={(field) => (
          <field.Checkbox
            id={DIALOG_CREATE_EDIT_PAYMENT_METHOD_GENERATES_RECEIPT_TEST_ID}
            label={PAYMENT_METHOD_GENERATES_RECEIPT_LABEL}
          />
        )}
      />
    </>
  );
}
