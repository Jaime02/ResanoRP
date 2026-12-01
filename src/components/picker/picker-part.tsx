import { PlusIcon } from "lucide-react";
import { useMemo, useState } from "react";

import type { TPartTableOnRowSelectParams } from "@/components/table/part";
import TablePart from "@/components/table/part";
import ButtonLink from "@/components/ui/button-link";
import type { PickerProps } from "@/components/ui/picker";
import Picker from "@/components/ui/picker";
import { useAppContext } from "@/contexts/app-context";
import { BUTTON_CREATE_PART_TEST_ID, PICKER_PART_TEST_ID, TABLE_PICKER_PART_TEST_ID } from "@/lib/test-ids";
import { SELECT_PART_PLACEHOLDER } from "@/messages/combobox";
import { PART_CREATE_TITLE } from "@/messages/part";
import { DEFAULT_PART_SORTING } from "@/queries/part";
import type { TTableState } from "@/schemas";
import { tablePartStateSchema, type TPartFilters, type TTablePartState } from "@/schemas/part";
import type { TablePartPickerMode } from "@/types";
import { TableMode } from "@/types";

const DEFAULT_STATE: TTablePartState = {
  filters: [{ id: "includePartReferenceNullClientId", value: true }],
  sorts: DEFAULT_PART_SORTING,
};

export interface PickerPartProps extends Omit<PickerProps<TPartTableOnRowSelectParams>, "children"> {
  id?: string;
  currentClientId?: number | null;
  pickerMode: TablePartPickerMode;
  defaultFilters?: TPartFilters;
}

export default function PickerPart({
  id,
  currentClientId,
  label = SELECT_PART_PLACEHOLDER,
  onRowSelect,
  pickerMode,
  defaultFilters,
  ...props
}: PickerPartProps) {
  const { isAdmin } = useAppContext();
  const [state, setState] = useState<TTableState | undefined>();
  const tableState = useMemo(() => tablePartStateSchema.safeParse(state).data, [state]);
  const defaultState = useMemo(
    () =>
      defaultFilters ? { ...DEFAULT_STATE, filters: [...DEFAULT_STATE.filters!, ...defaultFilters] } : DEFAULT_STATE,
    [defaultFilters],
  );

  return (
    <Picker
      id={id}
      testId={PICKER_PART_TEST_ID}
      label={label}
      onRowSelect={onRowSelect}
      children={({ onRowSelect }) => (
        <TablePart
          testId={TABLE_PICKER_PART_TEST_ID}
          highlightRowOnHover={false}
          tableMode={TableMode.Picker}
          currentClientId={currentClientId}
          defaultState={defaultState}
          state={tableState}
          onStateChange={setState}
          pickerMode={pickerMode}
          onRowSelect={onRowSelect}
          headerExtraComponents={
            isAdmin ? (
              <ButtonLink
                testId={BUTTON_CREATE_PART_TEST_ID}
                variant="success"
                to="/part"
                search={{ createPart: true }}
                target="_blank"
              >
                <PlusIcon /> {PART_CREATE_TITLE}
              </ButtonLink>
            ) : undefined
          }
        />
      )}
      {...props}
    />
  );
}
