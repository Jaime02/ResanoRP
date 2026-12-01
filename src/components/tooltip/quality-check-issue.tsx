import { InfoPopoverTrigger } from "@/components/ui/info-popover";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { TOOLTIP_QUALITY_CHECK_ISSUE_TEST_ID } from "@/lib/test-ids";

interface TooltipQualityCheckIssueProps {
  notes: string;
}

export default function TooltipQualityCheckIssue({ notes }: TooltipQualityCheckIssueProps) {
  return (
    <Popover>
      <InfoPopoverTrigger data-testid={TOOLTIP_QUALITY_CHECK_ISSUE_TEST_ID} className="text-destructive" />
      <PopoverContent className="max-w-80 whitespace-pre-wrap text-destructive">{notes}</PopoverContent>
    </Popover>
  );
}
