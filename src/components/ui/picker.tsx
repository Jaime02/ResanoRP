import { SquareMousePointerIcon, XIcon } from "lucide-react";
import React, { useCallback, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { BUTTON_CLEAR_TEST_ID, BUTTON_TRIGGER_TEST_ID, getPickerContentTestId } from "@/lib/test-ids";
import { cn } from "@/lib/utils";
import { SELECT_OPTION_PLACEHOLDER } from "@/messages/combobox";
import { CLEAR_SELECTION_LABEL } from "@/messages/common";

interface TParams {
  activeItemId: number | null;
  formattedActiveItem?: string | null;
}

interface PickerChildProps<T extends TParams> {
  onRowSelect: (params: T | null) => void;
}

export interface PickerProps<T extends TParams> {
  id?: string;
  testId?: string;
  label?: string | null;
  initialValue?: TParams | null;
  onRowSelect: (params: T | null) => void;
  disabled?: boolean;
  showFormattedActiveItem?: boolean;
  clearable?: boolean;
  className?: string;
  children: (props: PickerChildProps<T>) => React.ReactNode;
}

export default function Picker<T extends TParams>({
  id,
  testId,
  label,
  initialValue,
  onRowSelect,
  disabled = false,
  showFormattedActiveItem = true,
  clearable = true,
  className,
  children,
}: PickerProps<T>) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [activeItemId, setActiveItemId] = useState(initialValue?.activeItemId ?? null);
  const [formattedActiveItem, setFormattedOption] = useState(initialValue?.formattedActiveItem ?? null);

  const handleSelect = useCallback(
    (params: T | null) => {
      onRowSelect(params);
      setFormattedOption(params?.formattedActiveItem ?? null);
      setActiveItemId(params?.activeItemId ?? null);
      setIsDialogOpen(false);
    },
    [onRowSelect],
  );

  return (
    <div
      id={id}
      data-testid={testId}
      data-input-type="picker"
      data-value={activeItemId}
      className={cn("flex w-base-input min-w-fit flex-row items-center gap-1", className)}
    >
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogTrigger
          testId={BUTTON_TRIGGER_TEST_ID}
          className="grow justify-center"
          disabled={disabled}
          onClick={() => {
            setIsDialogOpen(true);
          }}
        >
          {showFormattedActiveItem && formattedActiveItem !== null ? formattedActiveItem : !disabled && label}
          <SquareMousePointerIcon />
        </DialogTrigger>
        <DialogContent data-testid={getPickerContentTestId(testId)}>
          <DialogHeader>
            <DialogTitle>{label ?? SELECT_OPTION_PLACEHOLDER}</DialogTitle>
          </DialogHeader>
          {children({ onRowSelect: handleSelect })}
        </DialogContent>
      </Dialog>
      {clearable && formattedActiveItem !== null && (
        <Button
          data-testid={BUTTON_CLEAR_TEST_ID}
          title={CLEAR_SELECTION_LABEL}
          size="icon"
          variant="destructive"
          onClick={() => {
            handleSelect(null);
          }}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
