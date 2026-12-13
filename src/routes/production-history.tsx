import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import TableMachineProductionHistory from "@/components/table/machine-production-history";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { AppContextStorage } from "@/contexts/app-context-storage";
import { TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID } from "@/lib/test-ids";
import { PRODUCTION_HISTORY_PAGE_TITLE } from "@/messages/production-order";
import { preloadPartProductionHistory } from "@/queries/part-production";
import { tablePartProductionStateSchema } from "@/schemas/part-production";

const routeSearchSchema = z.object({
  [TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID]: tablePartProductionStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/production-history")({
  beforeLoad: () => ({
    title: PRODUCTION_HISTORY_PAGE_TITLE,
  }),
  loaderDeps: ({ search }) => ({ tableState: search[TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID] }),
  loader: async ({ context, deps }) => {
    const { userMode, userModeMachineId } = AppContextStorage.parse(context.userStateCookie);
    const isMachine = userMode === UserMode.Machine;
    if (isMachine && userModeMachineId === undefined) return;
    await preloadPartProductionHistory(context.dbClient, isMachine ? userModeMachineId : undefined, deps.tableState);
  },
  component: RouteComponent,
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const { [TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID]: tableMachineProductionHistoryState } = Route.useSearch();
  const { userMode, userModeMachine } = useAppContext();
  const isMachine = userMode === UserMode.Machine;

  return (
    <TableMachineProductionHistory
      className="mx-auto"
      machineId={isMachine ? userModeMachine?.id : undefined}
      skip={isMachine && userModeMachine === undefined}
      state={tableMachineProductionHistoryState}
    />
  );
}
