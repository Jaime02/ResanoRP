import { useMemo } from "react";

import type { PublicBaseTableProps } from "@/components/table/base-table";
import BaseTable from "@/components/table/base-table";
import {
  DEFAULT_DATETIME_COLUMN_SIZE,
  DEFAULT_DESCRIPTION_COLUMN_SIZE,
  createTableColumnHelper,
} from "@/components/table/column-helper";
import { AUDIT_LOG_PAGE_SIZE, getAuditDocumentLabel, getAuditUserLabel } from "@/lib/backoffice";
import { DateFormat, formatDate } from "@/lib/formatters";
import { TABLE_AUDIT_LOG_TEST_ID } from "@/lib/test-ids";
import {
  AUDIT_ACTION_LABEL,
  AUDIT_DESCRIPTION_LABEL,
  AUDIT_DOCUMENT_LABEL,
  AUDIT_INPUT_LABEL,
  IP_LABEL,
  AUDIT_OK_LABEL,
  AUDIT_RESULT_LABEL,
  AUDIT_USER_LABEL,
  LOG_TIMESTAMP_LABEL,
} from "@/messages/backoffice";
import { MUTATION_MESSAGES } from "@/messages/mutations";
import { useQueryAuditLog } from "@/queries/audit-log";
import type { TBaseModel } from "@/schemas";
import type { TAuditLog, TTableAuditLogState } from "@/schemas/audit-log";
import { CellDataType } from "@/types";

interface TAuditLogRow extends TBaseModel {
  timestamp: string;
  path: string;
  description: string;
  document: string;
  result: string;
  user: string;
  ip: string;
  input: string;
}

type TableAuditLogProps = Omit<PublicBaseTableProps<TAuditLogRow, TTableAuditLogState>, "onStateChange">;

const AUDIT_ACTION_COLUMN_SIZE = 300;
const AUDIT_DOCUMENT_COLUMN_SIZE = 220;
const AUDIT_RESULT_COLUMN_SIZE = 120;
const AUDIT_USER_COLUMN_SIZE = 220;
const AUDIT_IP_COLUMN_SIZE = 140;
const AUDIT_INPUT_COLUMN_SIZE = 400;

const columnHelper = createTableColumnHelper<TAuditLogRow>();

function toRow({
  id,
  timestamp,
  path,
  documentId,
  ok,
  errorCode,
  isAdmin,
  ip,
  input,
  userName,
}: TAuditLog & { userName: string | undefined }): TAuditLogRow {
  return {
    description: MUTATION_MESSAGES[path] ?? "",
    document: getAuditDocumentLabel(path, documentId),
    id,
    input: input ?? "",
    ip: ip ?? "",
    path,
    result: ok ? AUDIT_OK_LABEL : String(errorCode),
    timestamp: formatDate(timestamp, DateFormat.DatetimeSeconds) ?? "",
    user: getAuditUserLabel(isAdmin, userName),
  };
}

const columns = [
  columnHelper.accessor("timestamp", {
    enableColumnFilter: true,
    header: LOG_TIMESTAMP_LABEL,
    id: "timestamp",
    meta: { dataType: CellDataType.Date, filterFieldName: "timestamp" },
    size: DEFAULT_DATETIME_COLUMN_SIZE,
  }),
  columnHelper.accessor("path", {
    enableColumnFilter: true,
    header: AUDIT_ACTION_LABEL,
    id: "path",
    meta: { dataType: CellDataType.String },
    size: AUDIT_ACTION_COLUMN_SIZE,
  }),
  columnHelper.accessor("description", {
    header: AUDIT_DESCRIPTION_LABEL,
    id: "description",
    size: DEFAULT_DESCRIPTION_COLUMN_SIZE,
  }),
  columnHelper.accessor("document", {
    enableColumnFilter: true,
    header: AUDIT_DOCUMENT_LABEL,
    id: "document",
    meta: { dataType: CellDataType.String },
    size: AUDIT_DOCUMENT_COLUMN_SIZE,
  }),
  // Checked is the OK, and the in between box the errors
  columnHelper.accessor("result", {
    enableColumnFilter: true,
    header: AUDIT_RESULT_LABEL,
    id: "result",
    meta: { dataType: CellDataType.Boolean, filterFieldName: "ok" },
    size: AUDIT_RESULT_COLUMN_SIZE,
  }),
  columnHelper.accessor("user", {
    enableColumnFilter: true,
    header: AUDIT_USER_LABEL,
    id: "user",
    meta: { dataType: CellDataType.String },
    size: AUDIT_USER_COLUMN_SIZE,
  }),
  columnHelper.accessor("ip", {
    enableColumnFilter: true,
    header: IP_LABEL,
    id: "ip",
    meta: { dataType: CellDataType.String },
    size: AUDIT_IP_COLUMN_SIZE,
  }),
  columnHelper.accessor("input", { header: AUDIT_INPUT_LABEL, id: "input", size: AUDIT_INPUT_COLUMN_SIZE }),
];

export default function TableAuditLog({ state, ...props }: TableAuditLogProps) {
  const { data: entries, isLoading } = useQueryAuditLog(state?.filters);
  const rows = useMemo(() => entries.map(toRow), [entries]);
  const pagination = state?.pagination === null ? null : { pageSize: AUDIT_LOG_PAGE_SIZE, ...state?.pagination };

  return (
    <BaseTable
      testId={TABLE_AUDIT_LOG_TEST_ID}
      columns={columns}
      rows={rows}
      isLoading={isLoading}
      state={{ ...state, pagination }}
      {...props}
    />
  );
}
