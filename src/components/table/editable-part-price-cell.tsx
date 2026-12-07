import PickerPartPrice from "@/components/picker/picker-part-price";
import PriceInput from "@/components/ui/price-input";
import { formatPrice } from "@/lib/formatters";
import { INPUT_PART_PRICE_TEST_ID, INPUT_PICKER_PART_PRICE_TEST_ID } from "@/lib/test-ids";

interface EditablePartPriceCellProps {
  price: string | null;
  value: string | null;
  setValue: (value: string | null) => void;
  onBlur: () => void;
  onPick: (price: string | null) => void;
  partId?: number;
  partReferenceId: number | null;
  currentClientId?: number | null;
  clearable?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
}

export default function EditablePartPriceCell({
  price,
  value,
  setValue,
  onBlur,
  onPick,
  partId,
  partReferenceId,
  currentClientId,
  clearable,
  readOnly = false,
  disabled = false,
}: EditablePartPriceCellProps) {
  return (
    <div className="flex flex-row gap-1">
      <PriceInput
        testId={INPUT_PART_PRICE_TEST_ID}
        className="w-auto min-w-22"
        min={-Infinity}
        value={value}
        onValueChange={setValue}
        onBlur={onBlur}
        readOnly={readOnly || disabled}
      />
      {!readOnly && partReferenceId !== null && (
        <PickerPartPrice
          key={price ?? "none"}
          testId={INPUT_PICKER_PART_PRICE_TEST_ID}
          partId={partId}
          currentClientId={currentClientId}
          label={null}
          showFormattedActiveItem={false}
          clearable={clearable}
          onRowSelect={(newValue) => {
            const newPrice = newValue?.price ?? null;
            setValue(newPrice);
            onPick(newPrice);
          }}
          className="w-fit"
          disabled={disabled}
          initialValue={price !== null ? { activeItemId: null, formattedActiveItem: formatPrice(price) } : null}
        />
      )}
    </div>
  );
}
