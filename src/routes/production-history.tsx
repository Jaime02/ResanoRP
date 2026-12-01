import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import TableMachineProductionHistory from "@/components/table/machine-production-history";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID } from "@/lib/test-ids";
import { PRODUCTION_HISTORY_PAGE_TITLE } from "@/messages/production-order";
import { tablePartProductionStateSchema } from "@/schemas/part-production";

const routeSearchSchema = z.object({
  [TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID]: tablePartProductionStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/production-history")({
  beforeLoad: () => ({
    title: PRODUCTION_HISTORY_PAGE_TITLE,
  }),
  component: RouteComponent,
  staticData: { userModes: [UserMode.Machine] },
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const { [TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID]: tableMachineProductionHistoryState } = Route.useSearch();
  const { userModeMachine } = useAppContext();

  return (
    <TableMachineProductionHistory
      className="mx-auto"
      machineId={userModeMachine?.id}
      state={tableMachineProductionHistoryState}
    />
  );
}
