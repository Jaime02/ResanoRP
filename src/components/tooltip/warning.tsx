import { TriangleAlertIcon } from "lucide-react";

import { InfoPopoverTrigger } from "@/components/ui/info-popover";
import { Popover, PopoverContent } from "@/components/ui/popover";

interface TooltipWarningProps {
  testId: string;
  message: string | null;
  children: React.ReactNode;
}

export default function TooltipWarning({ testId, message, children }: TooltipWarningProps) {
  if (message === null) {
    return <>{children}</>;
  }

  return (
    <Popover>
      <InfoPopoverTrigger data-testid={testId} className="text-amber-600" Icon={TriangleAlertIcon}>
        {children}
      </InfoPopoverTrigger>
      <PopoverContent>{message}</PopoverContent>
    </Popover>
  );
}
