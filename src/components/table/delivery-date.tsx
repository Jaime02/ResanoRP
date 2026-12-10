import TableHeaderLegend from "@/components/table/table-header-legend";
import { formatDate } from "@/lib/formatters";
import { DELIVERY_DATE_URGENCY_DISPLAY, DeliveryDateUrgency, getDeliveryDateUrgency } from "@/lib/sell-order-line";
import { cn } from "@/lib/utils";
import { DELIVERY_LABEL } from "@/messages/sell-order";

export function DeliveryDate({ date, now }: { date: Date | null; now: Date | null }) {
  const urgency = date === null || now === null ? undefined : getDeliveryDateUrgency(date, now);
  return (
    <span
      data-urgency={urgency}
      className={cn("font-bold", urgency === undefined ? undefined : DELIVERY_DATE_URGENCY_DISPLAY[urgency].className)}
    >
      {formatDate(date)}
    </span>
  );
}

export function DeliveryDateHeader() {
  return (
    <TableHeaderLegend
      title={DELIVERY_LABEL}
      entries={Object.values(DeliveryDateUrgency).map((urgency) => ({
        value: urgency,
        ...DELIVERY_DATE_URGENCY_DISPLAY[urgency],
      }))}
    />
  );
}
