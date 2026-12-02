import TableHeaderLegend from "@/components/table/table-header-legend";
import { cn } from "@/lib/utils";
import { STATUS_LABEL } from "@/messages/common";
import type { TStatusDisplay } from "@/types";

export function TableCellStatus({ statusText, statusClassName }: TStatusDisplay) {
  return <span className={cn("font-bold", statusClassName)}>{statusText}</span>;
}

interface TableHeaderStatusProps<TStatus extends string> {
  statuses: Array<TStatus>;
  getDisplay: (status: TStatus) => TStatusDisplay;
}

export function TableHeaderStatus<TStatus extends string>({ statuses, getDisplay }: TableHeaderStatusProps<TStatus>) {
  return (
    <TableHeaderLegend
      title={STATUS_LABEL}
      entries={statuses.map((status) => {
        const { statusText, statusClassName, tooltipDescription } = getDisplay(status);
        return {
          value: status,
          label: statusText,
          className: statusClassName,
          description: tooltipDescription ?? undefined,
        };
      })}
    />
  );
}
