import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import TablePendingPartPrice from "@/components/table/pending-part-price";
import { UserMode } from "@/contexts/app-context";
import { preloadLiveQueries } from "@/lib/preload-live-queries";
import { TABLE_PENDING_PART_PRICE_TEST_ID } from "@/lib/test-ids";
import { PRICE_CALCULATOR_TITLE } from "@/messages/part-price";
import { pendingPartPricesQuery } from "@/queries/part-price";
import { tablePendingPartPriceStateSchema } from "@/schemas/part-price";

const routeSearchSchema = z.object({
  [TABLE_PENDING_PART_PRICE_TEST_ID]: tablePendingPartPriceStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/price-calculator/")({
  beforeLoad: () => ({
    title: PRICE_CALCULATOR_TITLE,
  }),
  loaderDeps: ({ search }) => ({ tablePendingPartPriceState: search[TABLE_PENDING_PART_PRICE_TEST_ID] }),
  loader: async ({ context, deps }) => {
    await preloadLiveQueries(context.dbClient, [pendingPartPricesQuery(deps.tablePendingPartPriceState)]);
  },
  component: RouteComponent,
  staticData: { userModes: [UserMode.Admin] },
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const { [TABLE_PENDING_PART_PRICE_TEST_ID]: tablePendingPartPriceState } = Route.useSearch();

  return <TablePendingPartPrice state={tablePendingPartPriceState} className="self-center" />;
}
