import { createFileRoute } from "@tanstack/react-router";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";

import TableDeliveryNote from "@/components/table/delivery-note";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { preloadLiveQueries } from "@/lib/preload-live-queries";
import { TABLE_DELIVERY_NOTE_TEST_ID } from "@/lib/test-ids";
import { DELIVERY_NOTES_LABEL } from "@/messages/delivery-note";
import { deliveryNoteTableQueries } from "@/queries/delivery-note";
import { optionalIdSchema } from "@/schemas";
import { tableDeliveryNoteStateSchema } from "@/schemas/delivery-note";
import { TableMode } from "@/types";

const routeSearchSchema = z.object({
  createDeliveryNote: z.boolean().optional().catch(undefined),
  createDeliveryNoteLine: z.boolean().optional().catch(undefined),
  editDeliveryNoteId: optionalIdSchema.catch(undefined),
  printTagDeliveryNoteLineId: optionalIdSchema.catch(undefined),
  [TABLE_DELIVERY_NOTE_TEST_ID]: tableDeliveryNoteStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/delivery-note/")({
  beforeLoad: () => ({
    title: DELIVERY_NOTES_LABEL,
  }),
  loaderDeps: ({ search }) => ({ tableDeliveryNoteState: search[TABLE_DELIVERY_NOTE_TEST_ID] }),
  loader: async ({ context, deps }) => {
    const { count, deliveryNotes } = deliveryNoteTableQueries(deps.tableDeliveryNoteState);
    await preloadLiveQueries(context.dbClient, [count, deliveryNotes]);
  },
  component: RouteComponent,
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const {
    createDeliveryNote,
    createDeliveryNoteLine,
    editDeliveryNoteId,
    [TABLE_DELIVERY_NOTE_TEST_ID]: tableDeliveryNoteState,
    printTagDeliveryNoteLineId,
  } = Route.useSearch();
  const navigate = useNavigate();
  const { userMode } = useAppContext();
  // A Máquina only looks the Albaranes up
  const isMachine = userMode === UserMode.Machine;

  useEffect(() => {
    // When loading the page, remove the printTagDeliveryNoteLineId from the URL
    void navigate({
      search: (prev) => ({ ...prev, printTagDeliveryNoteLineId: undefined }),
      to: ".",
    });
  }, [navigate]);

  return (
    <>
      <TableDeliveryNote
        tableMode={isMachine ? TableMode.ReadOnly : TableMode.Editable}
        state={tableDeliveryNoteState}
        {...(!isMachine && { createDeliveryNote, createDeliveryNoteLine, editDeliveryNoteId })}
        printTagDeliveryNoteLineId={printTagDeliveryNoteLineId}
        className="self-center"
      />
    </>
  );
}
