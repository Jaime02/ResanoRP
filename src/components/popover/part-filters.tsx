import { FunnelIcon, XIcon } from "lucide-react";
import { useCallback } from "react";

import ComboboxClient from "@/components/combobox/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import FieldLabel from "@/form/components/field-label";
import FieldLayoutContainer from "@/form/components/field-layout-container";
import {
  BUTTON_CLEAR_FILTERS_TEST_ID,
  CHECKBOX_FILTER_DELETED_PARTS_TEST_ID,
  COMBOBOX_FILTER_CLIENT_TEST_ID,
  POPOVER_PART_FILTERS_TEST_ID,
} from "@/lib/test-ids";
import { useTableStateSearch } from "@/lib/use-table-state-search";
import { CLEAR_FILTERS_LABEL, FILTER_LABEL } from "@/messages/common";
import { PART_CLIENT_FILTER_LABEL, SHOW_DELETED_PARTS_LABEL } from "@/messages/part";
import type { TFilterValue, TTableState } from "@/schemas";
import type { TPartFilters, TPartPopoverFilterId } from "@/schemas/part";
import { getFilterValue, replaceFilters } from "@/schemas/utils";

interface PopoverPartFiltersProps {
  tableName: string;
  filterIds: ReadonlyArray<TPartPopoverFilterId>;
  filters?: TPartFilters;
  defaultState?: TTableState;
  onStateChange?: (updater: React.SetStateAction<TTableState | undefined>) => void;
}

export default function PopoverPartFilters({
  tableName,
  filterIds,
  filters,
  defaultState,
  onStateChange,
}: PopoverPartFiltersProps) {
  const navigateOnStateSearch = useTableStateSearch<TTableState>(tableName, defaultState);
  const navigateOnStateChange = onStateChange ?? navigateOnStateSearch;
  const clientId = getFilterValue(filters, "clientId");
  const hasActiveFilters = filterIds.some((filterId) => getFilterValue(filters, filterId) != null);

  const setFilterValues = useCallback(
    (filterValues: Partial<Record<TPartPopoverFilterId, TFilterValue>>) => {
      navigateOnStateChange((state) => ({
        ...state,
        filters: replaceFilters(state?.filters ?? defaultState?.filters, filterValues),
      }));
    },
    [navigateOnStateChange, defaultState],
  );

  if (filterIds.length === 0) {
    return null;
  }

  return (
    <div data-testid={POPOVER_PART_FILTERS_TEST_ID} className="flex flex-row gap-1">
      <Popover>
        <PopoverTrigger variant="secondary" size="icon" title={FILTER_LABEL}>
          <FunnelIcon />
        </PopoverTrigger>
        <PopoverContent>
          {filterIds.includes("clientId") && (
            <FieldLayoutContainer>
              <FieldLabel>{PART_CLIENT_FILTER_LABEL}</FieldLabel>
              <ComboboxClient
                testId={COMBOBOX_FILTER_CLIENT_TEST_ID}
                activeItemId={clientId ?? undefined}
                onValueChange={(client) => setFilterValues({ clientId: client?.id ?? null })}
                nullable
              />
            </FieldLayoutContainer>
          )}
          {filterIds.includes("deletedAt") && (
            <FieldLayoutContainer className="flex-row items-center gap-2">
              <Checkbox
                id={CHECKBOX_FILTER_DELETED_PARTS_TEST_ID}
                testId={CHECKBOX_FILTER_DELETED_PARTS_TEST_ID}
                checked={getFilterValue(filters, "deletedAt") === true}
                onCheckedChange={(checked) => setFilterValues({ deletedAt: checked ? true : null })}
              />
              <FieldLabel labelFor={CHECKBOX_FILTER_DELETED_PARTS_TEST_ID}>{SHOW_DELETED_PARTS_LABEL}</FieldLabel>
            </FieldLayoutContainer>
          )}
        </PopoverContent>
      </Popover>
      {hasActiveFilters && (
        <Button
          testId={BUTTON_CLEAR_FILTERS_TEST_ID}
          size="icon"
          variant="destructive"
          title={CLEAR_FILTERS_LABEL}
          onClick={() => setFilterValues(Object.fromEntries(filterIds.map((filterId) => [filterId, null])))}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
