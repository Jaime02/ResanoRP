import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import DialogQueryError from "@/components/dialog/query-error";
import FormPaymentMethod from "@/form/forms/payment-method";
import useFormMode from "@/form/hooks/use-form-mode";
import usePaymentMethodForm from "@/form/hooks/use-payment-method";
import useValuesWhileOpen from "@/form/hooks/use-values-while-open";
import {
  DIALOG_CREATE_EDIT_PAYMENT_METHOD_TEST_ID,
  DIALOG_ERROR_GET_PAYMENT_METHOD_BY_ID_QUERY_TEST_ID,
} from "@/lib/test-ids";
import {
  PAYMENT_METHOD_CREATE_TITLE,
  PAYMENT_METHOD_EDIT_ERROR_TITLE,
  PAYMENT_METHOD_EDIT_TITLE,
  PAYMENT_METHOD_FETCH_ERROR_MESSAGE,
} from "@/messages/payment-method";
import { FormMode } from "@/types";

interface CreateEditPaymentMethodDialogProps {
  editPaymentMethodId?: number;
  createPaymentMethod?: boolean;
}

export default function CreateEditPaymentMethodDialog(searchProps: CreateEditPaymentMethodDialogProps) {
  const navigate = useNavigate();

  const open = searchProps.createPaymentMethod === true || searchProps.editPaymentMethodId !== undefined;
  const { createPaymentMethod, editPaymentMethodId } = useValuesWhileOpen(open, searchProps);

  const formMode = useFormMode({ create: createPaymentMethod, edit: editPaymentMethodId !== undefined });

  const onClose = useCallback(
    async () =>
      navigate({
        search: (prev) => ({
          ...prev,
          createPaymentMethod: undefined,
          editPaymentMethodId: undefined,
        }),
        to: ".",
      }),
    [navigate],
  );

  const { form, validationSchema, isLoading, getPaymentMethodByIdError } = usePaymentMethodForm({
    editPaymentMethodId,
    formMode,
    onSubmit: onClose,
  });

  if (open && getPaymentMethodByIdError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_PAYMENT_METHOD_BY_ID_QUERY_TEST_ID}
        title={PAYMENT_METHOD_EDIT_ERROR_TITLE}
        errorMessage={PAYMENT_METHOD_FETCH_ERROR_MESSAGE}
        onClose={onClose}
      />
    );
  }

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_EDIT_PAYMENT_METHOD_TEST_ID}
      form={form}
      formMode={formMode}
      validationSchema={validationSchema}
      open={open}
      onClose={onClose}
      isLoading={isLoading}
      title={
        formMode === FormMode.Create
          ? PAYMENT_METHOD_CREATE_TITLE
          : formMode === FormMode.Update
            ? PAYMENT_METHOD_EDIT_TITLE
            : undefined
      }
    >
      <FormPaymentMethod />
    </MaintenanceDialog>
  );
}
