# Quantities of sell orders and delivery notes

How the app keeps track of what a Línea de pedido de venta still owes the Cliente, and what each change to a Pedido de
venta or an Albarán does to it. The rules are enforced on the server, in `src/lib/sell-order-line.ts`,
`src/db/functions/delivery-note-line.ts` and the routers in `src/trpc/`.

## The three quantities

| Quantity  | Where it lives                                    | Meaning                                                                                                           |
| --------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Ordered   | `sell_order_line.quantity`                        | What the Cliente ordered. Never 0. **Negative for a return**: parts the Cliente sends back.                       |
| Delivered | Sum of `delivery_note_line.quantity` of the Línea | What the Albaranes sent. A negative Albarán line takes parts back. Read with `getSellOrderLineDeliveredQuantity`. |
| Pending   | `sell_order_line.pendingQuantity`                 | What is still owed. Stored, so the pending list, the status and the next delivery can read it without summing.    |

Only the ordered and delivered quantities are facts. The pending quantity is always derived from them.

## The rule: pending = ordered − delivered, kept between 0 and the ordered quantity

```ts
getPendingQuantity(quantity, deliveredQuantity); // src/lib/sell-order-line.ts
```

- An ordered Línea's pending quantity goes from 0 up to its quantity. A return's goes from its (negative) quantity up to 0.
- An over-delivery owes nothing: ordered 2, delivered 4 → pending 0.
- Parts taken back beyond what was delivered owe nothing extra: ordered 100, delivered −30 → pending 100.
- A return's delivered parts count the same way: return −170, delivered −100 → pending −70.

**It is recomputed from scratch after every write, never added up change by change.** Adding and clamping loses what
the clamp cuts off. Example: order 10, deliver 7, take 3 back, then delete the delivery of 7. For a moment 3 more parts
were taken back than delivered. Summing the changes and clamping leaves 7 pending after the last deletion, with nothing
delivered. Recomputing gives 10.

`updateSellOrderLinePendingQuantity` is the only writer after an Albarán change. Its callers pass the delivered quantity
read after their own write.

## Guards

Each write that changes the delivered quantity is checked before the pending quantity is stored.

- **No take-back of parts never delivered** (`assertNoUndeliveredTakeBack`). A delivery or an Albarán line edit is refused
  when it increases the parts taken back beyond what was delivered. That is a delivered quantity of the opposite sign
  to the ordered one. It is judged on the delivered quantity, not the pending one. Message:
  `PENDING_QUANTITY_EXCEEDED_MESSAGE`.
- **No delivery of a Línea that is already delivered** (`assertSellOrderLineNotDelivered`). A new Albarán line for a Línea
  with pending 0 is refused. Delivering more than ordered is allowed while something is still pending. Message:
  `SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE`.
- **One Pedido per Albarán** when the Cliente has `splitSellOrdersInDeliveryNotes` (`assertDeliveryNoteHasNoOtherSellOrder`).

## What each action does

| Action                                            | Router                                                | Pending quantity                             | Guards                           |
| ------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------- | -------------------------------- |
| Create a Línea de pedido                          | `sellOrderLine.create`                                | Set to the quantity (nothing delivered yet)  | —                                |
| Edit the quantity of a Línea                      | `sellOrderLine.update`                                | `getPendingQuantity(newQuantity, delivered)` | —                                |
| Edit any other field of a Línea                   | `sellOrderLine.update`                                | Unchanged                                    | —                                |
| Delete / restore a Línea or its Pedido            | `sellOrderLine.delete`, `sellOrder.delete`, `restore` | Unchanged (soft delete)                      | —                                |
| Create an Albarán with lines, or add lines to one | `deliveryNote.createWithLines`, `appendLines`         | Recomputed per Línea                         | All three                        |
| Edit the quantity of an Albarán line              | `deliveryNoteLine.update`                             | Recomputed                                   | Take-back                        |
| Delete an Albarán line                            | `deliveryNoteLine.delete`                             | Recomputed                                   | None: deleting never loses parts |
| Delete an Albarán                                 | `deliveryNote.delete`                                 | Each of its lines is deleted as above        | None                             |
| Add a free Albarán line (no Línea de pedido)      | `deliveryNoteLine.create`                             | No Línea to update                           | —                                |

The pending quantity can not be typed by hand: `updateSellOrderLineSchema` leaves it out, so the server is its only
writer.

## Edge cases

All of these come from `getPendingQuantity` and the guards above, with the numbers they give.

**Editing the ordered quantity**

