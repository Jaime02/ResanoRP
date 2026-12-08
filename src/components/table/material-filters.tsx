import { FunnelIcon } from "lucide-react";

import ComboboxShape from "@/components/combobox/shape";
import NumberInput from "@/components/ui/number-input";
import { COMBOBOX_FILTER_SHAPE_TEST_ID, INPUT_FILTER_WIDTH_TEST_ID } from "@/lib/test-ids";
import { SEARCH_PLACEHOLDER } from "@/messages/common";
import type { TRenderFilterProps } from "@/types";

export function renderShapeFilter({ value, onChange }: TRenderFilterProps) {
  return (
    <ComboboxShape
      testId={COMBOBOX_FILTER_SHAPE_TEST_ID}
      activeItemId={value}
      onValueChange={(shape) => onChange(shape?.id ?? null)}
      placeholder={<FunnelIcon />}
      showChevron={false}
      nullable
      triggerProps={{ variant: "secondary" }}
      className="w-fit"
    />
  );
}

// The generic number filter emits an integer, but the width is a decimal kept as a string
export function renderWidthFilter({ getFilterValue, setFilterValues }: TRenderFilterProps) {
  const width = getFilterValue("width");
  return (
    <NumberInput
      testId={INPUT_FILTER_WIDTH_TEST_ID}
      value={typeof width === "string" ? width : null}
      onValueChange={(value) => setFilterValues({ width: value })}
      decimalScale={1}
      placeholder={SEARCH_PLACEHOLDER}
      className="w-full"
    />
  );
}
