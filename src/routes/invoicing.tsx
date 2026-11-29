import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import TableInvoice from "@/components/table/invoice";
import { UserMode } from "@/contexts/app-context";
import { preloadLiveQueries } from "@/lib/preload-live-queries";
import { INVOICING_LABEL } from "@/messages/invoice";
import { invoiceTableQueries } from "@/queries/invoice";
import { tableInvoiceStateSchema } from "@/schemas/invoice";

const routeSearchSchema = z.object({
  createInvoice: z.boolean().optional().catch(undefined),
  "table-invoice": tableInvoiceStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/invoicing")({
  beforeLoad: () => ({
    title: INVOICING_LABEL,
  }),
  loaderDeps: ({ search }) => ({ tableInvoiceState: search["table-invoice"] }),
  loader: async ({ context, deps }) => {
    const { count, invoices } = invoiceTableQueries(deps.tableInvoiceState);
    await preloadLiveQueries(context.dbClient, [count, invoices]);
  },
  component: RouteComponent,
  staticData: { userModes: [UserMode.Admin] },
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const { createInvoice, "table-invoice": tableInvoiceState } = Route.useSearch();

  return <TableInvoice className="mx-auto" state={tableInvoiceState} createInvoice={createInvoice} />;
}
