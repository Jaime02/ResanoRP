import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import DialogQueryError from "@/components/dialog/query-error";
import FormDeliveryNote from "@/form/forms/delivery-note";
import useDeliveryNoteForm from "@/form/hooks/use-delivery-note";
import useFormMode from "@/form/hooks/use-form-mode";
import useValuesWhileOpen from "@/form/hooks/use-values-while-open";
import {
  DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID,
  DIALOG_ERROR_GET_DELIVERY_NOTE_BY_ID_QUERY_TEST_ID,
} from "@/lib/test-ids";
import {
  DELIVERY_NOTE_CREATE_TITLE,
  DELIVERY_NOTE_EDIT_ERROR_TITLE,
  DELIVERY_NOTE_EDIT_TITLE,
  DELIVERY_NOTE_FETCH_ERROR_MESSAGE,
} from "@/messages/delivery-note";
import { FormMode } from "@/types";
import type { BaseDeliveryNoteSerialized } from "@/types/delivery-note";

interface CreateEditDeliveryNoteDialogProps {
  createDeliveryNote?: boolean;
  createDeliveryNoteLine?: boolean;
  editDeliveryNoteId?: number;
  fillDeliveryNoteGapId?: number;
  printTagDeliveryNoteLineId?: number;
}

export default function CreateEditDeliveryNoteDialog({
  createDeliveryNoteLine,
  printTagDeliveryNoteLineId,
  ...searchProps
}: CreateEditDeliveryNoteDialogProps) {
  const navigate = useNavigate();

  const open = searchProps.createDeliveryNote === true || searchProps.editDeliveryNoteId !== undefined;
  const { createDeliveryNote, editDeliveryNoteId, fillDeliveryNoteGapId } = useValuesWhileOpen(open, searchProps);

  const requestedFormMode = useFormMode({ create: createDeliveryNote, edit: editDeliveryNoteId !== undefined });

  const onClose = useCallback(
    async () =>
      navigate({
        search: (prev) => ({
          ...prev,
          createDeliveryNote: undefined,
          editDeliveryNoteId: undefined,
          fillDeliveryNoteGapId: undefined,
        }),
        to: ".",
      }),
    [navigate],
  );

  const onSubmit = useCallback(
    async (deliveryNote: BaseDeliveryNoteSerialized) => {
      if (requestedFormMode === FormMode.Update) {
        await onClose();
        return;
      }
      if (requestedFormMode === FormMode.Create) {
        await navigate({
          search: (prev) => ({
            ...prev,
            createDeliveryNote: undefined,
            editDeliveryNoteId: deliveryNote.id,
            fillDeliveryNoteGapId: undefined,
          }),
          to: ".",
        });
        return;
      }
    },
    [requestedFormMode, navigate, onClose],
  );

  const { form, formMode, validationSchema, deliveryNote, isLoading, getDeliveryNoteByIdError } = useDeliveryNoteForm({
    deliveryNoteId: editDeliveryNoteId,
    fillDeliveryNoteGapId,
    requestedFormMode,
    onSubmit,
  });

  if (open && getDeliveryNoteByIdError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_DELIVERY_NOTE_BY_ID_QUERY_TEST_ID}
        title={DELIVERY_NOTE_EDIT_ERROR_TITLE}
        errorMessage={DELIVERY_NOTE_FETCH_ERROR_MESSAGE}
        onClose={onClose}
      />
    );
  }

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID}
      open={open}
      title={formMode === FormMode.Create ? DELIVERY_NOTE_CREATE_TITLE : DELIVERY_NOTE_EDIT_TITLE}
      form={form}
      formMode={formMode}
      onClose={onClose}
      isLoading={isLoading}
      validationSchema={validationSchema}
      layoutClassName="flex-col"
    >
      <FormDeliveryNote
        deliveryNote={deliveryNote}
        createDeliveryNoteLine={createDeliveryNoteLine}
        printTagDeliveryNoteLineId={printTagDeliveryNoteLineId}
      />
    </MaintenanceDialog>
  );
}
