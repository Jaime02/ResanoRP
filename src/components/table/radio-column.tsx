import type { ColumnDef, Row } from "@tanstack/react-table";

import type { TBaseTableFeatures } from "@/components/table/base-table";
import { RadioButton } from "@/components/ui/radio";
import { BUTTON_RADIO_COLUMN_TEST_ID } from "@/lib/test-ids";
import type { TBaseModel } from "@/schemas";

export type TOnRadioSelectedRowChange<TData extends TBaseModel> = (row: Row<TBaseTableFeatures, TData>) => void;

export default function radioColumn<TData extends TBaseModel>(
  onRadioSelectedRowChange?: TOnRadioSelectedRowChange<TData>,
): ColumnDef<TBaseTableFeatures, TData> {
  return {
    cell: ({ row }) => (
      <RadioButton
        testId={BUTTON_RADIO_COLUMN_TEST_ID}
        value={row.id}
        onClick={() => onRadioSelectedRowChange?.(row)}
      />
    ),
    id: "radio",
  };
}
