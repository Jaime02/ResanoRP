import { useMemo, useState } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import type { ComboboxProps } from "@/components/ui/combobox";
import { Combobox } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import FieldLayoutContainer from "@/form/components/field-layout-container";
import { getNumericPartWidth } from "@/lib/machine";
import { CHECKBOX_COMPATIBLE_MACHINES_TEST_ID } from "@/lib/test-ids";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";
import { NO_MACHINES_MESSAGE, SELECT_MACHINE_PLACEHOLDER } from "@/messages/combobox";
import { COMPATIBLE_MACHINES_LABEL } from "@/messages/machine";
import { useQueryMachines } from "@/queries/machine";
import type { BaseMachine } from "@/types/machine";

type ComboboxMachineProps = Omit<
  ComboboxProps<BaseMachine>,
  "items" | "formatItem" | "filter" | "onFilterChange" | "activeItem" | "popupHeader"
> & {
  activeItemId?: number;
  excludeItemIds?: Array<number>;
  partWidth?: string | null;
};

export default function ComboboxMachine({
  activeItemId,
  excludeItemIds,
  partWidth,
  placeholder = SELECT_MACHINE_PLACEHOLDER,
  noItemsMessage = NO_MACHINES_MESSAGE,
  loading,
  onOpenChange,
  ...props
}: ComboboxMachineProps) {
  const [filter, setFilter] = useState<string | undefined>(undefined);
  const [onlyCompatible, setOnlyCompatible] = useState(true);
  const [isOpen, setIsOpen] = useState(false);

  const compatiblePartWidth = onlyCompatible ? getNumericPartWidth(partWidth) : undefined;

  const queryFilters = useMemo(() => {
    const filters: NonNullable<Parameters<typeof useQueryMachines>[number]>["filters"] = [];
    if (filter !== undefined) {
      filters.push({ id: "name" as const, value: filter });
    }
    if (excludeItemIds !== undefined) {
      filters.push({ id: "excludeItemIds" as const, value: excludeItemIds });
    }
    if (compatiblePartWidth !== undefined) {
      filters.push({ id: "compatiblePartWidth" as const, value: compatiblePartWidth });
    }
    return filters.length > 0 ? filters : undefined;
  }, [filter, excludeItemIds, compatiblePartWidth]);

  // A table shows one per row, and each one with its own filters was a request to Postgres until PowerSync had the
  // machines, so the list only loads once it opens, unless it shows a chosen machine
  const {
    data: machines,
    isLoading: isLoadingMachines,
    isLoadingError,
    isCrashed,
  } = useQueryMachines({ filters: queryFilters, skip: !isOpen && activeItemId === undefined });

  const activeItem =
    activeItemId !== undefined ? (machines.find((machine) => machine.id === activeItemId) ?? null) : null;

  if (isLoadingError || isCrashed) {
    void log(LoggerLevels.error, LogMessages.comboboxFetchFailed("machines", "ComboboxMachine"));
  }

  return (
    <Combobox
      items={machines}
      loading={loading}
      itemsLoading={isLoadingMachines}
      filter={filter}
      onFilterChange={setFilter}
      onOpenChange={(open) => {
        setIsOpen(open);
        onOpenChange?.(open);
      }}
      formatItem={(machine) => machine?.name ?? ""}
      placeholder={placeholder}
      noItemsMessage={noItemsMessage}
      activeItem={activeItem}
      popupHeader={
        partWidth !== undefined && (
          <FieldLayoutContainer className="flex-row items-center gap-2 p-1">
            <Checkbox
              id={CHECKBOX_COMPATIBLE_MACHINES_TEST_ID}
              testId={CHECKBOX_COMPATIBLE_MACHINES_TEST_ID}
              checked={onlyCompatible}
              onCheckedChange={setOnlyCompatible}
            />
            <Label className="cursor-pointer" onClick={() => setOnlyCompatible(!onlyCompatible)}>
              {COMPATIBLE_MACHINES_LABEL}
            </Label>
          </FieldLayoutContainer>
        )
      }
      {...props}
    />
  );
}
