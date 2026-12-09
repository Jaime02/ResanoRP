import { useState } from "react";

import type { ComboboxProps } from "@/components/ui/combobox";
import { Combobox } from "@/components/ui/combobox";
import type { TDeliveryNoteGap } from "@/lib/delivery-note";
import { DELIVERY_NOTE_GAP_LABEL, NEXT_DELIVERY_NOTE_NUMBER_LABEL } from "@/messages/delivery-note";
import { useQueryDeliveryNoteGaps } from "@/queries/delivery-note";

type ComboboxDeliveryNoteGapProps = Omit<
  ComboboxProps<TDeliveryNoteGap>,
  "items" | "formatItem" | "filter" | "onFilterChange" | "activeItem"
> & {
  activeItemId: number | null;
};

function formatDeliveryNoteGap(deliveryNoteGap: TDeliveryNoteGap | null) {
  return deliveryNoteGap === null ? "" : DELIVERY_NOTE_GAP_LABEL(deliveryNoteGap.id);
}

// Without a gap picked, the new Albarán takes the next number
export default function ComboboxDeliveryNoteGap({ activeItemId, ...props }: ComboboxDeliveryNoteGapProps) {
  const [filter, setFilter] = useState<string | undefined>(undefined);
  const { data: deliveryNoteGaps, isLoading } = useQueryDeliveryNoteGaps();

  if (deliveryNoteGaps.length === 0) return null;

  return (
    <Combobox
      itemsLoading={isLoading}
      items={deliveryNoteGaps.filter(
        (deliveryNoteGap) =>
          filter === undefined || formatDeliveryNoteGap(deliveryNoteGap).toLowerCase().includes(filter.toLowerCase()),
      )}
      filter={filter}
      onFilterChange={setFilter}
      formatItem={formatDeliveryNoteGap}
      activeItem={deliveryNoteGaps.find((deliveryNoteGap) => deliveryNoteGap.id === activeItemId) ?? null}
      placeholder={NEXT_DELIVERY_NOTE_NUMBER_LABEL}
      nullable
      {...props}
    />
  );
}
