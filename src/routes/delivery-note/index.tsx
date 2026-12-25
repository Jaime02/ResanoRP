import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import DeliveryNoteGapsWarning from "@/components/delivery-note-gaps-warning";
import TableDeliveryNote from "@/components/table/delivery-note";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { preloadTableQueries } from "@/lib/preload-live-queries";
import { TABLE_DELIVERY_NOTE_TEST_ID } from "@/lib/test-ids";
import { useDropPrintTagSearchOnLoad } from "@/lib/use-drop-print-tag-search";
import { DELIVERY_NOTES_LABEL } from "@/messages/delivery-note";
import { deliveryNoteTableQueries } from "@/queries/delivery-note";
import { optionalIdSchema } from "@/schemas";
import { dropOrphanCreateDeliveryNoteLine, tableDeliveryNoteStateSchema } from "@/schemas/delivery-note";
import { TableMode } from "@/types";

const routeSearchSchema = z
  .object({
    createDeliveryNote: z.boolean().optional().catch(undefined),
    createDeliveryNoteLine: z.boolean().optional().catch(undefined),
    editDeliveryNoteId: optionalIdSchema.catch(undefined),
    fillDeliveryNoteGapId: optionalIdSchema.catch(undefined),
    printTagDeliveryNoteLineId: optionalIdSchema.catch(undefined),
    [TABLE_DELIVERY_NOTE_TEST_ID]: tableDeliveryNoteStateSchema.optional().catch(undefined),
  })
  .transform(dropOrphanCreateDeliveryNoteLine);

export const Route = createFileRoute("/delivery-note/")({
  beforeLoad: () => ({
    title: DELIVERY_NOTES_LABEL,
  }),
  loaderDeps: ({ search }) => ({ tableDeliveryNoteState: search[TABLE_DELIVERY_NOTE_TEST_ID] }),
  loader: async ({ context, deps }) => {
    const { count, deliveryNotes } = deliveryNoteTableQueries(deps.tableDeliveryNoteState);
    return { preloadedRowCount: await preloadTableQueries(context.dbClient, count, deliveryNotes) };
  },
  component: RouteComponent,
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const {
    createDeliveryNote,
    createDeliveryNoteLine,
    editDeliveryNoteId,
    fillDeliveryNoteGapId,
    [TABLE_DELIVERY_NOTE_TEST_ID]: tableDeliveryNoteState,
    printTagDeliveryNoteLineId,
  } = Route.useSearch();
  const { preloadedRowCount } = Route.useLoaderData();
  const { userMode } = useAppContext();
  // A Máquina only looks the Albaranes up
  const isMachine = userMode === UserMode.Machine;

  useDropPrintTagSearchOnLoad();

  return (
    <>
      <DeliveryNoteGapsWarning />
      <TableDeliveryNote
        tableMode={isMachine ? TableMode.ReadOnly : TableMode.Editable}
        state={tableDeliveryNoteState}
        preloadedRowCount={preloadedRowCount}
        {...(!isMachine && { createDeliveryNote, createDeliveryNoteLine, editDeliveryNoteId, fillDeliveryNoteGapId })}
        printTagDeliveryNoteLineId={printTagDeliveryNoteLineId}
        className="self-center"
      />
    </>
  );
}
