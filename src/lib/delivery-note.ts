export type TDeliveryNoteGap = { id: number; nextDeliveryDate: Date };

// The numbers missing after the last imported Albarán, or after the lowest one if none was imported, up to the highest
// one, with the date of the Albarán after each one
export function getDeliveryNoteGaps(
  deliveryNotes: Array<{ id: number; deliveryDate: Date }>,
  lastImportedDeliveryNoteId: number | null,
): Array<TDeliveryNoteGap> {
  const sortedDeliveryNotes = [...deliveryNotes].sort((a, b) => a.id - b.id);
  const gaps: Array<TDeliveryNoteGap> = [];
  let previousId = lastImportedDeliveryNoteId ?? sortedDeliveryNotes.at(0)?.id ?? 0;
  for (const deliveryNote of sortedDeliveryNotes) {
    for (let id = previousId + 1; id < deliveryNote.id; id++) {
      gaps.push({ id, nextDeliveryDate: deliveryNote.deliveryDate });
    }
    previousId = Math.max(previousId, deliveryNote.id);
  }
  return gaps;
}
