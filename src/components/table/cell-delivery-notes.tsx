import LinkedRecords from "@/components/linked-records";
import ButtonLink from "@/components/ui/button-link";
import { formatDate } from "@/lib/formatters";
import { BUTTON_DELIVERY_NOTE_TEST_ID, getButtonLinkDeliveryNoteTestId } from "@/lib/test-ids";
import { DELIVERY_NOTES_COUNT_LABEL, DELIVERY_NOTE_LINK_LABEL } from "@/messages/delivery-note";
import type { useQueryDeliveryNoteLinesBySellOrderLineIds } from "@/queries/delivery-note";

export type TLineDeliveryNoteLine = ReturnType<typeof useQueryDeliveryNoteLinesBySellOrderLineIds>["data"][number];

export default function CellDeliveryNotes({ deliveryNoteLines }: { deliveryNoteLines: Array<TLineDeliveryNoteLine> }) {
  return (
    <LinkedRecords
      countLabel={DELIVERY_NOTES_COUNT_LABEL}
      records={deliveryNoteLines.map((deliveryNoteLine) => ({
        id: deliveryNoteLine.id,
        link: (
          <ButtonLink
            testId={
              deliveryNoteLines.length === 1
                ? BUTTON_DELIVERY_NOTE_TEST_ID
                : getButtonLinkDeliveryNoteTestId(deliveryNoteLine.deliveryNoteId)
            }
            to="/delivery-note/$id"
            params={{ id: deliveryNoteLine.deliveryNoteId }}
            showExternalLinkIcon={false}
          >
            {DELIVERY_NOTE_LINK_LABEL(deliveryNoteLine.deliveryNoteId)}
          </ButtonLink>
        ),
        detail: (
          <>
            <span>{deliveryNoteLine.quantity}</span>
            <span>{formatDate(deliveryNoteLine.deliveryNote?.deliveryDate ?? null)}</span>
          </>
        ),
      }))}
    />
  );
}
