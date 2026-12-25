import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import TableSellOrder from "@/components/table/sell-order";
import { UserMode } from "@/contexts/app-context";
import { preloadTableQueries } from "@/lib/preload-live-queries";
import { TABLE_SELL_ORDER_TEST_ID } from "@/lib/test-ids";
import { SELL_ORDERS_LABEL } from "@/messages/sell-order";
import { sellOrderTableQueries } from "@/queries/sell-order";
import { tableSellOrderStateSchema } from "@/schemas/sell-order";

const routeSearchSchema = z.object({
  [TABLE_SELL_ORDER_TEST_ID]: tableSellOrderStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/sell-order/")({
  beforeLoad: () => ({
    title: SELL_ORDERS_LABEL,
  }),
  loaderDeps: ({ search }) => ({ tableSellOrderState: search[TABLE_SELL_ORDER_TEST_ID] }),
  loader: async ({ context, deps }) => {
    const { count, sellOrders } = sellOrderTableQueries(deps.tableSellOrderState);
    return { preloadedRowCount: await preloadTableQueries(context.dbClient, count, sellOrders) };
  },
  component: RouteComponent,
  staticData: { userModes: [UserMode.Admin] },
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const { [TABLE_SELL_ORDER_TEST_ID]: tableSellOrderState } = Route.useSearch();
  const { preloadedRowCount } = Route.useLoaderData();

  return <TableSellOrder className="mx-auto" state={tableSellOrderState} preloadedRowCount={preloadedRowCount} />;
}
