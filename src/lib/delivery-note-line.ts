interface TSortableDeliveryNoteLine {
  id: number;
  sellOrderLineId: number | null;
  sellOrderLine?: { sellOrderId: number } | null;
}

// The Líneas of each Pedido go together and in the order of the Pedido, whatever order they were staged in. The ones
// without a Pedido go last
export function sortDeliveryNoteLinesBySellOrder<T extends TSortableDeliveryNoteLine>(
  deliveryNoteLines: Array<T>,
): Array<T> {
  return [...deliveryNoteLines].sort(
    (a, b) =>
      (a.sellOrderLine?.sellOrderId ?? Infinity) - (b.sellOrderLine?.sellOrderId ?? Infinity) ||
      (a.sellOrderLineId ?? Infinity) - (b.sellOrderLineId ?? Infinity) ||
      a.id - b.id,
  );
}
