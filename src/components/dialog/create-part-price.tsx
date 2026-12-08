import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import FormPartPrice from "@/form/forms/part-price";
import usePartPriceForm from "@/form/hooks/use-part-price";
import { resetForm } from "@/form/utils";
import { DIALOG_CREATE_PART_PRICE_TEST_ID } from "@/lib/test-ids";
import { CREATE_PRICE_LABEL } from "@/messages/part-price";
import type { TBasePartPrice } from "@/schemas/part-price";
import { FormMode } from "@/types";

interface DialogCreatePartPriceProps {
  open: boolean;
  defaultClientId: number | null;
  onSave: (partPrice: TBasePartPrice) => void;
  onClose: () => void;
}

export default function DialogCreatePartPrice({ open, defaultClientId, onSave, onClose }: DialogCreatePartPriceProps) {
  const { form, validationSchema, isLoading } = usePartPriceForm({
    defaultClientId,
    requestedFormMode: FormMode.Create,
    onSave: (partPrice) => {
      onSave(partPrice);
      close();
    },
  });

  const close = () => {
    resetForm(form);
    onClose();
  };

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_PART_PRICE_TEST_ID}
      form={form}
      formMode={FormMode.Create}
      validationSchema={validationSchema}
      open={open}
      onClose={close}
      isLoading={isLoading}
      title={CREATE_PRICE_LABEL}
    >
      <FormPartPrice />
    </MaintenanceDialog>
  );
}
