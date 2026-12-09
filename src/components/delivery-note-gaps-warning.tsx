import { TriangleAlertIcon } from "lucide-react";

import ButtonLink from "@/components/ui/button-link";
import { Card, CardTitle } from "@/components/ui/card";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { CARD_DELIVERY_NOTE_GAPS_WARNING_TEST_ID } from "@/lib/test-ids";
import {
  DELIVERY_NOTE_GAP_LABEL,
  DELIVERY_NOTE_GAPS_WARNING_MESSAGE,
  DELIVERY_NOTE_GAPS_WARNING_TITLE,
} from "@/messages/delivery-note";
import { useQueryDeliveryNoteGaps } from "@/queries/delivery-note";

export default function DeliveryNoteGapsWarning() {
  const { userMode } = useAppContext();
  const { data: deliveryNoteGaps } = useQueryDeliveryNoteGaps();

  if (deliveryNoteGaps.length === 0) return null;

  return (
    <Card data-testid={CARD_DELIVERY_NOTE_GAPS_WARNING_TEST_ID} className="border-2 border-destructive">
      <CardTitle className="text-destructive">
        <TriangleAlertIcon />
        {DELIVERY_NOTE_GAPS_WARNING_TITLE}
      </CardTitle>
      <p>{DELIVERY_NOTE_GAPS_WARNING_MESSAGE}</p>
      <div className="flex flex-row flex-wrap gap-2">
        {deliveryNoteGaps.map((deliveryNoteGap) =>
          // A Máquina only looks the Albaranes up
          userMode === UserMode.Machine ? (
            <span key={deliveryNoteGap.id}>{DELIVERY_NOTE_GAP_LABEL(deliveryNoteGap.id)}</span>
          ) : (
            <ButtonLink
              key={deliveryNoteGap.id}
              variant="destructive"
              to="/delivery-note"
              search={{ createDeliveryNote: true, fillDeliveryNoteGapId: deliveryNoteGap.id }}
            >
              {DELIVERY_NOTE_GAP_LABEL(deliveryNoteGap.id)}
            </ButtonLink>
          ),
        )}
      </div>
    </Card>
  );
}
