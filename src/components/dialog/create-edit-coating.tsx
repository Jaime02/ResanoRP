import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import DialogQueryError from "@/components/dialog/query-error";
import FormCoating from "@/form/forms/coating";
import useCoatingForm from "@/form/hooks/use-coating";
import useFormMode from "@/form/hooks/use-form-mode";
import useValuesWhileOpen from "@/form/hooks/use-values-while-open";
import { DIALOG_CREATE_EDIT_COATING_TEST_ID, DIALOG_ERROR_GET_COATING_BY_ID_QUERY_TEST_ID } from "@/lib/test-ids";
import {
  COATING_CREATE_TITLE,
  COATING_EDIT_ERROR_TITLE,
  COATING_EDIT_TITLE,
  COATING_FETCH_ERROR_MESSAGE,
} from "@/messages/coating";
import { FormMode } from "@/types";

interface CreateEditCoatingDialogProps {
  createCoating?: boolean;
  editCoatingId?: number;
}

export default function CreateEditCoatingDialog(searchProps: CreateEditCoatingDialogProps) {
  const navigate = useNavigate();

  const open = searchProps.createCoating === true || searchProps.editCoatingId !== undefined;
  const { createCoating, editCoatingId } = useValuesWhileOpen(open, searchProps);

  const requestedFormMode = useFormMode({ create: createCoating, edit: editCoatingId !== undefined });

  const onClose = useCallback(
    async () =>
      navigate({
        search: (prev) => ({ ...prev, createCoating: undefined, editCoatingId: undefined }),
        to: ".",
      }),
    [navigate],
  );

  const { form, validationSchema, isLoading, formMode, getCoatingByIdError } = useCoatingForm({
    editCoatingId,
    requestedFormMode,
    onSubmit: onClose,
  });

  if (open && getCoatingByIdError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_COATING_BY_ID_QUERY_TEST_ID}
        title={COATING_EDIT_ERROR_TITLE}
        errorMessage={COATING_FETCH_ERROR_MESSAGE}
        onClose={onClose}
      />
    );
  }

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_EDIT_COATING_TEST_ID}
      open={open}
      form={form}
      formMode={formMode}
      validationSchema={validationSchema}
      onClose={onClose}
      isLoading={isLoading}
      title={
        formMode === FormMode.Create
          ? COATING_CREATE_TITLE
          : formMode === FormMode.Update
            ? COATING_EDIT_TITLE
            : undefined
      }
    >
      <FormCoating />
    </MaintenanceDialog>
  );
}
