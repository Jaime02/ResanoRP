import { Combobox as BaseCombobox } from "@base-ui/react/combobox";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { useRef } from "react";

import TooltipDeleted from "@/components/tooltip/deleted";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import LoadingSpinner from "@/components/ui/loading-spinner";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { usePendingTracker } from "@/contexts/pending-scope-context";
import { getNextFocusableElement } from "@/form/utils";
import { COMBOBOX_MIN_FILTERABLE_ITEMS } from "@/lib/combobox";
import { KeyboardMode, ON_SCREEN_KEYBOARD_HEIGHTS_PX } from "@/lib/on-screen-keyboard";
import {
  BUTTON_CLEAR_TEST_ID,
  BUTTON_TRIGGER_TEST_ID,
  COMBOBOX_INPUT_FILTER_TEST_ID,
  COMBOBOX_LIST_TEST_ID,
} from "@/lib/test-ids";
import { cn } from "@/lib/utils";
import { SELECT_OPTION_PLACEHOLDER } from "@/messages/combobox";
import { CLEAR_SELECTION_LABEL, FILTER_PLACEHOLDER, NO_RESULTS_MESSAGE, STATUS_DELETED_LABEL } from "@/messages/common";
import type { TBaseModel } from "@/schemas";

export interface ComboboxProps<TItem extends TBaseModel> {
  testId?: string;
  id?: string;
  className?: string;
  triggerProps?: React.ComponentProps<typeof Button>;
  items: Array<TItem>;
  activeItem: TItem | null;
  formatItem: (item: TItem | null) => string;
  renderItem?: (item: TItem) => React.ReactNode;
  // A returned promise disables the combobox, and every control of its PendingScope, until it settles
  onValueChange?: (value: TItem | null) => void | Promise<unknown>;
  onOpenChange?: (open: boolean) => void;
  loading?: boolean;
  itemsLoading?: boolean;
  readOnly?: boolean;
  filter?: string;
  onFilterChange?: (value: string | undefined) => void;
  take?: number;
  nullable?: boolean;
  showChevron?: boolean;
  placeholder?: string | React.ReactNode;
  noItemsMessage?: string;
  noResultsMessage?: string;
  deletedItemLink?: React.ReactNode;
  popupHeader?: React.ReactNode;
}