- Lower it to what was delivered to close a Línea: ordered 10, delivered 6, quantity set to 6 → pending 0 (completed).
- Lower it below what was delivered: quantity set to 4 → pending 0. The over-delivery stays on the Albaranes.
- Turn an ordered Línea into a return: ordered 10, delivered 6, quantity set to −5 → pending −5. The whole new quantity
  is pending, limited to the quantity (decision of 2026-12-12).

**Deliveries and take-backs**

- Return parts against an ordered Línea: ordered 10, delivered 7. Taking back 7 is accepted, taking back 8 is refused.
- Return parts against an ordered Línea that was never delivered: refused.
- Deliver parts on a return Línea (a positive Albarán line against a negative quantity): refused.
- Return parts against a Línea that is fully delivered (pending 0): refused by the already-delivered guard. Such a
  return goes on a new return Línea (negative quantity). The pending list does not show the Línea either.
- Over-deliver: ordered 2, deliver 4 → pending 0. Correcting the Albarán line down to 1 is accepted → pending 1. Editing
  it to −1 is refused.

**Editing and deleting Albarán lines**

- An edit is checked as if the line went from its old quantity to its new one: the delivered sum before and after.
- The order of deletions does not matter: order 10, deliver 7, take 3 back. Deleting the delivery first gives pending
  10 (delivered −3), and deleting the take-back then gives 10. The reverse order gives 3 (delivered 7), then 10.
- A take-back left beyond what was delivered, after its delivery was deleted, can still be shrunk: delivered −3, edited
  to −1 is accepted. Growing it to −4 is refused.
- Deleting or editing an Albarán line of a deleted Línea still updates that Línea's pending quantity. A restored Línea
  shows the right value.

**Concurrency**

- Every write locks the Línea de pedido row first (`getSellOrderLineForUpdate`) and reads the delivered sum after its own
  write. Two Albaranes for the same Línea at the same time run one after the other: the second one sees the first
  one's lines, and is refused if the Línea is already delivered.
- Deleting an Albarán takes the numbering lock before any Línea, as creating one does, so both lock in the same order.

## Staging lines for an Albarán

The pending list (`getPendingSellOrderLinesByClientId`, `useQueryPendingSellOrderLines`) shows the Líneas with pending
≠ 0 whose Línea and Pedido are not deleted. Staging a Línea suggests its pending quantity.

The Líneas of the same part are grouped, sorted by requested delivery date, and get one total. `splitQuantityFifo` fills
them in that order, up to what each one has pending, and the last one takes the rest (an over-delivery lands there).
A return is grouped apart, so it never cancels out a delivery of the same part.

## Other quantities that read these

- **Stock** (`buildStockLedger`): an Albarán line takes its quantity out of the part's stock. A returned part does not go
  back into the stock: it is scrapped or reworked.
- **Status** (`computeSellOrderLineStatus`): a Línea with pending 0 is completed.
- **Orden de producción**: a new one for a Línea suggests its pending quantity when it is above 0.
- **Factura**: any change to an Albarán's lines resets the status of its Factura, which is computed from its Albaranes
  (`resetChangedDeliveryNoteInvoice`). Once the Factura is accounted, only the Administrador can change those lines.

## Data migrated from Prisma

Prisma kept PENDIENTES by hand and could close a Línea without delivering all of it (a served Pedido de venta). The
app recomputes the pending quantity on the next change, so such a Línea would reopen. `src/db/migration_scripts/firebird_migrate.py`
handles this:

- Albarán lines are linked to their Línea by `MOVIMIENTOS.LINEAP`. Matching by Artículo is only a fallback, because it
  can not tell two Líneas of the same Artículo apart.
- `close_sell_order_lines_to_albaranes` fixes each Línea whose stored pending quantity is not what the app computes:
  - Prisma pending + delivered keeps the sign of the quantity and does not exceed it: the quantity is lowered to that
    value. The ordered quantity is kept in the notes ("Cantidad pedida en Prisma").
  - It would reach 0 or change sign: the Línea is deleted, with the same note.
  - It would grow past the ordered quantity: the quantity is kept, the pending quantity is set to what the app
    computes, and Prisma's value goes to the notes ("Pendiente en Prisma").
  - After it runs, every Línea that is not deleted matches the rule, so running it again changes nothing.

## Tests

- `src/tests/oracles/sell-order-line-pending.oracle.test.ts`: the laws above, checked against random sequences of
  deliveries, edits, deletions and quantity edits. Run it through the gap check (see `CLAUDE.md`).
- `src/tests/e2e/returns-lib.test.ts`: `getPendingQuantity` examples.
- `src/tests/e2e/create-delivery-note.test.ts`: returns and take-backs through the UI.
- `src/tests/e2e/sell-order.test.ts` and `src/tests/workflows/delivery-note.ts`: the pending quantity after editing a
  Línea and after deleting an Albarán.
