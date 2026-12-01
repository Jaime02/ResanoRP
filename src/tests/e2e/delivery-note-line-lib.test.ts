import { expect, test } from "@playwright/test";

import { sortDeliveryNoteLinesBySellOrder } from "@/lib/delivery-note-line";

test("the Líneas of an Albarán go grouped by Pedido, in the order of each Pedido, and the ones without one last", () => {
  const stagedLines = [
    { id: 1, sellOrderLineId: null, sellOrderLine: null },
    { id: 2, sellOrderLineId: 21, sellOrderLine: { sellOrderId: 2 } },
    { id: 3, sellOrderLineId: 11, sellOrderLine: { sellOrderId: 1 } },
    { id: 4, sellOrderLineId: 20, sellOrderLine: { sellOrderId: 2 } },
    { id: 5, sellOrderLineId: 10, sellOrderLine: { sellOrderId: 1 } },
    { id: 6, sellOrderLineId: 10, sellOrderLine: { sellOrderId: 1 } },
    { id: 0, sellOrderLineId: null, sellOrderLine: null },
  ];

  expect(sortDeliveryNoteLinesBySellOrder(stagedLines).map((line) => line.id)).toEqual([5, 6, 3, 4, 2, 0, 1]);
  expect(
    stagedLines.map((line) => line.id),
    "The staged Líneas are left as they are",
  ).toEqual([1, 2, 3, 4, 5, 6, 0]);
});
