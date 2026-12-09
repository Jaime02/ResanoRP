import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import DialogQueryError from "@/components/dialog/query-error";
import FormPartReference from "@/form/forms/part-reference";
import useFormMode from "@/form/hooks/use-form-mode";
import usePartReferenceForm from "@/form/hooks/use-part-reference";
import useValuesWhileOpen from "@/form/hooks/use-values-while-open";
import {
  DIALOG_CREATE_EDIT_PART_REFERENCE_TEST_ID,
  DIALOG_ERROR_GET_PART_REFERENCE_BY_ID_QUERY_TEST_ID,
} from "@/lib/test-ids";
import {
  PART_REFERENCE_CREATE_TITLE,
  PART_REFERENCE_EDIT_ERROR_TITLE,
  PART_REFERENCE_EDIT_TITLE,
  PART_REFERENCE_FETCH_ERROR_MESSAGE,
} from "@/messages/part";
import type { TPartForm } from "@/queries/part";
import { FormMode } from "@/types";

interface EditPartReferenceDialogProps {
  createPartReference?: boolean;
  editingPartReference?: TPartForm["references"][number];
  isEditingPartReferenceMissing: boolean;
  editingPartId?: number;
}

export default function CreateEditPartReferenceDialog({
  isEditingPartReferenceMissing,
  editingPartId,
  ...searchProps
}: EditPartReferenceDialogProps) {
  const navigate = useNavigate();

  const open =
    (searchProps.createPartReference === true || searchProps.editingPartReference !== undefined) &&
    editingPartId !== undefined;
  const { createPartReference, editingPartReference } = useValuesWhileOpen(open, searchProps);

  const requestedFormMode = useFormMode({ create: createPartReference, edit: Boolean(editingPartReference) });

  const onClose = useCallback(
    async () =>
      navigate({
        search: (prev) => ({
          ...prev,
          createPartReference: undefined,
          editPartReferenceId: undefined,
        }),
        to: ".",
      }),
    [navigate],
  );

  const { form, formMode, validationSchema, isLoading } = usePartReferenceForm({
    controlledPartReference: editingPartReference,
    editingPartId,
    requestedFormMode,
    onSubmit: onClose,
  });

  if (isEditingPartReferenceMissing) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_PART_REFERENCE_BY_ID_QUERY_TEST_ID}
        title={PART_REFERENCE_EDIT_ERROR_TITLE}
        errorMessage={PART_REFERENCE_FETCH_ERROR_MESSAGE}
        onClose={onClose}
      />
    );
  }

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_EDIT_PART_REFERENCE_TEST_ID}
      form={form}
      formMode={formMode}
      open={open}
      onClose={onClose}
      isLoading={isLoading}
      validationSchema={validationSchema}
      title={
        formMode === FormMode.Create
          ? PART_REFERENCE_CREATE_TITLE
          : formMode === FormMode.Update
            ? PART_REFERENCE_EDIT_TITLE
            : undefined
      }
    >
      <FormPartReference />
    </MaintenanceDialog>
  );
}