export function Combobox<TItem extends TBaseModel>({
  testId,
  id,
  className,
  triggerProps,
  items,
  activeItem,
  formatItem,
  renderItem,
  onValueChange,
  onOpenChange,
  loading = false,
  itemsLoading = false,
  readOnly = false,
  filter,
  onFilterChange,
  take = 25,
  nullable = true,
  showChevron = true,
  placeholder = SELECT_OPTION_PLACEHOLDER,
  noResultsMessage = NO_RESULTS_MESSAGE,
  noItemsMessage = noResultsMessage,
  deletedItemLink,
  popupHeader,
}: ComboboxProps<TItem>) {
  const hiddenItemsCount = Math.max(items.length - take, 0);
  // A typed filter can narrow the list below the minimum, and must stay editable
  const showFilter = filter !== undefined || items.length >= COMBOBOX_MIN_FILTERABLE_ITEMS;
  const visibleItems = items.slice(0, take);
  const rootRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const itemSelectedRef = useRef(false);
  const { isPending, track } = usePendingTracker();
  const { userMode } = useAppContext();
  // The filter of the popup opens the on-screen keyboard of a Máquina, which must not cover the options
  const collisionPadding =
    userMode === UserMode.Machine ? { bottom: ON_SCREEN_KEYBOARD_HEIGHTS_PX[KeyboardMode.Text] } : undefined;

  return (
    <BaseCombobox.Root
      items={visibleItems}
      itemToStringLabel={formatItem}
      value={activeItem}
      itemToStringValue={(item) => (item !== null ? String(item.id) : "")}
      isItemEqualToValue={(itemValue, selectedValue) =>
        itemValue !== null && selectedValue !== null && itemValue.id === selectedValue.id
      }
      onValueChange={(value) => track(onValueChange?.(value))}
      onOpenChange={(open, { reason }) => {
        itemSelectedRef.current = !open && reason === "item-press";
        onOpenChange?.(open);
      }}
      disabled={loading || isPending}
      autoHighlight
      readOnly={readOnly}
    >
      <div
        ref={rootRef}
        data-testid={testId}
        data-value={activeItem?.id}
        data-loading={loading || itemsLoading || undefined}
        data-input-type="combobox"
        className={cn("flex w-base-input max-w-full flex-row items-center gap-1", className)}
      >
        <BaseCombobox.Trigger
          disabled={readOnly}
          render={(props, state) => (
            <Button
              testId={BUTTON_TRIGGER_TEST_ID}
              data-open={state.open || undefined}
              {...triggerProps}
              {...props}
              className={cn("min-w-0 grow", !showChevron && !activeItem && "px-2")}
            >
              {activeItem ? (
                <span className="truncate">{renderItem?.(activeItem) ?? <BaseCombobox.Value />}</span>
              ) : (
                !readOnly && placeholder
              )}
              {showChevron && (
                <ChevronDownIcon
                  className={cn(
                    "rotate-0 transition-transform duration-300 ease-in-out [[data-open]>&]:rotate-180",
                    triggerProps?.size === "icon" ? undefined : "ml-auto",
                    readOnly && "invisible",
                  )}
                />
              )}
            </Button>
          )}
        />
        {activeItem?.deletedAt != null && (
          <TooltipDeleted>
            {STATUS_DELETED_LABEL}
            {deletedItemLink}
          </TooltipDeleted>
        )}
        {nullable && activeItem && !readOnly && (
          <BaseCombobox.Clear
            render={
              <Button testId={BUTTON_CLEAR_TEST_ID} title={CLEAR_SELECTION_LABEL} variant="destructive" size="icon">
                <XIcon />
              </Button>
            }
          />
        )}
      </div>
      <BaseCombobox.Portal>
        <BaseCombobox.Positioner className="outline-none" sideOffset={4} collisionPadding={collisionPadding}>
          <BaseCombobox.Popup
            ref={popupRef}
            finalFocus={() => {
              const nextElement =
                itemSelectedRef.current && rootRef.current ? getNextFocusableElement(rootRef.current) : undefined;
              itemSelectedRef.current = false;
              // Past the last field the next element is in this popup, which is closing
              return nextElement && popupRef.current?.contains(nextElement) !== true ? nextElement : true;
            }}
            className="flex max-h-(--available-height) w-fit max-w-(--available-width) origin-(--transform-origin) flex-col gap-1 rounded-lg bg-background p-2 shadow-dialog transition-[transform,scale,opacity] duration-100 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0"
          >
            {popupHeader}
            {(items.length > 0 || (filter !== undefined && filter !== "")) && (
              <BaseCombobox.Input
                render={
                  <Input
                    id={id}
                    testId={COMBOBOX_INPUT_FILTER_TEST_ID}
                    // Hidden rather than removed, the list is navigated with the keyboard through this input
                    className={showFilter ? "w-full shrink-0" : "sr-only"}
                    placeholder={FILTER_PLACEHOLDER}
                    {...(filter !== undefined && { value: filter })}
                    onChange={(e) => {
                      onFilterChange?.(e.target.value);
                    }}
                    isValid={filter === undefined || items.length !== 0}
                    readOnly={readOnly || !showFilter}
                  />
                }
              />
            )}
            {itemsLoading ? (
              <LoadingSpinner className="mx-auto my-2 size-8" />
            ) : (
              <BaseCombobox.Empty className="px-4 py-3 text-center leading-4 text-red-500 empty:m-0 empty:p-0">
                {items.length === 0 ? noItemsMessage : noResultsMessage}
              </BaseCombobox.Empty>
            )}
            <BaseCombobox.List
              data-testid={COMBOBOX_LIST_TEST_ID}
              className="list-scroll flex min-h-0 scroll-py-2 flex-col overscroll-contain outline-0 data-empty:p-0"
            >
              {(item: TItem) => (
                <BaseCombobox.Item
                  key={item.id}
                  value={item}
                  role="option"
                  className="cursor-pointer rounded-sm p-2 select-none data-highlighted:bg-primary data-highlighted:text-white data-selected:not-data-highlighted:bg-secondary data-selected:not-data-highlighted:text-secondary-foreground"
                >
                  {renderItem?.(item) ?? formatItem(item)}
                </BaseCombobox.Item>
              )}
            </BaseCombobox.List>
            {hiddenItemsCount !== 0 && (
              <span className="border-t border-t-border pt-2 text-center">
                {hiddenItemsCount} resultado{hiddenItemsCount > 1 && "s"} más
              </span>
            )}
          </BaseCombobox.Popup>
        </BaseCombobox.Positioner>
      </BaseCombobox.Portal>
    </BaseCombobox.Root>
  );
}
