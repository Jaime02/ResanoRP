import { InfoPopoverTrigger } from "@/components/ui/info-popover";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface TableHeaderLegendProps {
  title: string;
  entries: Array<{ value: string; label: string; className: string | undefined; description?: string }>;
}

export default function TableHeaderLegend({ title, entries }: TableHeaderLegendProps) {
  return (
    <Popover>
      <InfoPopoverTrigger>{title}</InfoPopoverTrigger>
      <PopoverContent>
        <ul>
          {entries.map(({ value, label, className, description }) => (
            <li key={value}>
              <span data-value={value} className={cn(description !== undefined && "font-bold", className)}>
                {label}
              </span>
              {description !== undefined && `: ${description}`}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
