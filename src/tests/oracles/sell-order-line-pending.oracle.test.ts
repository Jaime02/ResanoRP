/*
This oracle owns the pending quantity of a Línea de pedido: the value the server stores after each delivery, Albarán
line edit, Albarán line deletion and quantity edit, and which deliveries and edits it refuses. It owns
`getPendingQuantity` in src/lib/sell-order-line.ts and the guards of those writes in src/db/functions/.

```ts
// order 10; deliver 7; take 3 back; delete both Albarán lines, in either order
pendingQuantity // → 10: ordered − delivered, kept between 0 and 10
// order 2; deliver 4
pendingQuantity // → 0: an over-delivery owes nothing
trpc.deliveryNoteLine.update({ id, quantity: -1 }) // → refused: takes back more than the 4 delivered
trpc.sellOrderLine.update({ id, quantity: -5 }) // → refused: an order never becomes a return
trpc.deliveryNote.appendLines(staged) // → refused when the Línea or its Pedido is deleted
```

Order 10, deliver 7, take 3 back, then delete the delivery before the take-back: for a moment the Línea has 3 more
parts taken back than delivered. A server that adds each change to the stored pending quantity and clamps it loses
what the clamp cuts off there, so the last deletion leaves 7 pending with nothing delivered.

Three quantities make the behavior. The ordered quantity is the Línea's `quantity`, negative for a return. The
delivered quantity is the sum of the Línea's current Albarán lines, which the server reads after its own write. The
stored pending quantity is what the pending list, the status and the next delivery read.

In step: for every ordered quantity and every sequence the server accepts, of deliveries, Albarán line edits and
deletions, quantity edits, and deletions and restores of the Línea or its Pedido, in any order, the stored pending
quantity is the ordered quantity minus the delivered quantity, kept between 0 and the ordered quantity: "the server
keeps it in step with the quantity and the Albaranes" (src/schemas/sell-order-line.ts). So an over-delivery owes 0,
lowering the quantity to what was delivered completes the Línea, and the order of the deletions changes nothing. A
break shows parts owed that are not, or hides parts that are.

Refusals: for every state reached that way, a delivery or an Albarán line edit is refused when it would add to the
parts taken back beyond what was delivered (a delivered quantity of the opposite sign to the ordered one), a delivery
also when nothing is pending or the Línea or its Pedido is deleted, and a quantity edit when it changes the sign of
the quantity; nothing else is refused. "A Línea that is already delivered must not be delivered again"
(src/db/functions/delivery-note-line.ts). Decisions by Jaime Resano (GitHub Jaime02): 2026-12-12, correcting an
over-delivery to any quantity still delivered is accepted, and so is shrinking a take-back that a deleted delivery
left beyond what was delivered; 2026-12-13, a Línea keeps its sign for good, a deleted Línea or Pedido is not
delivered, and the Albarán lines of a deleted Línea can still be edited and deleted. A refusal gives the message of
a reason that applies, which is what the screen shows.

The model keeps only the ordered quantity, the Albarán line quantities and what is deleted, and computes both laws
from them; it never reads a pending quantity. The histories, the driver and the check are described beside their code.

Limits: the driver stands in for the database and the transaction, and copies the order of the server's steps from
src/trpc/delivery-note.ts, src/trpc/delivery-note-line.ts, src/db/functions/delivery-note-line.ts and
src/trpc/sell-order-line.ts, so a change to that order is not seen. Albaranes written at the same time, which the row
locks put one after the other, are not run.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import * as fc from "fast-check";

import {
  assertNoUndeliveredTakeBack,
  assertSellOrderLineKeepsSign,
  assertSellOrderLineNotDeleted,
  assertSellOrderLineNotDelivered,
} from "@/db/functions/delivery-note-line";
import { getPendingQuantity } from "@/lib/sell-order-line";
import {
  PENDING_QUANTITY_EXCEEDED_MESSAGE,
  SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE,
  SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE,
} from "@/messages/delivery-note";
import { SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE } from "@/messages/sell-order";

type TAction =
  // A staged quantity of the Línea on a new Albarán (deliveryNote.create, or appending to one)
  | { kind: "deliver"; quantity: number }
  // deliveryNoteLine.update of the Albarán line at this position among the Línea's current ones
  | { kind: "editDeliveryNoteLine"; position: number; quantity: number }
  // deliveryNoteLine.delete, or deleting its Albarán
  | { kind: "deleteDeliveryNoteLine"; position: number }
  // sellOrderLine.update({ quantity })
  | { kind: "editQuantity"; quantity: number }
  // sellOrderLine.delete or restore, or sellOrder.delete or restore
  | { kind: "setDeleted"; target: TDeletable; deleted: boolean };

type TDeletable = "sellOrderLine" | "sellOrder";

interface THistory {
  quantity: number;
  actions: ReadonlyArray<TAction>;
}

// "skipped": an edit or a deletion with no Albarán line to act on, or a deletion or restore of what already is so,
// which the screens can not send
type TOutcome = "accepted" | "refused" | "skipped";

interface TStepObservation {
  outcome: TOutcome | `error: ${string}`;
  pendingQuantity: number;
  // The message of a refusal, which the screen shows in its toast
  refusal?: string;
}

const SELL_ORDER_LINE_ID = 1;
const TAKES_BACK_UNDELIVERED = PENDING_QUANTITY_EXCEEDED_MESSAGE(SELL_ORDER_LINE_ID);
const NOTHING_PENDING = SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE(SELL_ORDER_LINE_ID);
const DELETED = SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE(SELL_ORDER_LINE_ID);
const SIGN_CHANGED = SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE(SELL_ORDER_LINE_ID);

const IN_STEP_LAW = "in step";
const REFUSALS_LAW = "refusals";

// The model's Línea: its ordered quantity, the quantities of its current Albarán lines, in the order they were made,
// and whether the Línea and its Pedido are deleted
interface TModelLine {
  quantity: number;
  deliveryNoteLines: ReadonlyArray<number>;
  deleted: Readonly<Record<TDeletable, boolean>>;
}

interface TModelStep {
  action: TAction;
  before: TModelLine;
  // The Línea as the action would leave it, whether the server takes it or not
  attempted: TModelLine;
  outcome: TOutcome;
  // The messages a refusal may give: when both reasons apply, either one is true
  refusals: ReadonlyArray<string>;
  pendingQuantity: number;
}

const sum = (quantities: ReadonlyArray<number>) => quantities.reduce((total, quantity) => total + quantity, 0);

// In step: what is not delivered, kept between 0 and the ordered quantity, which is negative for a return
function getInStepPendingQuantity({ quantity, deliveryNoteLines }: TModelLine): number {
  const owed = quantity - sum(deliveryNoteLines);
  if (quantity > 0) return owed < 0 ? 0 : Math.min(owed, quantity);
  return owed > 0 ? 0 : Math.max(owed, quantity);
}

// The parts taken back beyond what was delivered: how far the delivered quantity points the other way from the
// ordered one
function getTakenBackBeyondDelivered({ quantity, deliveryNoteLines }: TModelLine): number {
  const delivered = sum(deliveryNoteLines);
  return Math.sign(delivered) === -Math.sign(quantity) ? Math.abs(delivered) : 0;
}

const addsToTakenBack = (before: TModelLine, attempted: TModelLine) =>
  getTakenBackBeyondDelivered(attempted) > getTakenBackBeyondDelivered(before);

function getPosition(line: TModelLine, position: number): number | undefined {
  return line.deliveryNoteLines.length === 0 ? undefined : position % line.deliveryNoteLines.length;
}

type TAttempt = Pick<TModelStep, "attempted" | "outcome" | "refusals">;

// Refused when any reason applies, accepted otherwise
const decide = (attempted: TModelLine, reasons: Array<string | false>): TAttempt => {
  const refusals = reasons.filter((reason) => reason !== false);
  return { attempted, outcome: refusals.length > 0 ? "refused" : "accepted", refusals };
};

// One step of the Línea. A deletion of an Albarán line, or of the Línea or its Pedido, is never refused: it loses no
// parts, and the Albarán lines of a deleted Línea stay editable
function attempt(line: TModelLine, action: TAction): TAttempt {
  const skipped: TAttempt = { attempted: line, outcome: "skipped", refusals: [] };
  switch (action.kind) {
    case "deliver": {
      const attempted = { ...line, deliveryNoteLines: [...line.deliveryNoteLines, action.quantity] };
      return decide(attempted, [
        addsToTakenBack(line, attempted) && TAKES_BACK_UNDELIVERED,
        getInStepPendingQuantity(line) === 0 && NOTHING_PENDING,
        (line.deleted.sellOrderLine || line.deleted.sellOrder) && DELETED,
      ]);
    }
    case "editDeliveryNoteLine": {
      const position = getPosition(line, action.position);
      if (position === undefined) return skipped;
      const attempted = {
        ...line,
        deliveryNoteLines: line.deliveryNoteLines.map((quantity, index) =>
          index === position ? action.quantity : quantity,
        ),
      };
      return decide(attempted, [addsToTakenBack(line, attempted) && TAKES_BACK_UNDELIVERED]);
    }
    case "deleteDeliveryNoteLine": {
      const position = getPosition(line, action.position);
      if (position === undefined) return skipped;
      const deliveryNoteLines = line.deliveryNoteLines.filter((_, index) => index !== position);
      return decide({ ...line, deliveryNoteLines }, []);
    }
    // A Línea is an order or a return for good
    case "editQuantity":
      return decide({ ...line, quantity: action.quantity }, [
        Math.sign(action.quantity) !== Math.sign(line.quantity) && SIGN_CHANGED,
      ]);
    case "setDeleted":
      return line.deleted[action.target] === action.deleted
        ? skipped
        : decide({ ...line, deleted: { ...line.deleted, [action.target]: action.deleted } }, []);
  }
}

function model(history: THistory): Array<TModelStep> {
  let line: TModelLine = {
    quantity: history.quantity,
    deliveryNoteLines: [],
    deleted: { sellOrderLine: false, sellOrder: false },
  };
  return history.actions.map((action) => {
    const before = line;
    const step = attempt(before, action);
    line = step.outcome === "accepted" ? step.attempted : before;
    return { action, before, ...step, pendingQuantity: getInStepPendingQuantity(line) };
  });
}

// The histories: a Línea with an ordered quantity between −12 and 12, and up to 12 actions of either sign. 0 is never
// generated for a quantity, as the schemas refuse it (nonZeroQuantitySchema). The bounds reach every sign combination,
// over-deliveries, and take-backs larger than a delivery, which is where the laws' edges are; positions wrap around the
// current Albarán lines, so every one of them can be picked
const MAX_QUANTITY = 12;
const MAX_ACTIONS = 12;
const quantityArbitrary = fc.oneof(
  fc.integer({ min: -MAX_QUANTITY, max: -1 }),
  fc.integer({ min: 1, max: MAX_QUANTITY }),
);
const positionArbitrary = fc.nat({ max: MAX_ACTIONS - 1 });
const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constant("deliver" as const), quantity: quantityArbitrary }), weight: 3 },
  {
    arbitrary: fc.record({
      kind: fc.constant("editDeliveryNoteLine" as const),
      position: positionArbitrary,
      quantity: quantityArbitrary,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({ kind: fc.constant("deleteDeliveryNoteLine" as const), position: positionArbitrary }),
    weight: 2,
  },
  { arbitrary: fc.record({ kind: fc.constant("editQuantity" as const), quantity: quantityArbitrary }), weight: 1 },
  {
    arbitrary: fc.record({
      kind: fc.constant("setDeleted" as const),
      target: fc.constantFrom<TDeletable>("sellOrderLine", "sellOrder"),
      deleted: fc.boolean(),
    }),
    weight: 1,
  },
);
const historyArbitrary: fc.Arbitrary<THistory> = fc.record({
  quantity: quantityArbitrary,
  actions: fc.array(actionArbitrary, { maxLength: MAX_ACTIONS }),
});

// The states the laws depend on, read from the model's steps
const TAKEN_BACK_BEYOND_DELIVERED = "a deletion leaves more taken back than delivered";
const OVER_DELIVERED = "over-delivered";
const OVER_DELIVERY_CORRECTED = "an over-delivery corrected below the ordered quantity";
const REFUSED_SIGN_CHANGE = "refused: the ordered quantity changes sign";
const REFUSED_DELETED = "refused: a delivery of a deleted Línea or Pedido with something pending";
const CHANGED_WHILE_DELETED = "an Albarán line of a deleted Línea edited or deleted";
const RESTORED_DELIVERED = "a restored Línea delivered";
const SET_TO_DELIVERED = "the ordered quantity set to what was delivered";
const REFUSED_TAKES_BACK = "refused: adds to what is taken back beyond delivered";
const TAKEN_BACK_SHRUNK = "accepted: shrinks what is taken back beyond delivered, leaving some";
const REFUSED_NOTHING_PENDING = "refused: a delivery with nothing pending";
const RETURN_DELIVERED = "a return delivered";

const isOverDelivered = (line: TModelLine) =>
  Math.sign(sum(line.deliveryNoteLines)) === Math.sign(line.quantity) &&
  Math.abs(sum(line.deliveryNoteLines)) > Math.abs(line.quantity);

function getReachedStates(steps: ReadonlyArray<TModelStep>): Set<string> {
  const states = new Set<string>();
  let restored = false;
  for (const { action, before, attempted, outcome } of steps) {
    const accepted = outcome === "accepted";
    const isDeleted = before.deleted.sellOrderLine || before.deleted.sellOrder;
    if (outcome === "refused" && action.kind === "deliver" && isDeleted && getInStepPendingQuantity(before) !== 0) {
      states.add(REFUSED_DELETED);
    }
    if (accepted && isDeleted && (action.kind === "editDeliveryNoteLine" || action.kind === "deleteDeliveryNoteLine")) {
      states.add(CHANGED_WHILE_DELETED);
    }
    if (accepted && action.kind === "setDeleted" && !action.deleted) restored = true;
    if (accepted && action.kind === "deliver" && restored) states.add(RESTORED_DELIVERED);
    if (outcome === "refused" && action.kind === "editQuantity") states.add(REFUSED_SIGN_CHANGE);
    if (accepted && action.kind === "deleteDeliveryNoteLine" && getTakenBackBeyondDelivered(attempted) > 0) {
      states.add(TAKEN_BACK_BEYOND_DELIVERED);
    }
    if (accepted && isOverDelivered(attempted)) states.add(OVER_DELIVERED);
    if (
      accepted &&
      action.kind === "editDeliveryNoteLine" &&
      isOverDelivered(before) &&
      getInStepPendingQuantity(attempted) !== 0
    ) {
      states.add(OVER_DELIVERY_CORRECTED);
    }
    if (
      accepted &&
      action.kind === "editQuantity" &&
      before.deliveryNoteLines.length > 0 &&
      action.quantity === sum(before.deliveryNoteLines)
    ) {
      states.add(SET_TO_DELIVERED);
    }
    if (outcome === "refused" && addsToTakenBack(before, attempted)) states.add(REFUSED_TAKES_BACK);
    if (
      accepted &&
      action.kind !== "deleteDeliveryNoteLine" &&
      getTakenBackBeyondDelivered(attempted) > 0 &&
      getTakenBackBeyondDelivered(attempted) < getTakenBackBeyondDelivered(before)
    ) {
      states.add(TAKEN_BACK_SHRUNK);
    }
    if (outcome === "refused" && action.kind === "deliver" && getInStepPendingQuantity(before) === 0) {
      states.add(REFUSED_NOTHING_PENDING);
    }
    if (accepted && action.kind === "deliver" && before.quantity < 0) states.add(RETURN_DELIVERED);
  }
  return states;
}

// A constructed history enters its states with these actions, then goes on with the generated ones
const startingWith =
  (quantity: number, actions: Array<TAction>) =>
  (generated: THistory): THistory => ({
    quantity,
    actions: [...actions, ...generated.actions.slice(0, MAX_ACTIONS - actions.length)],
  });

const deliver = (quantity: number): TAction => ({ kind: "deliver", quantity });
const editDeliveryNoteLine = (position: number, quantity: number): TAction => ({
  kind: "editDeliveryNoteLine",
  position,
  quantity,
});
const deleteDeliveryNoteLine = (position: number): TAction => ({ kind: "deleteDeliveryNoteLine", position });
const editQuantity = (quantity: number): TAction => ({ kind: "editQuantity", quantity });
const setDeleted = (target: TDeletable, deleted: boolean): TAction => ({ kind: "setDeleted", target, deleted });

const histories = {
  arbitrary: historyArbitrary,
  states: [
    TAKEN_BACK_BEYOND_DELIVERED,
    OVER_DELIVERED,
    OVER_DELIVERY_CORRECTED,
    REFUSED_SIGN_CHANGE,
    REFUSED_DELETED,
    CHANGED_WHILE_DELETED,
    RESTORED_DELIVERED,
    SET_TO_DELIVERED,
    REFUSED_TAKES_BACK,
    TAKEN_BACK_SHRUNK,
    REFUSED_NOTHING_PENDING,
    RETURN_DELIVERED,
  ],
  runs: 100,
  fixedSeeds: [20261212],
  constructed: [
    {
      name: "deliver 7 of 10, take 3 back, delete the delivery first",
      enters: [TAKEN_BACK_BEYOND_DELIVERED],
      build: startingWith(10, [deliver(7), deliver(-3), deleteDeliveryNoteLine(0), deleteDeliveryNoteLine(0)]),
    },
    {
      name: "deliver 7 of 10, take 3 back, delete the delivery, shrink the take-back to 1",
      enters: [TAKEN_BACK_BEYOND_DELIVERED, TAKEN_BACK_SHRUNK],
      build: startingWith(10, [deliver(7), deliver(-3), deleteDeliveryNoteLine(0), editDeliveryNoteLine(0, -1)]),
    },
    {
      name: "a return of 2: receive 1, send 1, delete the receipt first",
      enters: [RETURN_DELIVERED, TAKEN_BACK_BEYOND_DELIVERED],
      build: startingWith(-2, [deliver(-1), deliver(1), deleteDeliveryNoteLine(0), deleteDeliveryNoteLine(0)]),
    },
    {
      name: "deliver 4 of 2, correct the Albarán line to 1",
      enters: [OVER_DELIVERED, OVER_DELIVERY_CORRECTED],
      build: startingWith(2, [deliver(4), editDeliveryNoteLine(0, 1)]),
    },
    {
      name: "deliver 4 of 10, try to turn the Línea into a return of 5",
      enters: [REFUSED_SIGN_CHANGE],
      build: startingWith(10, [deliver(4), editQuantity(-5)]),
    },
    {
      name: "deliver 4 of 10, delete the Pedido, deliver, correct the delivery, restore, deliver",
      enters: [REFUSED_DELETED, CHANGED_WHILE_DELETED, RESTORED_DELIVERED],
      build: startingWith(10, [
        deliver(4),
        setDeleted("sellOrder", true),
        deliver(2),
        editDeliveryNoteLine(0, 3),
        setDeleted("sellOrder", false),
        deliver(2),
      ]),
    },
    {
      name: "delete the Línea, deliver",
      enters: [REFUSED_DELETED],
      build: startingWith(10, [setDeleted("sellOrderLine", true), deliver(2)]),
    },
    // The two calibrations run these whole, with nothing generated after them
    {
      name: "deliver 6 of 10, lower the quantity to 6",
      enters: [SET_TO_DELIVERED],
      build: (): THistory => ({ quantity: 10, actions: [deliver(6), editQuantity(6)] }),
    },
    {
      name: "deliver 4 of 10, take 5 back",
      enters: [REFUSED_TAKES_BACK],
      build: (): THistory => ({ quantity: 10, actions: [deliver(4), deliver(-5)] }),
    },
    {
      name: "deliver all 3, deliver 1 more",
      enters: [REFUSED_NOTHING_PENDING],
      build: startingWith(3, [deliver(3), deliver(1)]),
    },
  ],
};

const describeAction = (action: TAction) => {
  switch (action.kind) {
    case "deliver":
    case "editQuantity":
      return `${action.kind} ${action.quantity}`;
    case "editDeliveryNoteLine":
      return `edit Albarán line ${action.position} to ${action.quantity}`;
    case "deleteDeliveryNoteLine":
      return `delete Albarán line ${action.position}`;
    case "setDeleted":
      return `${action.deleted ? "delete" : "restore"} ${action.target}`;
  }
};

const getCheckpoint = (index: number, action: TAction) => `after action ${index + 1} (${describeAction(action)})`;

// The driver runs each action through the server's steps, in the server's order, with the real guards and
// getPendingQuantity. It keeps the Línea row and its Albarán line quantities as the database would, and a step that
// throws leaves both as they were, as the transaction rolls back. A TRPCError BAD_REQUEST is the server refusing; any
// other error is recorded as such, and no law allows it. After each action it records the outcome, the refusal's
// message and the stored pending quantity, the facts the laws speak about
function driver(history: THistory, observe: (checkpoint: string, value: TStepObservation) => void): void {
  // sellOrderLine.create stores the quantity as the pending quantity
  let sellOrderLine = { id: SELL_ORDER_LINE_ID, quantity: history.quantity, pendingQuantity: history.quantity };
  let deliveryNoteLines: Array<number> = [];
  const deleted = { sellOrderLine: false, sellOrder: false };
  history.actions.forEach((action, index) => {
    const line = { ...sellOrderLine };
    const lines = [...deliveryNoteLines];
    // updateSellOrderLinePendingQuantity, given the delivered sum after the write
    const updatePendingQuantity = () => {
      line.pendingQuantity = getPendingQuantity(line.quantity, sum(lines));
    };
    let outcome: TStepObservation["outcome"] = "accepted";
    let refusal: string | undefined;
    try {
      switch (action.kind) {
        // src/trpc/delivery-note.ts, insertStagedSellOrderLines: the guards, the insert, then the pending quantity
        case "deliver":
          assertNoUndeliveredTakeBack(line, sum(lines), sum(lines) + action.quantity);
          assertSellOrderLineNotDelivered(line);
          assertSellOrderLineNotDeleted(
            { id: line.id, deletedAt: deleted.sellOrderLine ? new Date(0) : null },
            { deletedAt: deleted.sellOrder ? new Date(0) : null },
          );
          lines.push(action.quantity);
          updatePendingQuantity();
          break;
        // src/trpc/delivery-note-line.ts, update: the row is updated before the guard
        case "editDeliveryNoteLine": {
          if (lines.length === 0) {
            outcome = "skipped";
            break;
          }
          const position = action.position % lines.length;
          const addedPendingQuantity = lines[position] - action.quantity;
          lines[position] = action.quantity;
          assertNoUndeliveredTakeBack(line, sum(lines) + addedPendingQuantity, sum(lines));
          updatePendingQuantity();
          break;
        }
        // src/db/functions/delivery-note-line.ts, deleteDeliveryNoteLine: the row is deleted first
        case "deleteDeliveryNoteLine": {
          if (lines.length === 0) {
            outcome = "skipped";
            break;
          }
          lines.splice(action.position % lines.length, 1);
          updatePendingQuantity();
          break;
        }
        // src/trpc/sell-order-line.ts, update
        case "editQuantity":
          assertSellOrderLineKeepsSign(line, action.quantity);
          line.quantity = action.quantity;
          updatePendingQuantity();
          break;
        // src/trpc/sell-order-line.ts and src/trpc/sell-order.ts, delete and restore: they set deletedAt only
        case "setDeleted":
          if (deleted[action.target] === action.deleted) outcome = "skipped";
          deleted[action.target] = action.deleted;
          break;
      }
      sellOrderLine = line;
      deliveryNoteLines = lines;
    } catch (error) {
      if (error instanceof TRPCError && error.code === "BAD_REQUEST") {
        outcome = "refused";
        refusal = error.message;
      } else {
        outcome = `error: ${String(error)}`;
      }
    }
    observe(getCheckpoint(index, action), { outcome, pendingQuantity: sellOrderLine.pendingQuantity, refusal });
  });
}

const getStepObservations = (observations: ReadonlyArray<Observation>) =>
  observations.map(({ checkpoint, value }) => ({ checkpoint, ...(value as TStepObservation) }));

const corruptStep = (at: number, change: (value: TStepObservation) => TStepObservation) => ({
  corrupt: (trace: ReadonlyArray<Observation>) =>
    trace.map((observation, index) =>
      index === (at + trace.length) % trace.length
        ? { ...observation, value: change(observation.value as TStepObservation) }
        : observation,
    ),
});

// No law allows the server to throw on a valid action: it accepts it or refuses it
function rejectError(checkpoint: string, law: string, outcome: TStepObservation["outcome"]): Verdict | undefined {
  return outcome.startsWith("error")
    ? violation(checkpoint, `the server threw instead of accepting or refusing: ${outcome}`, law)
    : undefined;
}

const limits =
  "The driver stands in for the database and the transaction, and copies the order of the server's steps from " +
  "src/trpc/delivery-note.ts, src/trpc/delivery-note-line.ts, src/db/functions/delivery-note-line.ts and " +
  "src/trpc/sell-order-line.ts, so a change to that order is not seen. Albaranes written at the same time are not " +
  "run. Quantities stay between -12 and 12.";

oracleProperty({
  id: "sell-order-line-pending-in-step",
  law: {
    statement:
      "For every ordered quantity and every sequence the server accepts, of deliveries, Albarán line edits and " +
      "deletions, quantity edits, and deletions and restores of the Línea or its Pedido, in any order, the stored " +
      "pending quantity is the ordered quantity minus the delivered quantity (the sum of the Línea's current " +
      "Albarán lines), kept between 0 and the ordered quantity.",
    authority:
      'src/schemas/sell-order-line.ts: "the server keeps it in step with the quantity and the Albaranes"; ' +
      'src/trpc/sell-order-line.ts: "lowering it to what was delivered completes the Línea". Decision by Jaime ' +
      "Resano (GitHub Jaime02), 2026-12-12: the order of the deletions does not change it.",
    limits,
  },
  owns: ["src/lib/sell-order-line.ts#getPendingQuantity"],
  histories,
  model: (history) => model(history),
  reached: (_history, _trace, expected) => getReachedStates(expected),
  driver,
  // At each action: the stored pending quantity against the model's, ordered − delivered kept in range
  check: (history, observations, expected) => {
    for (const [index, { checkpoint, outcome, pendingQuantity }] of getStepObservations(observations).entries()) {
      const verdict =
        rejectError(checkpoint, IN_STEP_LAW, outcome) ??
        differs(
          checkpoint,
          IN_STEP_LAW,
          pendingQuantity,
          expected[index].pendingQuantity,
          "the stored pending quantity is not ordered − delivered, kept between 0 and the ordered quantity",
        );
      if (verdict) return verdict;
    }
    return differs("end of the history", IN_STEP_LAW, observations.length, history.actions.length) ?? pass;
  },
  calibrations: [
    {
      name: "a pending quantity one part off after lowering the quantity",
      law: IN_STEP_LAW,
      history: { constructed: "deliver 6 of 10, lower the quantity to 6" },
      ...corruptStep(-1, (value) => ({ ...value, pendingQuantity: value.pendingQuantity + 1 })),
    },
  ],
});

oracleProperty({
  id: "sell-order-line-pending-refusals",
  law: {
    statement:
      "For every state reached by a sequence the server accepts, a delivery or an Albarán line edit is refused when " +
      "it would add to the parts taken back beyond what was delivered (a delivered quantity of the opposite sign to " +
      "the ordered one), a delivery also when nothing is pending or the Línea or its Pedido is deleted, and a " +
      "quantity edit when it changes the sign of the quantity; nothing else is refused, and a refusal gives the " +
      "message of a reason that applies.",
    authority:
      'src/db/functions/delivery-note-line.ts: "a Línea that is already delivered must not be delivered again". ' +
      "Decisions by Jaime Resano (GitHub Jaime02), 2026-12-12: no take-back of parts never delivered; correcting an " +
      "over-delivery to any quantity still delivered is accepted, and so is shrinking a take-back that a deleted " +
      "delivery left beyond what was delivered; 2026-12-13, a Línea keeps its sign, and a deleted Línea or Pedido " +
      "is not delivered.",
    limits,
  },
  // The refusal of a delivery with nothing pending reads the pending quantity that getPendingQuantity stored
  owns: [
    "src/lib/sell-order-line.ts#getPendingQuantity",
    "src/db/functions/delivery-note-line.ts#assertNoUndeliveredTakeBack",
    "src/db/functions/delivery-note-line.ts#assertSellOrderLineNotDelivered",
    "src/db/functions/delivery-note-line.ts#assertSellOrderLineNotDeleted",
    "src/db/functions/delivery-note-line.ts#assertSellOrderLineKeepsSign",
  ],
  histories,
  model: (history) => model(history),
  reached: (_history, _trace, expected) => getReachedStates(expected),
  driver,
  // At each delivery, Albarán line edit and quantity edit: accepted or refused against the model, and a refusal's
  // message against the reasons that apply
  check: (history, observations, expected) => {
    for (const [index, { checkpoint, outcome, refusal }] of getStepObservations(observations).entries()) {
      const { refusals } = expected[index];
      const verdict =
        rejectError(checkpoint, REFUSALS_LAW, outcome) ??
        differs(
          checkpoint,
          REFUSALS_LAW,
          outcome,
          expected[index].outcome,
          "the server's decision differs from the rule of what is refused",
        ) ??
        (refusal === undefined || refusals.includes(refusal)
          ? undefined
          : violation(
              checkpoint,
              `the refusal says "${refusal}", which is not why it is refused: ${refusals.map((reason) => `"${reason}"`).join(" or ")}`,
              REFUSALS_LAW,
            ));
      if (verdict) return verdict;
    }
    return differs("end of the history", REFUSALS_LAW, observations.length, history.actions.length) ?? pass;
  },
  calibrations: [
    {
      name: "a take-back of more than was delivered accepted",
      law: REFUSALS_LAW,
      history: { constructed: "deliver 4 of 10, take 5 back" },
      ...corruptStep(-1, (value) => ({ ...value, outcome: "accepted" })),
    },
    {
      name: "a take-back of more than was delivered refused as already delivered",
      law: REFUSALS_LAW,
      history: { constructed: "deliver 4 of 10, take 5 back" },
      ...corruptStep(-1, (value) => ({ ...value, refusal: NOTHING_PENDING })),
    },
    {
      name: "a deletion of an Albarán line refused",
      law: REFUSALS_LAW,
      history: { constructed: "deliver 7 of 10, take 3 back, delete the delivery first" },
      ...corruptStep(2, (value) => ({ ...value, outcome: "refused" })),
    },
    {
      name: "a deletion of the Línea refused",
      law: REFUSALS_LAW,
      history: { constructed: "delete the Línea, deliver" },
      ...corruptStep(0, (value) => ({ ...value, outcome: "refused" })),
    },
  ],
});
