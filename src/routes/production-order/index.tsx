import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import TableProductionOrder from "@/components/table/production-order";
import { loadLiveQueryRows } from "@/lib/preload-live-queries";
import { TABLE_PRODUCTION_ORDER_TEST_ID } from "@/lib/test-ids";
import { PRODUCTION_ORDERS_LABEL } from "@/messages/production-order";
import {
  DEFAULT_PRODUCTION_ORDER_SORTING,
  getProductionOrderTableQueryProps,
  productionOrderTableQueries,
} from "@/queries/production-order";
import { ASSIGNABLE_PRODUCTION_ORDER_STATUSES, tableProductionOrderStateSchema } from "@/schemas/production-order";
import type { TTableProductionOrderState } from "@/schemas/production-order";
import { TableMode } from "@/types";

const DEFAULT_PRODUCTION_ORDER_TABLE_STATE: TTableProductionOrderState = {
  sorts: DEFAULT_PRODUCTION_ORDER_SORTING,
  filters: [{ id: "statuses", value: ASSIGNABLE_PRODUCTION_ORDER_STATUSES }],
};

const routeSearchSchema = z.object({
  [TABLE_PRODUCTION_ORDER_TEST_ID]: tableProductionOrderStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/production-order/")({
  beforeLoad: () => ({
    title: PRODUCTION_ORDERS_LABEL,
  }),
  loaderDeps: ({ search }) => ({ tableProductionOrderState: search[TABLE_PRODUCTION_ORDER_TEST_ID] }),
  loader: async ({ deps }) => ({
    preloaded: await loadLiveQueryRows(
      productionOrderTableQueries(
        getProductionOrderTableQueryProps(deps.tableProductionOrderState, DEFAULT_PRODUCTION_ORDER_TABLE_STATE),
      ),
    ),
  }),
  component: RouteComponent,
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const { [TABLE_PRODUCTION_ORDER_TEST_ID]: tableProductionOrderState } = Route.useSearch();
  const { preloaded } = Route.useLoaderData();

  return (
    <TableProductionOrder
      tableMode={TableMode.Editable}
      className="mx-auto"
      state={tableProductionOrderState}
      defaultState={DEFAULT_PRODUCTION_ORDER_TABLE_STATE}
      preloaded={preloaded}
    />
  );
}
