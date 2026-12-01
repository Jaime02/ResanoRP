import { TableCell, TableRow } from "@/components/ui/table";
import { TR_NO_DATA_TEST_ID } from "@/lib/test-ids";

interface NoDataRowProps {
  columns: number;
  message: React.ReactNode;
}
export default function NoDataRow({ columns, message }: NoDataRowProps) {
  return (
    <TableRow testId={TR_NO_DATA_TEST_ID}>
      <TableCell colSpan={columns}>
        <div className="text-center text-red-500">{message}</div>
      </TableCell>
    </TableRow>
  );
}
