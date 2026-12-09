import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import DialogQueryError from "@/components/dialog/query-error";
import FormUser from "@/form/forms/user";
import useFormMode from "@/form/hooks/use-form-mode";
import useUserForm from "@/form/hooks/use-user";
import useValuesWhileOpen from "@/form/hooks/use-values-while-open";
import { DIALOG_CREATE_EDIT_USER_TEST_ID, DIALOG_ERROR_GET_USER_BY_ID_QUERY_TEST_ID } from "@/lib/test-ids";
import {
  USER_CREATE_TITLE,
  USER_EDIT_ERROR_TITLE,
  USER_EDIT_TITLE,
  USER_FETCH_ERROR_MESSAGE,
} from "@/messages/backoffice";
import { FormMode } from "@/types";

interface CreateEditUserDialogProps {
  editUserId?: number;
  createUser?: boolean;
}

export default function CreateEditUserDialog(searchProps: CreateEditUserDialogProps) {
  const navigate = useNavigate();

  const open = searchProps.createUser === true || searchProps.editUserId !== undefined;
  const { createUser, editUserId } = useValuesWhileOpen(open, searchProps);

  const formMode = useFormMode({ create: createUser, edit: editUserId !== undefined });

  const onClose = useCallback(
    async () =>
      navigate({
        search: (prev) => ({ ...prev, createUser: undefined, editUserId: undefined }),
        to: ".",
      }),
    [navigate],
  );

  const { form, validationSchema, isLoading, getUserByIdError } = useUserForm({
    editUserId,
    formMode,
    onSubmit: onClose,
  });

  if (open && getUserByIdError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_USER_BY_ID_QUERY_TEST_ID}
        title={USER_EDIT_ERROR_TITLE}
        errorMessage={USER_FETCH_ERROR_MESSAGE}
        onClose={onClose}
      />
    );
  }

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_EDIT_USER_TEST_ID}
      form={form}
      formMode={formMode}
      validationSchema={validationSchema}
      open={open}
      onClose={onClose}
      isLoading={isLoading}
      title={
        formMode === FormMode.Create ? USER_CREATE_TITLE : formMode === FormMode.Update ? USER_EDIT_TITLE : undefined
      }
    >
      <FormUser />
    </MaintenanceDialog>
  );
}
