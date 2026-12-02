import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import FormPartPrice from "@/form/forms/part-price";
import usePartPriceForm from "@/form/hooks/use-part-price";
import { DIALOG_EDIT_PART_PRICE_TEST_ID } from "@/lib/test-ids";
import { PART_PRICE_EDIT_TITLE } from "@/messages/part-price";
import type { TPartPriceForm } from "@/queries/part";
import { FormMode } from "@/types";

interface DialogEditPartPriceProps {
  controlledPartPrice?: TPartPriceForm;
  editingPartId?: number;
  onClose: () => void;
}

export default function DialogEditPartPrice({ controlledPartPrice, editingPartId, onClose }: DialogEditPartPriceProps) {
  const { form, validationSchema, isLoading } = usePartPriceForm({
    controlledPartPrice,
    editingPartId,
    requestedFormMode: FormMode.Update,
    onSubmit: async () => onClose(),
  });

  return (
    <MaintenanceDialog
      testId={DIALOG_EDIT_PART_PRICE_TEST_ID}
      form={form}
      formMode={FormMode.Update}
      validationSchema={validationSchema}
      open={controlledPartPrice !== undefined}
      onClose={onClose}
      isLoading={isLoading}
      title={PART_PRICE_EDIT_TITLE}
    >
      <FormPartPrice />
    </MaintenanceDialog>
  );
}
