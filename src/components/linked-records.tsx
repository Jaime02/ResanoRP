import type { ReactElement } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface LinkedRecord {
  id: number;
  link: ReactElement;
  detail: ReactElement;
}

interface LinkedRecordsProps {
  records: Array<LinkedRecord>;
  countLabel: (count: number) => string;
}

export default function LinkedRecords({ records, countLabel }: LinkedRecordsProps) {
  if (records.length === 0) return null;
  if (records.length === 1) return records[0].link;
  return (
    <Popover>
      <PopoverTrigger variant="secondary">{countLabel(records.length)}</PopoverTrigger>
      <PopoverContent>
        {records.map(({ id, link, detail }) => (
          <div key={id} className="flex flex-row items-center gap-2">
            {link}
            {detail}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
