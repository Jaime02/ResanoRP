import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import DialogQueryError from "@/components/dialog/query-error";
import FormDeliveryMethod from "@/form/forms/delivery-method";
import useDeliveryMethodForm from "@/form/hooks/use-delivery-method";
import useFormMode from "@/form/hooks/use-form-mode";
import useValuesWhileOpen from "@/form/hooks/use-values-while-open";
import {
  DIALOG_CREATE_EDIT_DELIVERY_METHOD_TEST_ID,
  DIALOG_ERROR_GET_DELIVERY_METHOD_BY_ID_QUERY_TEST_ID,
} from "@/lib/test-ids";
import {
  DELIVERY_METHOD_CREATE_TITLE,
  DELIVERY_METHOD_EDIT_ERROR_TITLE,
  DELIVERY_METHOD_EDIT_TITLE,
  DELIVERY_METHOD_FETCH_ERROR_MESSAGE,
} from "@/messages/delivery-method";
import { FormMode } from "@/types";

interface CreateEditDeliveryMethodDialogProps {
  createDeliveryMethod?: boolean;
  editDeliveryMethodId?: number;
}

export default function CreateEditDeliveryMethodDialog(searchProps: CreateEditDeliveryMethodDialogProps) {
  const navigate = useNavigate();

  const open = searchProps.createDeliveryMethod === true || searchProps.editDeliveryMethodId !== undefined;
  const { createDeliveryMethod, editDeliveryMethodId } = useValuesWhileOpen(open, searchProps);

  const formMode = useFormMode({ create: createDeliveryMethod, edit: editDeliveryMethodId !== undefined });

  const onClose = useCallback(
    async () =>
      navigate({
        search: (prev) => ({
          ...prev,
          createDeliveryMethod: undefined,
          editDeliveryMethodId: undefined,
        }),
        to: ".",
      }),
    [navigate],
  );

  const { form, validationSchema, isLoading, getDeliveryMethodByIdError } = useDeliveryMethodForm({
    editDeliveryMethodId,
    formMode,
    onSubmit: onClose,
  });

  if (open && getDeliveryMethodByIdError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_DELIVERY_METHOD_BY_ID_QUERY_TEST_ID}
        title={DELIVERY_METHOD_EDIT_ERROR_TITLE}
        errorMessage={DELIVERY_METHOD_FETCH_ERROR_MESSAGE}
        onClose={onClose}
      />
    );
  }

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_EDIT_DELIVERY_METHOD_TEST_ID}
      open={open}
      form={form}
      formMode={formMode}
      validationSchema={validationSchema}
      onClose={onClose}
      isLoading={isLoading}
      title={
        formMode === FormMode.Create
          ? DELIVERY_METHOD_CREATE_TITLE
          : formMode === FormMode.Update
            ? DELIVERY_METHOD_EDIT_TITLE
            : undefined
      }
    >
      <FormDeliveryMethod />
    </MaintenanceDialog>
  );
}
