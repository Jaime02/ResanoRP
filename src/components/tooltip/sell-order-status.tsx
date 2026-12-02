import { InfoPopoverTrigger } from "@/components/ui/info-popover";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { getSellOrderStatusDisplay } from "@/lib/sell-order";
import { cn } from "@/lib/utils";
import type { SellOrderStatus } from "@/schemas/sell-order";

interface TooltipSellOrderStatusProps {
  status?: SellOrderStatus;
}

export default function TooltipSellOrderStatus({ status }: TooltipSellOrderStatusProps) {
  const { statusText, statusClassName, tooltipDescription } = getSellOrderStatusDisplay(status);

  if (tooltipDescription === null) {
    return <span className={cn("font-bold", statusClassName)}>{statusText}</span>;
  }

  return (
    <Popover>
      <InfoPopoverTrigger className={cn("font-bold", statusClassName)}>{statusText}</InfoPopoverTrigger>
      <PopoverContent>{tooltipDescription}</PopoverContent>
    </Popover>
  );
}
