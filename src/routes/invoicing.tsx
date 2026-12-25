import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import DeliveryNoteGapsWarning from "@/components/delivery-note-gaps-warning";
import TableInvoice from "@/components/table/invoice";
import { UserMode } from "@/contexts/app-context";
import { preloadTableQueries } from "@/lib/preload-live-queries";
import { TABLE_INVOICE_TEST_ID } from "@/lib/test-ids";
import { INVOICING_LABEL } from "@/messages/invoice";
import { invoiceTableQueries } from "@/queries/invoice";
import { tableInvoiceStateSchema } from "@/schemas/invoice";

const routeSearchSchema = z.object({
  createInvoice: z.boolean().optional().catch(undefined),
  [TABLE_INVOICE_TEST_ID]: tableInvoiceStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/invoicing")({
  beforeLoad: () => ({
    title: INVOICING_LABEL,
  }),
  loaderDeps: ({ search }) => ({ tableInvoiceState: search[TABLE_INVOICE_TEST_ID] }),
  loader: async ({ context, deps }) => {
    const { count, invoices } = invoiceTableQueries(deps.tableInvoiceState);
    return { preloadedRowCount: await preloadTableQueries(context.dbClient, count, invoices) };
  },
  component: RouteComponent,
  staticData: { userModes: [UserMode.Admin] },
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const { createInvoice, [TABLE_INVOICE_TEST_ID]: tableInvoiceState } = Route.useSearch();
  const { preloadedRowCount } = Route.useLoaderData();

  return (
    <>
      <DeliveryNoteGapsWarning />
      <TableInvoice
        className="mx-auto"
        state={tableInvoiceState}
        createInvoice={createInvoice}
        preloadedRowCount={preloadedRowCount}
      />
    </>
  );
}
