import { startOfAppDay } from "@/lib/dates";

export type TDeliveryNoteGap = { id: number; nextDeliveryDate: Date };

// The numbers missing after the last imported Albarán, or after the lowest one if none was imported, up to the highest
// one, with the date of the Albarán after each one. A number is no gap when no day fits it: none from the day of the
// Albarán before it on is up to the one of the Albarán after it, as the imported ones are not always in order, or up to
// today. Today is left out until the page knows it
export function getDeliveryNoteGaps(
  deliveryNotes: Array<{ id: number; deliveryDate: Date }>,
  lastImportedDeliveryNoteId: number | null,
  today: Date | null = null,
): Array<TDeliveryNoteGap> {
  const sortedDeliveryNotes = [...deliveryNotes].sort((a, b) => a.id - b.id);
  const gaps: Array<TDeliveryNoteGap> = [];
  let previousId = lastImportedDeliveryNoteId ?? sortedDeliveryNotes.at(0)?.id ?? 0;
  let previousDeliveryDate: Date | undefined;
  for (const deliveryNote of sortedDeliveryNotes) {
    const latestDate = today !== null && today < deliveryNote.deliveryDate ? today : deliveryNote.deliveryDate;
    // The days are compared only where a number is missing, and once for all the ones missing in a row: most Albaranes
    // follow the one before, and the comparison is the costly part
    let hasDay: boolean | undefined;
    for (
      let id = previousId + 1;
      id < deliveryNote.id &&
      (hasDay ??
        (hasDay =
          previousDeliveryDate === undefined || startOfAppDay(previousDeliveryDate) <= startOfAppDay(latestDate)));
      id++
    ) {
      gaps.push({ id, nextDeliveryDate: latestDate });
    }
    previousDeliveryDate = deliveryNote.deliveryDate;
    previousId = Math.max(previousId, deliveryNote.id);
  }
  return gaps;
}
