import ButtonLink from "@/components/ui/button-link";
import { InfoPopoverTrigger } from "@/components/ui/info-popover";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { getSellOrderReference } from "@/lib/sell-order-line";
import { TOOLTIP_SELL_ORDER_NOTES_TEST_ID } from "@/lib/test-ids";
import type { BaseSellOrder } from "@/types/sell-order";

interface SellOrderLinkProps {
  sellOrder: Pick<BaseSellOrder, "id" | "clientReference" | "notes">;
}

export default function SellOrderLink({ sellOrder }: SellOrderLinkProps) {
  return (
    <div className="flex flex-row items-center gap-1">
      <ButtonLink to="/sell-order/$id" params={{ id: sellOrder.id }} target="_blank">
        {getSellOrderReference(sellOrder)}
      </ButtonLink>
      {sellOrder.notes !== null && sellOrder.notes !== "" && (
        <Popover>
          <InfoPopoverTrigger data-testid={TOOLTIP_SELL_ORDER_NOTES_TEST_ID} />
          <PopoverContent className="whitespace-pre-wrap">{sellOrder.notes}</PopoverContent>
        </Popover>
      )}
    </div>
  );
}
