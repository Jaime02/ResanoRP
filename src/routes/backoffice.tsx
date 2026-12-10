import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import Backoffice from "@/components/backoffice/backoffice";
import { UserMode } from "@/contexts/app-context";
import { getLogFn } from "@/lib/backoffice-fns";
import { TABLE_AUDIT_LOG_TEST_ID, TABLE_USER_TEST_ID } from "@/lib/test-ids";
import { LogFile } from "@/logging/types";
import { BACKOFFICE_LABEL } from "@/messages/backoffice";
import { optionalIdSchema } from "@/schemas";
import { tableAuditLogStateSchema } from "@/schemas/audit-log";
import { tableUserStateSchema } from "@/schemas/user";
import { dropParamsOfHiddenTabs } from "@/schemas/utils";
import { BackofficeTab } from "@/types";

const routeSearchSchema = z
  .object({
    createUser: z.boolean().optional().catch(undefined),
    editUserId: optionalIdSchema.catch(undefined),
    [TABLE_AUDIT_LOG_TEST_ID]: tableAuditLogStateSchema.optional().catch(undefined),
    [TABLE_USER_TEST_ID]: tableUserStateSchema.optional().catch(undefined),
    tab: z.string().optional().catch(undefined),
  })
  .transform((search) =>
    dropParamsOfHiddenTabs(search, BackofficeTab.Audit, {
      createUser: BackofficeTab.Users,
      editUserId: BackofficeTab.Users,
    }),
  );

export const Route = createFileRoute("/backoffice")({
  beforeLoad: () => ({
    title: BACKOFFICE_LABEL,
  }),
  component: RouteComponent,
  // The audit log starts at the month of the browser's clock, which the server's can be past
  ssr: "data-only",
  staticData: { userModes: [UserMode.Admin] },
  validateSearch: routeSearchSchema,
  loader: async () => {
    const [errors, debug] = await Promise.all([getLogFn({ data: LogFile.Errors }), getLogFn({ data: LogFile.Debug })]);
    return { debug, errors };
  },
});

function RouteComponent() {
  return <Backoffice {...Route.useLoaderData()} />;
}
