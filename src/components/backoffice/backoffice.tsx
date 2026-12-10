import { useNavigate, useSearch } from "@tanstack/react-router";

import DialogClearLog from "@/components/backoffice/clear-log";
import TableUser from "@/components/backoffice/table-user";
import TableAuditLog from "@/components/table/audit-log";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BACKOFFICE_MAX_LINES, getAuditLogRange, parseLogLine } from "@/lib/backoffice";
import { formatDate } from "@/lib/formatters";
import { LIST_LOG_TEST_ID, TABLE_AUDIT_LOG_TEST_ID, TABLE_USER_TEST_ID } from "@/lib/test-ids";
import { LogFile } from "@/logging/types";
import {
  AUDIT_LOG_LABEL,
  DEBUG_LOG_LABEL,
  ERRORS_LOG_LABEL,
  USERS_LABEL,
  getAuditLogStartNote,
  getLogLinesNote,
} from "@/messages/backoffice";
import { NO_DATA_MESSAGE } from "@/messages/common";
import { getFilterValue } from "@/schemas/utils";
import { BackofficeTab } from "@/types";

interface BackofficeProps {
  errors: Array<string>;
  debug: Array<string>;
}

function LogLines({ lines, log }: { lines: Array<string>; log: LogFile }) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground">{getLogLinesNote(BACKOFFICE_MAX_LINES)}</p>
        {lines.length > 0 && <DialogClearLog log={log} />}
      </div>
      {lines.length === 0 ? (
        <p>{NO_DATA_MESSAGE}</p>
      ) : (
        <ul data-testid={LIST_LOG_TEST_ID} className="flex flex-col gap-2">
          {lines.map((line, index) => {
            const { timestamp, level, message, ...meta } = parseLogLine(line);
            return (
              <li key={index} className="border-t border-border pt-1">
                <div>
                  {String(timestamp)} [{String(level)}] {String(message)}
                </div>
                {Object.keys(meta).length > 0 && (
                  <pre className="font-mono text-sm break-all whitespace-pre-wrap">{JSON.stringify(meta, null, 2)}</pre>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export default function Backoffice({ errors, debug }: BackofficeProps) {
  const navigate = useNavigate();
  const {
    tab,
    createUser,
    editUserId,
    [TABLE_AUDIT_LOG_TEST_ID]: tableAuditLogState,
    [TABLE_USER_TEST_ID]: tableUserState,
  } = useSearch({ from: "/backoffice" });
  const { start: auditLogStart } = getAuditLogRange(getFilterValue(tableAuditLogState?.filters, "timestamp"));

  return (
    <Tabs
      value={tab ?? BackofficeTab.Audit}
      onValueChange={(value: string) =>
        void navigate({
          replace: true,
          search: (prev) => ({ ...prev, tab: value !== BackofficeTab.Audit ? value : undefined }),
          to: ".",
        })
      }
    >
      <TabsList className="self-center">
        <TabsTrigger value={BackofficeTab.Audit}>{AUDIT_LOG_LABEL}</TabsTrigger>
        <TabsTrigger value={BackofficeTab.Errors}>{ERRORS_LOG_LABEL}</TabsTrigger>
        <TabsTrigger value={BackofficeTab.Debug}>{DEBUG_LOG_LABEL}</TabsTrigger>
        <TabsTrigger value={BackofficeTab.Users}>{USERS_LABEL}</TabsTrigger>
      </TabsList>
      <TabsContent value={BackofficeTab.Audit} className="mx-0">
        <TableAuditLog
          headerStartContent={
            <p className="text-muted-foreground">{getAuditLogStartNote(String(formatDate(auditLogStart)))}</p>
          }
          state={tableAuditLogState}
        />
      </TabsContent>
      <TabsContent value={BackofficeTab.Errors} className="mx-0">
        <LogLines lines={errors} log={LogFile.Errors} />
      </TabsContent>
      <TabsContent value={BackofficeTab.Debug} className="mx-0">
        <LogLines lines={debug} log={LogFile.Debug} />
      </TabsContent>
      <TabsContent value={BackofficeTab.Users}>
        <TableUser createUser={createUser} editUserId={editUserId} state={tableUserState} />
      </TabsContent>
    </Tabs>
  );
}
