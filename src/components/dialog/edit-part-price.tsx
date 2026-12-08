import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import FormPartPrice from "@/form/forms/part-price";
import usePartPriceForm from "@/form/hooks/use-part-price";
import { DIALOG_EDIT_PART_PRICE_TEST_ID } from "@/lib/test-ids";
import { PART_PRICE_EDIT_TITLE } from "@/messages/part-price";
import type { TPartPriceRow } from "@/queries/part";
import type { TUpdatePartPrice } from "@/schemas/part-price";
import { FormMode } from "@/types";

interface DialogEditPartPriceProps {
  controlledPartPrice?: TPartPriceRow;
  editingPartId?: number;
  onClose: () => void;
  onSave?: (partPrice: TUpdatePartPrice) => void;
}

export default function DialogEditPartPrice({
  controlledPartPrice,
  editingPartId,
  onClose,
  onSave,
}: DialogEditPartPriceProps) {
  const { form, validationSchema, isLoading } = usePartPriceForm({
    controlledPartPrice,
    editingPartId,
    requestedFormMode: FormMode.Update,
    onSubmit: async () => onClose(),
    onSave:
      onSave &&
      ((partPrice) => {
        onSave(partPrice as TUpdatePartPrice);
        onClose();
      }),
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
