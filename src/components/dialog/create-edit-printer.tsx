import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import DialogQueryError from "@/components/dialog/query-error";
import FormPrinter from "@/form/forms/printer";
import useFormMode from "@/form/hooks/use-form-mode";
import usePrinterForm from "@/form/hooks/use-printer";
import useValuesWhileOpen from "@/form/hooks/use-values-while-open";
import { DIALOG_CREATE_EDIT_PRINTER_TEST_ID, DIALOG_ERROR_GET_PRINTER_BY_ID_QUERY_TEST_ID } from "@/lib/test-ids";
import {
  PRINTER_CREATE_TITLE,
  PRINTER_EDIT_ERROR_TITLE,
  PRINTER_EDIT_TITLE,
  PRINTER_FETCH_ERROR_MESSAGE,
} from "@/messages/printer";
import { FormMode } from "@/types";

interface CreateEditPrinterDialogProps {
  createPrinter?: boolean;
  editPrinterId?: number;
}

export default function CreateEditPrinterDialog(searchProps: CreateEditPrinterDialogProps) {
  const navigate = useNavigate();

  const open = searchProps.createPrinter === true || searchProps.editPrinterId !== undefined;
  const { createPrinter, editPrinterId } = useValuesWhileOpen(open, searchProps);

  const formMode = useFormMode({ create: createPrinter, edit: editPrinterId !== undefined });

  const onClose = useCallback(
    async () =>
      navigate({
        search: (prev) => ({
          ...prev,
          createPrinter: undefined,
          editPrinterId: undefined,
        }),
        to: ".",
      }),
    [navigate],
  );

  const { form, validationSchema, isLoading, getPrinterByIdError } = usePrinterForm({
    editPrinterId,
    formMode,
    onSubmit: onClose,
  });

  if (open && getPrinterByIdError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_PRINTER_BY_ID_QUERY_TEST_ID}
        title={PRINTER_EDIT_ERROR_TITLE}
        errorMessage={PRINTER_FETCH_ERROR_MESSAGE}
        onClose={onClose}
      />
    );
  }

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_EDIT_PRINTER_TEST_ID}
      open={open}
      form={form}
      formMode={formMode}
      validationSchema={validationSchema}
      onClose={onClose}
      isLoading={isLoading}
      layoutClassName="flex-col flex-nowrap"
      title={
        formMode === FormMode.Create
          ? PRINTER_CREATE_TITLE
          : formMode === FormMode.Update
            ? PRINTER_EDIT_TITLE
            : undefined
      }
    >
      <FormPrinter />
    </MaintenanceDialog>
  );
}
