import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import FormMaterial from "@/form/forms/material";
import useCreateMaterialForm from "@/form/hooks/use-create-material";
import { DIALOG_CREATE_MATERIAL_TEST_ID } from "@/lib/test-ids";
import { MATERIAL_CREATE_TITLE } from "@/messages/material";
import { FormMode } from "@/types";

interface DialogCreateMaterialProps {
  open?: boolean;
}

export default function DialogCreateMaterial({ open }: DialogCreateMaterialProps) {
  const isOpen = open === true;
  const navigate = useNavigate();

  const onClose = useCallback(
    async () =>
      navigate({
        search: (prev) => ({ ...prev, createMaterial: undefined }),
        to: ".",
      }),
    [navigate],
  );

  const { form, validationSchema, isLoading } = useCreateMaterialForm({ open: isOpen, onSubmit: onClose });

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_MATERIAL_TEST_ID}
      open={isOpen}
      form={form}
      formMode={FormMode.Create}
      onClose={onClose}
      isLoading={isLoading}
      validationSchema={validationSchema}
      title={MATERIAL_CREATE_TITLE}
    >
      <FormMaterial />
    </MaintenanceDialog>
  );
}
