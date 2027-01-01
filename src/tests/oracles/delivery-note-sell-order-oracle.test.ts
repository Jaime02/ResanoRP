/*
This oracle owns what an Albarán may do to the Líneas de pedido: what a delivery, a change of Albarán lines or of an
ordered quantity writes or refuses, through the real tRPC router on a real Postgres. It owns src/trpc/delivery-note.ts
(createWithLines, appendLines, delete), src/trpc/delivery-note-line.ts and src/db/functions/delivery-note-line.ts.

```ts
createWithLines({ stagedSellOrderLines }) // → pending = ordered − delivered, kept between 0 and ordered
appendLines({ deliveryNoteId, stagedSellOrderLines }) // → refused: another Cliente's Línea, nothing written
//                                                    // → refused: a second Pedido for a Cliente that splits them
createWithLines(staged) // → new lines carry the VAT and the Referencia's client description of that moment
createWithLines(staged) // → reads no Pedido, Referencia or delivered quantity of a Línea that is not staged
deliveryNoteLine.updatePrice({ id, unitPrice }) // → refused when not the Administrador
sellOrderLine.update({ id, quantity: -5 }) // → refused: an order never becomes a return
sellOrderLine.delete({ id }) // → refused: the Líneas of a deleted Pedido are frozen
```

A request lists several Líneas and the server takes them one at a time, so a refusal of the third must also undo the
first two, the Albarán, its number and the Factura flags it reset. Two requests sent at the same time each read a
Línea that the other is about to change, so both can deliver what only one of them may.

Three things make the behavior. The delivered quantity of a Línea is the sum of its current Albarán lines. The staged
lines of a request are deliveries made one after the other, the ones at 0 left out. The rows before a request (ordered
quantities, Albarán lines, deletions, the Cliente's split setting, the VAT, the Referencias, the Factura flags) decide
everything it may do.

In step: the pending quantity is the ordered one minus the delivered one, kept between 0 and the ordered one, and an
accepted request moves the delivered quantity by what it asked for. Refused: parts taken back that were never
delivered, a Línea with nothing pending, a deleted Línea or Pedido delivered, a quantity that changes sign, the
quantity of a deleted Línea changed, and a Línea of a deleted Pedido changed, deleted or restored; nothing is refused
without a reason, and the message is one that applies. Cliente: every delivered Línea is of the Albarán's
Cliente, an Albarán of a Cliente that splits Pedidos holds one, and a refused request writes nothing. New lines: on
the Albarán of the request, with the configured VAT, never changed later, and the Referencia's client description,
else the Línea's. Price: only the Administrador sets one. At once: two requests sent together end as one after the
other would. That extends to edits and deletions sent at the same time, to the Albarán a new line lands on, and to
"admin only" and "accounted Factura" as reasons to refuse (approved by Jaime Resano (GitHub Jaime02), 2026-12-14).
Reads: a delivery reads no Pedido, Referencia or delivered quantity other than those of its staged Líneas. A query that
lost its filter would accept and write the same things, and get slower with every Pedido and Albarán of the company.

The model reads only the rows as they were before each request, so a wrong row is judged where it is written and does
not spread to later requests. Every law is a relation between those rows and the rows after. The request positions are
resolved against the same rows, so no history asks for a row the screens could not show. Reads are what comes back
to the server while a delivery runs: each Pedido and Referencia is seeded with a mark, looked for in every result, and
a delivered quantity is known by its Línea, which Postgres says came from the Albarán lines whatever the query names it.

Limits: ordered and staged quantities stay between -8 and 8. A request that names one Línea twice is read as two
deliveries in its order; the screens can not send it. The races are the ones listed in
RACES, with both requests alike enough that either order ends the same. Each race runs with either request paused before
each of its statements, the other running to its end or to a lock, so one history pauses one request once. The deletion of an Albarán and a line added to it at once are run paused at every statement of the first one. Albarán numbering and dates, Factura state after a change, printing and the audit log are other contracts. A read is
seen only if its result holds the Pedido's notes, the Referencia's code or the Línea of an Albarán line, rows Postgres
scans without returning are not reads, and the reads of requests sent at once are not judged.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { Client } from "pg";
import type { FieldDef } from "pg";

import { ADMIN_ONLY_MESSAGE } from "@/messages/common";
import {
  ACCOUNTED_DELIVERY_NOTE_MESSAGE,
  CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
  DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE,
  PENDING_QUANTITY_EXCEEDED_MESSAGE,
  SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE,
  SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE,
  SELL_ORDER_LINE_NOT_OF_CLIENT_MESSAGE,
} from "@/messages/delivery-note";
import {
  DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE,
  SELL_ORDER_LINE_NOT_FOUND_MESSAGE,
  SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE,
} from "@/messages/sell-order";
import { MAX_VAT_PERCENTAGE } from "@/schemas";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { interleave } = await import("./interleave");

interface TResult {
  fields: Array<FieldDef>;
  rows: Array<object>;
}

// The results that come back to the server while a delivery runs, whether it asked with a promise or a callback
let results: Array<TResult> | undefined;
const query = Reflect.get(Client.prototype, "query") as (...args: Array<unknown>) => unknown;
Client.prototype.query = function (this: Client, ...args: Array<unknown>) {
  const received = results;
  if (received === undefined) return query.apply(this, args);
  const keep = (result: TResult | undefined) => result && received.push(result);
  const callback = args.at(-1);
  if (typeof callback === "function") {
    return query.apply(this, [
      ...args.slice(0, -1),
      (error: unknown, result: TResult | undefined) => {
        keep(result);
        callback(error, result);
      },
    ]);
  }
  const answer = query.apply(this, args) as Promise<TResult>;
  // Registered before the caller's, so it runs first, and the caller sees the rejection
  void answer.then(keep, () => undefined);
  return answer;
} as typeof Client.prototype.query;

const {
  rows: [deliveredLineColumn],
} = await db.$client.query<Pick<FieldDef, "tableID" | "columnID">>(
  `SELECT attrelid::integer AS "tableID", attnum::integer AS "columnID" FROM pg_attribute
   WHERE attrelid = 'delivery_note_line'::regclass AND attname = 'sellOrderLineId'`,
);

// The Líneas de pedido of the Albarán lines in the results, which come as objects or as arrays
const getDeliveredLines = (received: Array<TResult>): Array<number> => [
  ...new Set(
    received.flatMap(({ fields, rows }) => {
      const at = fields.findIndex(
        ({ tableID, columnID }) => tableID === deliveredLineColumn.tableID && columnID === deliveredLineColumn.columnID,
      );
      return at === -1 ? [] : rows.map((row) => Object.values(row)[at] as number);
    }),
  ),
];

const markOrder = (order: number) => `<pedido ${order}>`;
const markReference = (line: number) => `<referencia ${line}>`;

// Two Pedidos of each Cliente, so either one can be refused a second Pedido. The first Pedido has two Líneas
const ORDER_CLIENTS = [1, 1, 2, 2];
const LINE_ORDERS = [1, 1, 2, 3, 4];
const MAX_QUANTITY = 8;
const MAX_ACTIONS = 12;
const FIRST_VAT = 21;
// Refused by the schema before anything is read, so any message will do
const INVALID = "the request is not valid";

interface TStaged {
  line: number;
  quantity: number;
}

type TAction =
  | { kind: "create"; client: number; staged: Array<TStaged>; admin: boolean }
  | { kind: "append"; note: number; staged: Array<TStaged>; admin: boolean }
  // A Línea of the Albarán typed by hand, without a Línea de pedido
  | { kind: "addLine"; note: number; quantity: number; price: string | null; admin: boolean }
  | { kind: "editLine"; position: number; quantity: number; admin: boolean }
  | { kind: "setPrice"; position: number; price: string; admin: boolean }
  | { kind: "deleteLine"; position: number; admin: boolean }
  | { kind: "deleteNote"; note: number; admin: boolean }
  | { kind: "editQuantity"; line: number; quantity: number }
  | { kind: "setDeleted"; line: number; target: "line" | "order"; deleted: boolean }
  // What happens around the Albaranes: a Factura takes one, the VAT changes, a Referencia is renamed
  | { kind: "invoice"; note: number; accounted: boolean; sent: boolean }
  | { kind: "setVat"; vat: number }
  | { kind: "rename"; line: number };

interface THistory {
  split: Array<boolean>;
  lines: Array<{ quantity: number; referenced: boolean }>;
  actions: Array<TAction>;
}

// ---- The rows, as the model reads them ----

interface TLine {
  id: number;
  order: number;
  client: number;
  quantity: number;
  pending: number;
  lineDeleted: boolean;
  orderDeleted: boolean;
  // The Referencia's client description, else the Línea's own
  description: string;
  referenced: boolean;
}
interface TNote {
  id: number;
  client: number;
  invoice: { accounted: boolean; sent: boolean } | null;
}
interface TNoteLine {
  id: number;
  note: number;
  line: number | null;
  quantity: number;
  vat: number;
  description: string;
  price: number | null;
}
interface TState {
  vat: number;
  splitting: Array<number>;
  lines: Array<TLine>;
  notes: Array<TNote>;
  noteLines: Array<TNoteLine>;
}

interface TStepObservation {
  outcome: "accepted" | "refused" | "skipped" | `error: ${string}`;
  refusal?: string;
  // The tables with a row added, changed or removed
  changed: Array<string>;
  // The Pedidos, and the Líneas whose Referencia or delivered quantity, a delivery read
  read: { orders: Array<number>; references: Array<number>; delivered: Array<number> };
  state: TState;
}

// ---- The model ----

const sum = (quantities: Array<number>) => quantities.reduce((total, quantity) => total + quantity, 0);
const getDelivered = (noteLines: Array<{ line: number | null; quantity: number }>, line: number) =>
  sum(noteLines.filter((each) => each.line === line).map((each) => each.quantity));
const getOwed = (ordered: number, delivered: number) => {
  const owed = ordered - delivered;
  if (ordered > 0) return owed < 0 ? 0 : Math.min(owed, ordered);
  return owed > 0 ? 0 : Math.max(owed, ordered);
};
// How far the delivered quantity points the other way from the ordered one
const getTakenBack = (ordered: number, delivered: number) =>
  Math.sign(delivered) === -Math.sign(ordered) ? Math.abs(delivered) : 0;
const pick = <TItem>(items: Array<TItem>, position: number): TItem | undefined => items[position % items.length];

// The action on the rows it names, or undefined when there are none, as no screen could send that
function resolve(state: TState, action: TAction) {
  switch (action.kind) {
    case "create":
    case "setVat":
      return action;
    case "append":
    case "addLine":
    case "deleteNote":
    case "invoice": {
      const note = pick(state.notes, action.note);
      return note && { ...action, note };
    }
    case "editLine":
    case "setPrice":
    case "deleteLine": {
      const noteLine = pick(state.noteLines, action.position);
      return noteLine && { ...action, noteLine, note: state.notes.find((note) => note.id === noteLine.note)! };
    }
    case "editQuantity":
      return { ...action, line: state.lines[action.line] };
    case "setDeleted": {
      const line = state.lines[action.line];
      const deleted = action.target === "line" ? line.lineDeleted : line.orderDeleted;
      return deleted === action.deleted ? undefined : { ...action, line };
    }
    case "rename": {
      const line = state.lines[action.line];
      return line.referenced ? { ...action, line } : undefined;
    }
  }
}
type TRequest = NonNullable<ReturnType<typeof resolve>>;

// The staged lines of a delivery as the Albarán lines they would be, those at 0 left out
const getStaged = (state: TState, staged: Array<TStaged>) =>
  staged.filter(({ quantity }) => quantity !== 0).map(({ line, quantity }) => ({ line: state.lines[line], quantity }));

const hasPrice = (price: string | null) => price !== null && price !== "";

// Every reason that applies to the request, none when the server has to take it
function getReasons(state: TState, request: TRequest): Array<string> {
  const reasons: Array<string> = [];
  const isAccounted = (note: TNote) => note.invoice?.accounted === true;
  const addTakeBack = (line: TLine, before: number, after: number) => {
    if (getTakenBack(line.quantity, after) > getTakenBack(line.quantity, before)) {
      reasons.push(PENDING_QUANTITY_EXCEEDED_MESSAGE(line.id));
    }
  };
  switch (request.kind) {
    case "create":
    case "append": {
      const staged = getStaged(state, request.staged);
      if (staged.length === 0) return [INVALID];
      const client = request.kind === "create" ? request.client : request.note.client;
      const noteLines =
        request.kind === "create" ? [] : state.noteLines.filter((each) => each.note === request.note.id);
      if (request.kind === "append" && isAccounted(request.note) && !request.admin) {
        reasons.push(ACCOUNTED_DELIVERY_NOTE_MESSAGE(request.note.id));
      }
      // The deliveries are made one after the other, so each one sees those before it that could be made
      const delivered: Array<{ line: number; quantity: number }> = [];
      for (const { line, quantity } of staged) {
        const before = getDelivered(state.noteLines, line.id) + getDelivered(delivered, line.id);
        const count = reasons.length;
        if (line.client !== client) reasons.push(SELL_ORDER_LINE_NOT_OF_CLIENT_MESSAGE(line.id));
        addTakeBack(line, before, before + quantity);
        if (getOwed(line.quantity, before) === 0) reasons.push(SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE(line.id));
        if (line.lineDeleted || line.orderDeleted)
          reasons.push(SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE(line.id));
        const onNote = [...noteLines, ...delivered].flatMap((each) => (each.line === null ? [] : [each.line]));
        if (state.splitting.includes(client) && onNote.some((id) => state.lines[id - 1].order !== line.order)) {
          reasons.push(CLIENT_SPLITS_SELL_ORDERS_MESSAGE);
        }
        if (reasons.length === count) delivered.push({ line: line.id, quantity });
      }
      break;
    }
    case "editLine": {
      const { noteLine } = request;
      if (noteLine.line !== null) {
        const before = getDelivered(state.noteLines, noteLine.line);
        addTakeBack(state.lines[noteLine.line - 1], before, before - noteLine.quantity + request.quantity);
      }
      if (isAccounted(request.note) && !request.admin) reasons.push(ACCOUNTED_DELIVERY_NOTE_MESSAGE(request.note.id));
      break;
    }
    case "addLine":
      if (!request.admin && hasPrice(request.price)) reasons.push(DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE);
      if (!request.admin && isAccounted(request.note)) {
        reasons.push(ACCOUNTED_DELIVERY_NOTE_MESSAGE(request.note.id));
      }
      break;
    case "setPrice":
    case "deleteLine":
    case "deleteNote":
      if (!request.admin) reasons.push(ADMIN_ONLY_MESSAGE);
      break;
    case "setDeleted":
      if (request.target === "line" && request.line.orderDeleted) {
        reasons.push(DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE);
      }
      break;
    case "editQuantity":
      if (request.line.lineDeleted) reasons.push(SELL_ORDER_LINE_NOT_FOUND_MESSAGE(request.line.id));
      if (request.line.orderDeleted) reasons.push(DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE);
      if (Math.sign(request.quantity) !== Math.sign(request.line.quantity)) {
        reasons.push(SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE(request.line.id));
      }
      break;
  }
  return reasons;
}

// What the request, once accepted, adds to the delivered quantity of a Línea
function getDeliveredChange(state: TState, request: TRequest, line: number): number {
  switch (request.kind) {
    case "create":
    case "append":
      return sum(
        getStaged(state, request.staged)
          .filter((each) => each.line.id === line)
          .map((each) => each.quantity),
      );
    case "editLine":
      return request.noteLine.line === line ? request.quantity - request.noteLine.quantity : 0;
    case "deleteLine":
      return request.noteLine.line === line ? -request.noteLine.quantity : 0;
    case "deleteNote":
      return -getDelivered(
        state.noteLines.filter((each) => each.note === request.note.id),
        line,
      );
    default:
      return 0;
  }
}

// The Albarán lines an accepted request makes, as the rows would show them
function getNewLines(state: TState, request: TRequest) {
  if (request.kind === "create" || request.kind === "append") {
    return getStaged(state, request.staged).map(({ line, quantity }) => ({
      line: line.id,
      quantity,
      vat: state.vat,
      description: line.description,
    }));
  }
  return request.kind === "addLine"
    ? [{ line: null, quantity: request.quantity, vat: state.vat, description: "typed" }]
    : [];
}

const setsPrice = (request: TRequest) =>
  request.kind === "setPrice" || (request.kind === "addLine" && hasPrice(request.price));
const isDelivery = (request: TRequest): request is Extract<TRequest, { kind: "create" | "append" }> =>
  request.kind === "create" || request.kind === "append";

interface TStep {
  checkpoint: string;
  before: TState;
  request: TRequest | undefined;
  reasons: Array<string>;
  observation: TStepObservation;
}

// The model: each request against the rows the driver found before sending it. The start is the first step, so the
// rows the server holds before any request are judged too
function model(history: THistory, trace: ReadonlyArray<Observation>): Array<TStep> {
  const observed = trace.map(({ checkpoint, value }) => ({ checkpoint, observation: value as TStepObservation }));
  return observed.map(({ checkpoint, observation }, index) => {
    const before = observed[Math.max(index - 1, 0)].observation.state;
    const request = index === 0 ? undefined : resolve(before, history.actions[index - 1]);
    return { checkpoint, before, request, reasons: request ? getReasons(before, request) : [], observation };
  });
}

// ---- The states the laws depend on ----

const ALL_ZERO = "staged lines all at 0";
const SOME_ZERO = "staged lines some at 0";
const SAME_LINE_TWICE = "one Línea twice in a request";
const DELETED_STAGED = "a deleted Línea or Pedido staged with something pending";
const RETURN_DELIVERED = "a return delivered";
const SEVERAL_LINES_DELETED = "an Albarán with several lines of one Línea deleted";
const REFUSED_AFTER_WRITES = "a request refused on a later line";
const SECOND_ORDER = "a second Pedido for a Cliente that splits them";
const FOREIGN_LINE = "another Cliente's Línea staged";
const ACCOUNTED_REFUSED = "a non-admin changes an accounted Factura's Albarán";
const VAT_CHANGED = "a line made after the VAT changed";
const RENAMED = "a line made after its Referencia was renamed";
const PRICE_BY_NON_ADMIN = "a non-admin sets a price";
const NOTHING_PENDING = "a Línea with nothing pending delivered";
const TAKES_BACK = "more taken back than delivered";
const SIGN_CHANGE = "the ordered quantity changes sign";
const DELIVERED_QUANTITY_SET = "the ordered quantity lowered to what was delivered";
const ADMIN_ON_ACCOUNTED = "the Administrador changes an accounted Factura's Albarán";
const EDIT_TAKES_BACK = "an edit of a later line takes back more than delivered";
const DELETED_BESIDE_ANOTHER = "an Albarán deleted beside another with lines";
const DELIVERED_BESIDE = "a delivery while a Línea it does not stage is delivered";
const HAND_TYPED_CHANGED = "a hand-typed line edited and deleted";
const DELETED_QUANTITY_EDITED = "the quantity of a deleted Línea changed";
const FROZEN_LINE = "a Línea of a deleted Pedido changed, deleted or restored";
const STATES = [
  ADMIN_ON_ACCOUNTED,
  EDIT_TAKES_BACK,
  DELETED_BESIDE_ANOTHER,
  DELIVERED_BESIDE,
  HAND_TYPED_CHANGED,
  ALL_ZERO,
  SOME_ZERO,
  SAME_LINE_TWICE,
  DELETED_STAGED,
  RETURN_DELIVERED,
  SEVERAL_LINES_DELETED,
  REFUSED_AFTER_WRITES,
  SECOND_ORDER,
  FOREIGN_LINE,
  ACCOUNTED_REFUSED,
  VAT_CHANGED,
  RENAMED,
  PRICE_BY_NON_ADMIN,
  NOTHING_PENDING,
  TAKES_BACK,
  SIGN_CHANGE,
  DELIVERED_QUANTITY_SET,
  DELETED_QUANTITY_EDITED,
  FROZEN_LINE,
];

function getStates(steps: Array<TStep>): Set<string> {
  const states = new Set<string>();
  const renamed = new Set<number>();
  let vatChanged = false;
  const has = (reasons: Array<string>, message: (id: number) => string) =>
    LINE_ORDERS.some((_, index) => reasons.includes(message(index + 1)));
  for (const { before, request, reasons } of steps) {
    if (!request) continue;
    if (request.kind === "setVat" && request.vat !== FIRST_VAT) vatChanged = true;
    if (request.kind === "rename") renamed.add(request.line.id);
    if (vatChanged && getNewLines(before, request).length > 0 && reasons.length === 0) states.add(VAT_CHANGED);
    if (isDelivery(request)) {
      const staged = getStaged(before, request.staged);
      const ids = staged.map(({ line }) => line.id);
      if (staged.length === 0) states.add(ALL_ZERO);
      else if (staged.length < request.staged.length) states.add(SOME_ZERO);
      if (new Set(ids).size < ids.length) states.add(SAME_LINE_TWICE);
      if (ids.length > 0 && before.noteLines.some(({ line }) => line !== null && !ids.includes(line))) {
        states.add(DELIVERED_BESIDE);
      }
      if (reasons.length === 0 && ids.some((id) => renamed.has(id))) states.add(RENAMED);
      if (reasons.length === 0 && staged.some(({ line }) => line.quantity < 0)) states.add(RETURN_DELIVERED);
      if (
        staged.some(
          ({ line }) =>
            (line.lineDeleted || line.orderDeleted) &&
            getOwed(line.quantity, getDelivered(before.noteLines, line.id)) !== 0,
        )
      ) {
        states.add(DELETED_STAGED);
      }
      const first =
        staged.length > 1 ? getReasons(before, { ...request, staged: request.staged.slice(0, 1) }) : [INVALID];
      if (first.length === 0 && reasons.length > 0) states.add(REFUSED_AFTER_WRITES);
      if (reasons.includes(CLIENT_SPLITS_SELL_ORDERS_MESSAGE)) states.add(SECOND_ORDER);
      if (has(reasons, SELL_ORDER_LINE_NOT_OF_CLIENT_MESSAGE)) states.add(FOREIGN_LINE);
      if (has(reasons, SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE)) states.add(NOTHING_PENDING);
    }
    if ("note" in request && request.note.invoice?.accounted === true && "admin" in request && request.admin) {
      if (reasons.length === 0) states.add(ADMIN_ON_ACCOUNTED);
    }
    if (request.kind === "editLine") {
      const isLater = before.noteLines[0].id !== request.noteLine.id;
      if (isLater && has(reasons, PENDING_QUANTITY_EXCEEDED_MESSAGE)) states.add(EDIT_TAKES_BACK);
    }
    if ((request.kind === "editLine" || request.kind === "deleteLine") && request.noteLine.line === null) {
      if (reasons.length === 0) states.add(HAND_TYPED_CHANGED);
    }
    if (request.kind === "deleteNote" && request.admin) {
      if (before.noteLines.some((each) => each.note !== request.note.id)) states.add(DELETED_BESIDE_ANOTHER);
      const lines = before.noteLines.filter((each) => each.note === request.note.id && each.line !== null);
      if (new Set(lines.map((each) => each.line)).size < lines.length) states.add(SEVERAL_LINES_DELETED);
    }
    if ("note" in request && request.kind !== "invoice" && reasons.some((reason) => reason.includes("contabilizada"))) {
      states.add(ACCOUNTED_REFUSED);
    }
    if (setsPrice(request) && "admin" in request && !request.admin) states.add(PRICE_BY_NON_ADMIN);
    if (has(reasons, PENDING_QUANTITY_EXCEEDED_MESSAGE)) states.add(TAKES_BACK);
    const changesLine = request.kind === "editQuantity" || (request.kind === "setDeleted" && request.target === "line");
    if (changesLine && request.line.orderDeleted) states.add(FROZEN_LINE);
    if (request.kind === "editQuantity") {
      if (request.line.lineDeleted) states.add(DELETED_QUANTITY_EDITED);
      if (has(reasons, SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE)) states.add(SIGN_CHANGE);
      else if (reasons.length === 0 && request.quantity === getDelivered(before.noteLines, request.line.id))
        states.add(DELIVERED_QUANTITY_SET);
    }
  }
  return states;
}

// ---- The histories ----

const quantity = fc.oneof(
  fc.integer({ min: -MAX_QUANTITY, max: -1 }),
  fc.integer({ min: 1, max: MAX_QUANTITY }),
  fc.integer({ min: 1, max: MAX_QUANTITY }),
);
const position = fc.nat({ max: 11 });
const lineIndex = fc.nat({ max: LINE_ORDERS.length - 1 });
const admin = fc.constantFrom(true, true, true, false);
const price = fc.constantFrom("0", "1.5");
const staged = fc.array(
  fc.record({
    line: lineIndex,
    quantity: fc.oneof({ arbitrary: quantity, weight: 5 }, { arbitrary: fc.constant(0), weight: 1 }),
  }),
  { minLength: 1, maxLength: 4 },
);
const kind = <TKind extends TAction["kind"]>(value: TKind) => ({ kind: fc.constant(value) });

const actionArbitrary: fc.Arbitrary<TAction> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ ...kind("create"), client: fc.constantFrom(1, 1, 1, 2), staged, admin }) },
  { weight: 3, arbitrary: fc.record({ ...kind("append"), note: position, staged, admin }) },
  {
    weight: 1,
    arbitrary: fc.record({
      ...kind("addLine"),
      note: position,
      quantity,
      price: fc.constantFrom(null, "", "0", "1.5"),
      admin,
    }),
  },
  { weight: 2, arbitrary: fc.record({ ...kind("editLine"), position, quantity, admin }) },
  { weight: 1, arbitrary: fc.record({ ...kind("setPrice"), position, price, admin }) },
  { weight: 2, arbitrary: fc.record({ ...kind("deleteLine"), position, admin }) },
  { weight: 1, arbitrary: fc.record({ ...kind("deleteNote"), note: position, admin }) },
  { weight: 1, arbitrary: fc.record({ ...kind("editQuantity"), line: lineIndex, quantity }) },
  {
    weight: 1,
    arbitrary: fc.record({
      ...kind("setDeleted"),
      line: lineIndex,
      target: fc.constantFrom<"line" | "order">("line", "order"),
      deleted: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ ...kind("invoice"), note: position, accounted: fc.boolean(), sent: fc.boolean() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ ...kind("setVat"), vat: fc.constantFrom(0, 10, FIRST_VAT, MAX_VAT_PERCENTAGE) }),
  },
  { weight: 1, arbitrary: fc.record({ ...kind("rename"), line: lineIndex }) },
);

const historyArbitrary: fc.Arbitrary<THistory> = fc.record({
  split: fc.array(fc.boolean(), { minLength: 2, maxLength: 2 }),
  lines: fc.array(fc.record({ quantity, referenced: fc.boolean() }), {
    minLength: LINE_ORDERS.length,
    maxLength: LINE_ORDERS.length,
  }),
  actions: fc.array(actionArbitrary, { maxLength: MAX_ACTIONS, size: "max" }),
});

const stage = (...pairs: Array<[number, number]>) => pairs.map(([line, quantity]) => ({ line, quantity }));
const create = (pairs: Array<[number, number]>, client = 1, admin = true): TAction => ({
  kind: "create",
  client,
  staged: stage(...pairs),
  admin,
});
const append = (pairs: Array<[number, number]>, admin = true): TAction => ({
  kind: "append",
  note: 0,
  staged: stage(...pairs),
  admin,
});
const editQuantity = (line: number, quantity: number): TAction => ({ kind: "editQuantity", line, quantity });

// The first Cliente splits Pedidos, the first Línea orders 8, the second is a return of 8, and the others order 8
const scenario = (actions: Array<TAction>): THistory => ({
  split: [true, false],
  lines: [8, -8, 8, 8, 8].map((quantity, index) => ({ quantity, referenced: index !== 2 })),
  actions,
});

const PLAIN = "deliver 6 of 8, lower the quantity to 6";
const OVER_TAKE_BACK = "deliver 4 of 8, take 5 back";
const NON_ADMIN_PRICE = "a non-admin prices a line";
const DELETED = "delete the Pedido, deliver";
const SIGN = "turn a delivered order into a return";
const FROZEN = "change a deleted Línea, and the Líneas of a deleted Pedido";

const histories = {
  arbitrary: historyArbitrary,
  states: STATES,
  runs: 8,
  bases: 1,
  fixedSeeds: [20261212],
  constructed: [
    {
      name: PLAIN,
      enters: [DELIVERED_QUANTITY_SET],
      build: () => scenario([create([[0, 6]]), editQuantity(0, 6)]),
    },
    {
      name: OVER_TAKE_BACK,
      enters: [TAKES_BACK],
      build: () => scenario([create([[0, 4]]), append([[0, -5]])]),
    },
    {
      name: NON_ADMIN_PRICE,
      enters: [PRICE_BY_NON_ADMIN],
      build: () =>
        scenario([
          create([[0, 2]]),
          { kind: "setPrice", position: 0, price: "0", admin: false },
          { kind: "addLine", note: 0, quantity: 1, price: "0", admin: false },
          { kind: "addLine", note: 0, quantity: 1, price: "", admin: false },
          { kind: "addLine", note: 0, quantity: -1, price: "1.5", admin: true },
          { kind: "setPrice", position: 0, price: "1.5", admin: true },
        ]),
    },
    {
      name: DELETED,
      enters: [DELETED_STAGED],
      build: () =>
        scenario([
          { kind: "setDeleted", line: 0, target: "order", deleted: true },
          create([[0, 3]]),
          { kind: "setDeleted", line: 0, target: "order", deleted: false },
          { kind: "setDeleted", line: 0, target: "line", deleted: true },
          create([[0, 3]]),
        ]),
    },
    {
      name: SIGN,
      enters: [SIGN_CHANGE],
      build: () => scenario([create([[0, 4]]), editQuantity(0, -5)]),
    },
    {
      name: FROZEN,
      enters: [DELETED_QUANTITY_EDITED, FROZEN_LINE],
      build: () =>
        scenario([
          { kind: "setDeleted", line: 0, target: "order", deleted: true },
          { kind: "setDeleted", line: 1, target: "line", deleted: true },
          editQuantity(1, -6),
          { kind: "setDeleted", line: 0, target: "order", deleted: false },
          { kind: "setDeleted", line: 0, target: "line", deleted: true },
          editQuantity(0, 6),
          { kind: "setDeleted", line: 0, target: "order", deleted: true },
          { kind: "setDeleted", line: 0, target: "line", deleted: false },
        ]),
    },
    {
      name: "zeros, a return, one Línea twice, delete the Albarán",
      enters: [ALL_ZERO, SOME_ZERO, SAME_LINE_TWICE, RETURN_DELIVERED, SEVERAL_LINES_DELETED],
      build: () =>
        scenario([
          create([[0, 0]]),
          create([
            [0, 2],
            [1, -3],
            [0, 0],
            [0, 3],
          ]),
          append([[1, -1]]),
          { kind: "editLine", position: 1, quantity: -4, admin: false },
          { kind: "deleteNote", note: 0, admin: false },
          { kind: "deleteNote", note: 0, admin: true },
        ]),
    },
    {
      name: "refused on the second Línea: another Cliente's, another Pedido's, delivered",
      enters: [REFUSED_AFTER_WRITES, FOREIGN_LINE, SECOND_ORDER, NOTHING_PENDING],
      build: () =>
        scenario([
          create([
            [0, 2],
            [3, 2],
          ]),
          create([
            [0, 2],
            [2, 2],
          ]),
          create([
            [0, 8],
            [0, 1],
          ]),
          create([[0, 2]]),
          append([[2, 2]]),
          create([[2, 2]], 2),
        ]),
    },
    {
      name: "only the second Cliente splits, and gets its second Pedido",
      enters: [SECOND_ORDER],
      build: () => ({
        ...scenario([
          create(
            [
              [3, 2],
              [4, 2],
            ],
            2,
          ),
          create([[3, 2]], 2),
          append([[4, 2]]),
          create([
            [0, 2],
            [2, 2],
          ]),
        ]),
        split: [false, true],
      }),
    },
    {
      name: "a Factura takes the Albarán, then changes by both users",
      enters: [ACCOUNTED_REFUSED],
      build: () =>
        scenario([
          create([[0, 2]]),
          { kind: "invoice", note: 0, accounted: true, sent: true },
          append([[0, 1]], false),
          { kind: "editLine", position: 0, quantity: 3, admin: false },
          { kind: "addLine", note: 0, quantity: 1, price: null, admin: false },
          // Refused on its second line, after the Factura flags were reset
          append([
            [0, 1],
            [3, 1],
          ]),
          { kind: "deleteLine", position: 0, admin: false },
          { kind: "deleteLine", position: 0, admin: true },
        ]),
    },
    {
      name: "the Administrador changes the Albarán of an accounted Factura",
      enters: [ADMIN_ON_ACCOUNTED],
      build: () =>
        scenario([
          create([[0, 2]]),
          { kind: "invoice", note: 0, accounted: true, sent: true },
          append([[0, 1]]),
          { kind: "invoice", note: 0, accounted: true, sent: true },
          { kind: "editLine", position: 0, quantity: 3, admin: true },
          { kind: "invoice", note: 0, accounted: true, sent: true },
          { kind: "addLine", note: 0, quantity: 1, price: null, admin: true },
          { kind: "invoice", note: 0, accounted: true, sent: true },
          { kind: "setPrice", position: 0, price: "1.5", admin: true },
        ]),
    },
    {
      name: "a later line edited to take back what was never delivered",
      enters: [EDIT_TAKES_BACK],
      build: () =>
        scenario([
          create([
            [0, 4],
            [1, -3],
          ]),
          { kind: "editLine", position: 1, quantity: 1, admin: true },
        ]),
    },
    {
      name: "two Pedidos on two Albaranes, a hand-typed line, one Albarán deleted",
      enters: [DELETED_BESIDE_ANOTHER, DELIVERED_BESIDE, HAND_TYPED_CHANGED],
      build: () =>
        scenario([
          create([[0, 1]]),
          create([[2, 1]]),
          { kind: "addLine", note: 0, quantity: 2, price: null, admin: true },
          { kind: "editLine", position: 2, quantity: 3, admin: true },
          { kind: "deleteLine", position: 2, admin: true },
          { kind: "deleteNote", note: 0, admin: true },
        ]),
    },
    {
      name: "change the VAT and the Referencia between two deliveries",
      enters: [VAT_CHANGED, RENAMED],
      build: () =>
        scenario([
          create([
            [0, 1],
            [1, -1],
          ]),
          { kind: "setVat", vat: 10 },
          { kind: "rename", line: 0 },
          append([[0, 1]]),
          { kind: "editLine", position: 0, quantity: 2, admin: true },
          { kind: "addLine", note: 0, quantity: 1, price: null, admin: true },
        ]),
    },
  ],
};

// ---- The driver ----

let tableRowsQuery: string | undefined;

interface TRawRow {
  id: number;
  [column: string]: any;
}

// Every row of every table but the audit log, which records the refused requests too
async function readRows() {
  if (tableRowsQuery === undefined) {
    const tables = await db.execute<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'audit_log' ORDER BY 1",
    );
    tableRowsQuery = `${tables.rows
      .map(({ tablename }) => `SELECT '${tablename}' AS "table", row_to_json(x)::text AS "row" FROM "${tablename}" x`)
      .join(" UNION ALL ")} ORDER BY 1, 2`;
  }
  const { rows } = await db.execute<{ table: string; row: string }>(tableRowsQuery);
  const text: Record<string, string> = {};
  const tables: Record<string, Array<TRawRow>> = {};
  for (const { table, row } of rows) {
    text[table] = `${text[table] ?? ""}${row}`;
    (tables[table] ??= []).push(JSON.parse(row));
  }
  for (const list of Object.values(tables)) list.sort((a, b) => a.id - b.id);
  return { text, tables };
}

function toState(tables: Record<string, Array<TRawRow>>): TState {
  const of = (table: string) => tables[table] ?? [];
  const byId = (table: string, id: number) => of(table).find((row) => row.id === id);
  return {
    vat: of("configuration")[0].vatPercentage,
    splitting: of("client")
      .filter((client) => client.splitSellOrdersInDeliveryNotes === true)
      .map((client) => client.id),
    lines: of("sell_order_line").map((line) => {
      const order = byId("sell_order", line.sellOrderId)!;
      return {
        id: line.id,
        order: order.id,
        client: order.clientId,
        quantity: line.quantity,
        pending: line.pendingQuantity,
        lineDeleted: line.deletedAt !== null,
        orderDeleted: order.deletedAt !== null,
        description: byId("part_reference", line.partReferenceId)?.clientDescription ?? line.description,
        referenced: line.partReferenceId !== null,
      };
    }),
    notes: of("delivery_note").map((note) => {
      const invoice = byId("invoice", note.invoiceId);
      return {
        id: note.id,
        client: note.clientId,
        invoice: invoice ? { accounted: invoice.accounted, sent: invoice.sent } : null,
      };
    }),
    noteLines: of("delivery_note_line").map((line) => ({
      id: line.id,
      note: line.deliveryNoteId,
      line: line.sellOrderLineId,
      quantity: line.quantity,
      vat: line.vatPercentage,
      description: line.description,
      price: line.unitPrice,
    })),
  };
}

async function seed(split: Array<boolean>, lines: THistory["lines"]) {
  await resetDatabase();
  const client = { address: "a", city: "c", legalName: "l", postalCode: "p", taxId: "t" };
  await db.insert(schema.dbTableConfiguration).values({ legalName: "l", vatPercentage: FIRST_VAT });
  await db
    .insert(schema.dbTableClient)
    .values(split.map((splits, index) => ({ ...client, name: `${index}`, splitSellOrdersInDeliveryNotes: splits })));
  await db.insert(schema.dbTablePart).values({ description: "part" });
  await db
    .insert(schema.dbTableSellOrder)
    .values(
      ORDER_CLIENTS.map((clientId, index) => ({ clientId, notes: markOrder(index + 1), receptionDate: new Date(0) })),
    );
  for (const [index, { quantity, referenced }] of lines.entries()) {
    const sellOrderId = LINE_ORDERS[index];
    const reference = referenced
      ? (
          await db
            .insert(schema.dbTablePartReference)
            .values({
              clientDescription: `referencia ${index}`,
              clientId: ORDER_CLIENTS[sellOrderId - 1],
              partId: 1,
              reference: markReference(index + 1),
            })
            .returning()
        )[0]
      : null;
    await getCaller(true).sellOrderLine.create({
      sellOrderId,
      quantity,
      partReferenceId: reference?.id ?? null,
      description: reference ? null : `línea ${index}`,
      partPrice: null,
      notes: null,
      requestedDeliveryDate: null,
    } as never);
  }
}

const toStagedLines = (staged: Array<TStaged>) =>
  staged.map(({ line, quantity }) => ({ id: line + 1, quantity })) as [{ id: number; quantity: number }];

// The app's own mutation for each request; the changes around the Albaranes are written directly
async function send(request: TRequest, step: number) {
  switch (request.kind) {
    case "create":
      return getCaller(request.admin).deliveryNote.createWithLines({
        clientId: request.client,
        deliveryMethodId: null,
        stagedSellOrderLines: toStagedLines(request.staged),
      });
    case "append":
      return getCaller(request.admin).deliveryNote.appendLines({
        deliveryNoteId: request.note.id,
        stagedSellOrderLines: toStagedLines(request.staged),
      });
    case "addLine":
      return getCaller(request.admin).deliveryNoteLine.create({
        deliveryNoteId: request.note.id,
        description: "typed",
        partReferenceId: null,
        quantity: request.quantity,
        unitPrice: request.price,
      });
    case "editLine":
      return getCaller(request.admin).deliveryNoteLine.update({ id: request.noteLine.id, quantity: request.quantity });
    case "setPrice":
      return getCaller(request.admin).deliveryNoteLine.updatePrice({
        id: request.noteLine.id,
        unitPrice: request.price,
      });
    case "deleteLine":
      return getCaller(request.admin).deliveryNoteLine.delete({ id: request.noteLine.id });
    case "deleteNote":
      return getCaller(request.admin).deliveryNote.delete({ id: request.note.id });
    case "editQuantity":
      return getCaller(true).sellOrderLine.update({ id: request.line.id, quantity: request.quantity });
    case "setDeleted": {
      const router = request.target === "line" ? getCaller(true).sellOrderLine : getCaller(true).sellOrder;
      const id = request.target === "line" ? request.line.id : request.line.order;
      if (request.deleted) return router.delete({ id });
      return request.target === "line"
        ? getCaller(true).sellOrderLine.restore({ id })
        : getCaller(true).sellOrder.restore(id);
    }
    case "invoice": {
      const flags = { accounted: request.accounted, sent: request.sent };
      const [invoice] = await db
        .insert(schema.dbTableInvoice)
        .values({ ...flags, clientId: request.note.client, createdAt: new Date(0), dueDate: new Date(0) })
        .returning();
      return db
        .update(schema.dbTableDeliveryNote)
        .set({ invoiceId: invoice.id })
        .where(eq(schema.dbTableDeliveryNote.id, request.note.id));
    }
    case "setVat":
      return db.update(schema.dbTableConfiguration).set({ vatPercentage: request.vat });
    case "rename":
      return db
        .update(schema.dbTablePartReference)
        .set({ clientDescription: `referencia cambiada en ${step}` })
        .where(eq(schema.dbTablePartReference.reference, markReference(request.line.id)));
  }
}

const REFUSAL_CODES = new Set(["BAD_REQUEST", "FORBIDDEN", "NOT_FOUND"]);

async function getOutcome(run: () => Promise<unknown>): Promise<Pick<TStepObservation, "outcome" | "refusal">> {
  try {
    await run();
    return { outcome: "accepted" };
  } catch (error) {
    return error instanceof TRPCError && REFUSAL_CODES.has(error.code)
      ? { outcome: "refused", refusal: error.message }
      : { outcome: `error: ${String(error)}` };
  }
}

async function driver(history: THistory, observe: (checkpoint: string, value: unknown) => void) {
  await seed(history.split, history.lines);
  let rows = await readRows();
  let state = toState(rows.tables);
  observe("start", { outcome: "skipped", changed: [], read: { orders: [], references: [], delivered: [] }, state });
  for (const [index, action] of history.actions.entries()) {
    const request = resolve(state, action);
    const received: Array<TResult> = [];
    results = request && isDelivery(request) ? received : undefined;
    const result = request ? await getOutcome(async () => send(request, index)) : { outcome: "skipped" as const };
    results = undefined;
    const text = JSON.stringify(received.map(({ rows }) => rows));
    const read = {
      orders: ORDER_CLIENTS.map((_, at) => at + 1).filter((order) => text.includes(markOrder(order))),
      references: LINE_ORDERS.map((_, at) => at + 1).filter((line) => text.includes(markReference(line))),
      delivered: getDeliveredLines(received),
    };
    const after = await readRows();
    const changed = [...new Set([...Object.keys(rows.text), ...Object.keys(after.text)])].filter(
      (table) => rows.text[table] !== after.text[table],
    );
    rows = after;
    state = toState(rows.tables);
    observe(`after action ${index + 1} (${action.kind})`, { ...result, changed, read, state });
  }
}

// ---- The laws ----

const LIMITS =
  "Quantities stay between -8 and 8. A request naming one Línea twice is read as two deliveries in its order. " +
  "Albarán numbering and dates, the Factura state after a change and printing are other contracts.";
const PENDING_AUTHORITY =
  "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T5): the laws of " +
  "sell-order-line-pending.oracle.test.ts, through the real mutations. ";

// The first wrong step, a server that threw instead of accepting or refusing included
function firstWrong(
  history: THistory,
  steps: Array<TStep>,
  law: string,
  judge: (step: TStep) => Verdict | undefined,
): Verdict {
  for (const step of steps) {
    const { checkpoint, observation } = step;
    if (observation.outcome.startsWith("error")) {
      return violation(checkpoint, `the server threw: ${observation.outcome}`, law);
    }
    const verdict = judge(step);
    if (verdict) return verdict;
  }
  return differs("end of the history", law, steps.length, history.actions.length + 1) ?? pass;
}

// A wrong answer: the observation at one position of the trace, changed
const corrupt = <TValue>(at: number, change: (value: TValue) => TValue) => ({
  corrupt: (trace: ReadonlyArray<Observation>) =>
    trace.map((observation, index) =>
      index === (at + trace.length) % trace.length
        ? { ...observation, value: change(observation.value as TValue) }
        : observation,
    ),
});

const shared = {
  histories,
  model,
  reached: (_history: THistory, _trace: ReadonlyArray<Observation>, steps: Array<TStep>) => getStates(steps),
  driver,
  timeout: 60_000,
};

const IN_STEP = "in step";
const pendingOnePartOff = (value: TStepObservation): TStepObservation => ({
  ...value,
  state: { ...value.state, lines: value.state.lines.map((line) => ({ ...line, pending: line.pending + 1 })) },
});
oracleProperty({
  ...shared,
  id: "delivery-note-pending-in-step",
  law: {
    statement:
      "For every sequence of deliveries, Albarán line edits and deletions, Albarán deletions, quantity edits, and " +
      "deletions and restores of the Línea or its Pedido, an accepted request moves the delivered quantity by what " +
      "it asked for, and the stored pending quantity is the ordered quantity minus the delivered one, kept between " +
      "0 and the ordered quantity.",
    authority:
      PENDING_AUTHORITY +
      'src/schemas/sell-order-line.ts: "the server keeps it in step with the quantity and the Albaranes".',
    limits: LIMITS,
  },
  owns: [
    "src/lib/sell-order-line.ts#getPendingQuantity",
    "src/db/functions/delivery-note-line.ts#deleteDeliveryNoteLine",
    "src/db/functions/delivery-note-line.ts#getSellOrderLineDeliveredQuantity",
    "src/db/functions/delivery-note-line.ts#getSellOrderLinesDeliveredQuantities",
    "src/db/functions/delivery-note-line.ts#updateSellOrderLinePendingQuantity",
    "src/db/functions/delivery-note-line.ts#updateSellOrderLinesPendingQuantity",
    "src/db/functions/sell-order-line.ts#getSellOrderLineForUpdate",
    "src/schemas/delivery-note.ts#stagedSellOrderLinesSchema",
    "src/trpc/delivery-note.ts",
    "src/trpc/delivery-note-line.ts",
  ],
  check: (history, _observations, steps) =>
    firstWrong(history, steps, IN_STEP, ({ checkpoint, before, observation, request }) => {
      const accepted = observation.outcome === "accepted";
      const lines = observation.state.lines.map((line) => ({
        ordered: line.quantity,
        delivered: getDelivered(observation.state.noteLines, line.id),
        pending: line.pending,
      }));
      const expected = before.lines.map((line) => {
        const ordered =
          accepted && request?.kind === "editQuantity" && request.line.id === line.id
            ? request.quantity
            : line.quantity;
        const delivered =
          getDelivered(before.noteLines, line.id) +
          (accepted && request ? getDeliveredChange(before, request, line.id) : 0);
        return { ordered, delivered, pending: getOwed(ordered, delivered) };
      });
      return differs(checkpoint, IN_STEP, lines, expected, "a Línea is not in step with its Albaranes");
    }),
  calibrations: [
    {
      name: "a pending quantity one part off",
      law: IN_STEP,
      history: { constructed: PLAIN },
      ...corrupt<TStepObservation>(-1, pendingOnePartOff),
    },
    {
      name: "a pending quantity one part off at the start",
      law: IN_STEP,
      history: { constructed: PLAIN },
      ...corrupt<TStepObservation>(0, pendingOnePartOff),
    },
  ],
});

const REFUSALS = "refusals";
oracleProperty({
  ...shared,
  id: "delivery-note-refusals",
  law: {
    statement:
      "For every request, it is refused when it would add to the parts taken back beyond what was delivered, deliver " +
      "a Línea with nothing pending, a deleted Línea or Pedido, another Cliente's Línea or a second Pedido to a " +
      "splitting Cliente, turn an order into a return or back, change the quantity of a deleted Línea, change, " +
      "delete or restore a Línea of a deleted Pedido, or needs the Administrador; nothing is refused without a " +
      "reason, and the message is one that applies.",
    authority:
      PENDING_AUTHORITY +
      'src/db/functions/delivery-note-line.ts: "a Línea that is already delivered must not be delivered again". ' +
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-23: a request that edits or deletes a deleted record is " +
      "refused.",
    limits: LIMITS,
  },
  owns: [
    "src/db/functions/delivery-note-line.ts#assertNoUndeliveredTakeBack",
    "src/db/functions/delivery-note-line.ts#assertSellOrderLineNotDelivered",
    "src/db/functions/delivery-note-line.ts#assertSellOrderLineNotDeleted",
    "src/db/functions/delivery-note-line.ts#assertSellOrderLineKeepsSign",
    "src/db/functions/delivery-note-line.ts#getDeliveryNoteSellOrderIds",
    "src/trpc/delivery-note.ts",
    "src/trpc/delivery-note-line.ts",
  ],
  check: (history, _observations, steps) =>
    firstWrong(history, steps, REFUSALS, ({ checkpoint, observation: { outcome, refusal }, reasons }) => {
      if (outcome === "refused") {
        return reasons.includes(INVALID) || reasons.includes(refusal!)
          ? undefined
          : violation(checkpoint, `refused with "${refusal}", the reasons are ${JSON.stringify(reasons)}`, REFUSALS);
      }
      return reasons.length === 0
        ? undefined
        : violation(checkpoint, `accepted despite ${reasons.join(", ")}`, REFUSALS);
    }),
  calibrations: [
    {
      name: "a take-back of more than was delivered accepted",
      law: REFUSALS,
      history: { constructed: OVER_TAKE_BACK },
      ...corrupt<TStepObservation>(-1, (value) => ({ ...value, outcome: "accepted" })),
    },
    {
      name: "a take-back of more than was delivered refused as already delivered",
      law: REFUSALS,
      history: { constructed: OVER_TAKE_BACK },
      ...corrupt<TStepObservation>(-1, (value) => ({
        ...value,
        refusal: SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE(1),
      })),
    },
    {
      name: "a delivery of a deleted Pedido accepted",
      law: REFUSALS,
      history: { constructed: DELETED },
      ...corrupt<TStepObservation>(2, (value) => ({ ...value, outcome: "accepted" })),
    },
    {
      name: "a Línea of a deleted Pedido restored",
      law: REFUSALS,
      history: { constructed: FROZEN },
      ...corrupt<TStepObservation>(-1, (value) => ({ ...value, outcome: "accepted" })),
    },
    {
      name: "an order turned into a return",
      law: REFUSALS,
      history: { constructed: SIGN },
      ...corrupt<TStepObservation>(-1, (value) => ({ ...value, outcome: "accepted" })),
    },
  ],
});

const CLIENT_LAW = "the Cliente's Líneas, one Pedido, nothing written when refused";
oracleProperty({
  ...shared,
  id: "delivery-note-client-and-rollback",
  law: {
    statement:
      "For every accepted staged delivery, each Línea belongs to the Albarán's Cliente, and with split Pedidos the " +
      "Albarán holds one Pedido; a refused request writes nothing.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T5): the law above.",
    limits: `${LIMITS} The audit log records refused requests and is left out, as are sequences.`,
  },
  owns: [
    "src/trpc/delivery-note.ts",
    "src/trpc/delivery-note-line.ts",
    "src/db/functions/delivery-note-line.ts#getDeliveryNoteSellOrderIds",
  ],
  check: (history, _observations, steps) =>
    firstWrong(history, steps, CLIENT_LAW, ({ checkpoint, before, observation, request }) => {
      if (observation.outcome === "refused") {
        return differs(checkpoint, CLIENT_LAW, observation.changed, [], "a refused request wrote");
      }
      if (request === undefined || !isDelivery(request) || observation.outcome !== "accepted") return undefined;
      const { notes, noteLines, lines, splitting } = observation.state;
      const added = noteLines.filter((each) => !before.noteLines.some((old) => old.id === each.id));
      for (const { note: noteId, line } of added) {
        const note = notes.find((each) => each.id === noteId)!;
        const { client } = lines[line! - 1];
        if (client !== note.client) {
          return violation(checkpoint, `a Línea of Cliente ${client} on an Albarán of ${note.client}`, CLIENT_LAW);
        }
        const orders = new Set(
          noteLines
            .filter((each) => each.note === noteId && each.line !== null)
            .map((each) => lines[each.line! - 1].order),
        );
        if (splitting.includes(note.client) && orders.size > 1) {
          return violation(checkpoint, `Albarán ${noteId} holds Pedidos ${[...orders].join(", ")}`, CLIENT_LAW);
        }
      }
      return undefined;
    }),
  calibrations: [
    {
      name: "an Albarán of another Cliente",
      law: CLIENT_LAW,
      history: { constructed: OVER_TAKE_BACK },
      ...corrupt<TStepObservation>(1, (value) => ({
        ...value,
        state: { ...value.state, notes: value.state.notes.map((note) => ({ ...note, client: 2 })) },
      })),
    },
    {
      name: "a refused delivery that leaves its Albarán",
      law: CLIENT_LAW,
      history: { constructed: OVER_TAKE_BACK },
      ...corrupt<TStepObservation>(-1, (value) => ({ ...value, changed: ["delivery_note"] })),
    },
  ],
});

const LINE_LAW = "new lines take the VAT and description of the moment";
oracleProperty({
  ...shared,
  id: "delivery-note-new-lines",
  law: {
    statement:
      "For every new Albarán line, it is on the Albarán of its request, its VAT is the configured one at that time and never changes later, and the " +
      "description of one of a Línea de pedido is the Referencia's client description, else the Línea's.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T5): the law above.",
    limits: LIMITS,
  },
  owns: [
    "src/db/functions/configuration.ts#getConfigurationVatPercentage",
    "src/trpc/delivery-note.ts",
    "src/trpc/delivery-note-line.ts",
  ],
  check: (history, _observations, steps) =>
    firstWrong(history, steps, LINE_LAW, ({ checkpoint, before, observation, request }) => {
      if (request === undefined) return undefined;
      const { noteLines } = observation.state;
      const kept = before.noteLines.filter((old) => noteLines.some((each) => each.id === old.id));
      const toFixed = ({ id, vat, description }: TNoteLine) => ({ id, vat, description });
      const added = noteLines
        .filter((each) => !before.noteLines.some((old) => old.id === each.id))
        .map(({ note, line, quantity, vat, description }) => ({ note, line, quantity, vat, description }));
      // The Albarán of the request, or the one it creates for its Cliente
      const created = observation.state.notes.find((each) => !before.notes.some((old) => old.id === each.id));
      const target =
        request.kind === "create"
          ? created?.client === request.client
            ? created.id
            : undefined
          : "note" in request
            ? request.note.id
            : undefined;
      const expected = getNewLines(before, request).map((line) => ({ note: target, ...line }));
      return (
        differs(
          checkpoint,
          LINE_LAW,
          noteLines.filter((each) => kept.some((old) => old.id === each.id)).map(toFixed),
          kept.map(toFixed),
          "a line's VAT or description changed",
        ) ??
        differs(checkpoint, LINE_LAW, added, observation.outcome === "accepted" ? expected : [], "the new lines differ")
      );
    }),
  calibrations: [
    {
      name: "a new line with the previous VAT",
      law: LINE_LAW,
      history: { constructed: PLAIN },
      ...corrupt<TStepObservation>(1, (value) => ({
        ...value,
        state: { ...value.state, noteLines: value.state.noteLines.map((line) => ({ ...line, vat: line.vat + 1 })) },
      })),
    },
  ],
});

const PRICE_LAW = "only the Administrador sets a price";
oracleProperty({
  ...shared,
  id: "delivery-note-hand-set-price",
  law: {
    statement: "For every non-admin request that sets a price by hand, it is refused and no line gets a price.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T5): the law above.",
    limits: LIMITS,
  },
  owns: ["src/trpc/delivery-note-line.ts"],
  check: (history, _observations, steps) =>
    firstWrong(history, steps, PRICE_LAW, ({ checkpoint, before, observation, request }) => {
      if (request === undefined || !("admin" in request) || request.admin) return undefined;
      if (setsPrice(request) && observation.outcome !== "refused") {
        return violation(checkpoint, "a non-admin set a price", PRICE_LAW);
      }
      const { noteLines } = observation.state;
      const getPrice = (id: number) => before.noteLines.find((each) => each.id === id)?.price ?? null;
      return differs(
        checkpoint,
        PRICE_LAW,
        noteLines.map(({ price }) => price),
        noteLines.map(({ id }) => getPrice(id)),
        "a non-admin changed a price",
      );
    }),
  calibrations: [
    {
      name: "a non-admin's price accepted",
      law: PRICE_LAW,
      history: { constructed: NON_ADMIN_PRICE },
      ...corrupt<TStepObservation>(2, (value) => ({ ...value, outcome: "accepted" })),
    },
  ],
});

const READS = "only the staged Líneas' Pedidos, Referencias and delivered quantities are read";
oracleProperty({
  ...shared,
  id: "delivery-note-reads",
  law: {
    statement:
      "For every delivery, the server reads no Pedido, Referencia or delivered quantity other than those of the staged " +
      "Líneas.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-31, and 2027-01-01 for the delivered quantities: the law above.",
    limits:
      "A read is seen only if its result holds the Pedido's notes, the Referencia's code or the Línea of an Albarán " +
      "line. Deliveries sent at once are not judged.",
  },
  owns: ["src/trpc/delivery-note.ts", "src/db/functions/delivery-note-line.ts#getSellOrderLinesDeliveredQuantities"],
  check: (history, _observations, steps) =>
    firstWrong(history, steps, READS, ({ checkpoint, before, observation: { read }, request }) => {
      if (request === undefined || !isDelivery(request)) return undefined;
      const staged = getStaged(before, request.staged).map(({ line }) => line);
      return differs(
        checkpoint,
        READS,
        {
          orders: read.orders.filter((order) => !staged.some((line) => line.order === order)),
          references: read.references.filter((id) => !staged.some((line) => line.id === id)),
          delivered: read.delivered.filter((id) => !staged.some((line) => line.id === id)),
        },
        { orders: [], references: [], delivered: [] },
        "read a Pedido, Referencia or delivered quantity of no staged Línea",
      );
    }),
  calibrations: [
    {
      name: "another Pedido read",
      law: READS,
      history: { constructed: PLAIN },
      ...corrupt<TStepObservation>(1, (value) => ({ ...value, read: { ...value.read, orders: [1, 2] } })),
    },
    {
      name: "another Referencia read",
      law: READS,
      history: { constructed: PLAIN },
      ...corrupt<TStepObservation>(1, (value) => ({ ...value, read: { ...value.read, references: [1, 2] } })),
    },
    {
      name: "another delivered quantity read",
      law: READS,
      history: { constructed: PLAIN },
      ...corrupt<TStepObservation>(1, (value) => ({ ...value, read: { ...value.read, delivered: [1, 2] } })),
    },
  ],
});

// ---- Two requests at once ----

const RACES = [
  "two deliveries of one Línea",
  "two Pedidos appended to one Albarán",
  "two edits of one Albarán line",
  "a delivery while its earlier one is deleted",
  "a delivery while the ordered quantity is raised",
  "two deliveries of the same two Líneas in opposite order",
  "an Albarán deleted while one of its lines is edited",
  "an Albarán deleted while its Líneas are delivered on another",
] as const;

interface TRace {
  race: (typeof RACES)[number];
  ordered: number;
  // Seeds the delivered quantity, from 1 to one less than the ordered one
  part: number;
  sign: number;
  // Two deliveries of one Línea only: each delivers all of it
  completing: boolean;
  split: boolean;
  sameNote: boolean;
}

interface TRaceEnd {
  refusals: Array<string>;
  // Ordered, delivered and pending of each Línea de pedido, sorted as either request may win
  lines: Array<string>;
  pedidos: number;
}

const getRaceDelivery = ({ ordered, part, sign, completing, race }: TRace) =>
  sign * (completing && race === "two deliveries of one Línea" ? ordered : 1 + (part % (ordered - 1)));

// The requests are alike, so both orders end the same
function raceModel(race: TRace): TRaceEnd {
  const ordered = race.sign * race.ordered;
  const delivery = getRaceDelivery(race);
  const toLine = (ordered: number, delivered: number) =>
    JSON.stringify([ordered, delivered, getOwed(ordered, delivered)]);
  const end = (refusals: Array<string>, first: string, second = toLine(ordered, 0), pedidos = 1) => ({
    refusals,
    lines: [first, second].sort(),
    pedidos,
  });
  switch (race.race) {
    case "two deliveries of one Línea":
      return race.completing
        ? end([SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE(1)], toLine(ordered, delivery))
        : end([], toLine(ordered, 2 * delivery));
    case "two Pedidos appended to one Albarán": {
      const delivered = toLine(ordered, delivery);
      return race.split ? end([CLIENT_SPLITS_SELL_ORDERS_MESSAGE], delivered) : end([], delivered, delivered, 2);
    }
    case "two edits of one Albarán line":
      return end([], toLine(ordered, delivery + race.sign));
    case "a delivery while its earlier one is deleted":
      return end([], toLine(ordered, delivery));
    case "a delivery while the ordered quantity is raised":
      return end([], toLine(ordered + race.sign, delivery));
    case "an Albarán deleted while its Líneas are delivered on another": {
      const delivered = toLine(ordered, delivery);
      return end([], delivered, delivered, 2);
    }
    case "two deliveries of the same two Líneas in opposite order": {
      const delivered = toLine(ordered, 2 * delivery);
      return end([], delivered, delivered, 2);
    }
    // Whether the edit comes before the Albarán is gone or finds no line, nothing is left delivered
    case "an Albarán deleted while one of its lines is edited":
      return end([], toLine(ordered, 0), toLine(ordered, 0), 0);
  }
}

async function setUpRace(race: TRace): Promise<Array<() => Promise<unknown>>> {
  const ordered = race.sign * race.ordered;
  const delivery = getRaceDelivery(race);
  // Two Líneas of the same quantity, of two Pedidos of one Cliente
  await seed(
    [race.split && race.race === "two Pedidos appended to one Albarán", false],
    [ordered, ordered, ordered].map((quantity) => ({ quantity, referenced: false })),
  );
  const admin = getCaller(true);
  const createNote = async () => {
    const note = await admin.deliveryNote.create({ clientId: 1, deliveryDate: new Date(), deliveryMethodId: null });
    return note.item.id;
  };
  const append = async (deliveryNoteId: number, ...ids: Array<number>) =>
    admin.deliveryNote.appendLines({
      deliveryNoteId,
      stagedSellOrderLines: ids.map((id) => ({ id, quantity: delivery })) as [{ id: number; quantity: number }],
    });
  const create = async () =>
    admin.deliveryNote.createWithLines({
      clientId: 1,
      deliveryMethodId: null,
      stagedSellOrderLines: [{ id: 1, quantity: delivery }],
    });

  let requests: Array<() => Promise<unknown>>;
  const note = await createNote();
  switch (race.race) {
    case "two deliveries of one Línea":
      requests = race.sameNote ? [async () => append(note, 1), async () => append(note, 1)] : [create, create];
      break;
    case "two Pedidos appended to one Albarán":
      requests = [async () => append(note, 1), async () => append(note, 3)];
      break;
    case "two edits of one Albarán line": {
      await append(note, 1);
      const [line] = await db.query.dbTableDeliveryNoteLine.findMany();
      const edit = async () => admin.deliveryNoteLine.update({ id: line.id, quantity: delivery + race.sign });
      requests = [edit, edit];
      break;
    }
    case "a delivery while its earlier one is deleted": {
      await append(note, 1);
      const [line] = await db.query.dbTableDeliveryNoteLine.findMany();
      requests = [async () => admin.deliveryNoteLine.delete({ id: line.id }), async () => append(note, 1)];
      break;
    }
    case "a delivery while the ordered quantity is raised":
      requests = [
        async () => admin.sellOrderLine.update({ id: 1, quantity: ordered + race.sign }),
        async () => append(note, 1),
      ];
      break;
    case "two deliveries of the same two Líneas in opposite order": {
      const other = await createNote();
      requests = [async () => append(note, 1, 3), async () => append(other, 3, 1)];
      break;
    }
    case "an Albarán deleted while its Líneas are delivered on another": {
      const other = await createNote();
      await append(note, 3, 1);
      requests = [async () => admin.deliveryNote.delete({ id: note }), async () => append(other, 1, 3)];
      break;
    }
    case "an Albarán deleted while one of its lines is edited": {
      await append(note, 1, 3);
      const lines = await db.query.dbTableDeliveryNoteLine.findMany({ orderBy: { id: "asc" } });
      requests = [
        async () => admin.deliveryNote.delete({ id: note }),
        async () => admin.deliveryNoteLine.update({ id: lines[1].id, quantity: delivery + race.sign }),
      ];
      break;
    }
  }
  return requests;
}

// Pausing each request in turn, in both orders, replaces the timing that sending them together would leave to chance
async function raceDriver(race: TRace, observe: (checkpoint: string, value: TRaceEnd) => void) {
  for (const isSwapped of [false, true]) {
    for (let pause = 0, statements = 1; pause < statements; pause++) {
      const requests = await setUpRace(race);
      const [first, second] = isSwapped ? [requests[1], requests[0]] : requests;
      const run = await interleave(
        async () => getOutcome(first),
        async () => getOutcome(second),
        pause,
      );
      statements = run.statements;
      const state = toState((await readRows()).tables);
      // The third Línea only stands for the second Pedido, and the second one is never delivered
      const lines = [state.lines[0], state.lines[2]].map((line) =>
        JSON.stringify([line.quantity, getDelivered(state.noteLines, line.id), line.pending]),
      );
      const pedidos = state.notes.map(
        (each) =>
          new Set(
            state.noteLines.filter((line) => line.note === each.id).map((line) => state.lines[line.line! - 1].order),
          ).size,
      );
      observe(`${isSwapped ? "second" : "first"} paused before its statement ${pause}`, {
        refusals: run.outcomes
          .filter(({ outcome }) =>
            race.race === "an Albarán deleted while one of its lines is edited"
              ? outcome !== "accepted" && outcome !== "refused"
              : outcome !== "accepted",
          )
          .map(({ outcome, refusal }) => refusal ?? outcome),
        lines: lines.sort(),
        pedidos: Math.max(0, ...pedidos),
      });
    }
  }
}

const AT_ONCE = "two requests at once";
const raceArbitrary: fc.Arbitrary<TRace> = fc.record({
  race: fc.constantFrom(...RACES),
  ordered: fc.integer({ min: 2, max: MAX_QUANTITY }),
  part: fc.nat({ max: MAX_QUANTITY }),
  sign: fc.constantFrom(1, -1),
  completing: fc.boolean(),
  split: fc.boolean(),
  sameNote: fc.boolean(),
});
const raceOf =
  (race: TRace["race"], rest: Partial<TRace> = {}) =>
  (generated: TRace): TRace => ({ ...generated, ...rest, race });
const COMPLETING = "two completing deliveries on new Albaranes";

oracleProperty({
  id: "delivery-note-at-once",
  law: {
    statement:
      "For every two alike requests sent at once, the pending quantity stays in step, a splitting Cliente's Albarán " +
      "holds one Pedido, and what one of them may not do after the other is refused.",
    authority:
      PENDING_AUTHORITY +
      'src/db/functions/delivery-note-line.ts: "a Línea that is already delivered must not be delivered again, which ' +
      'is what two Albaranes sent at the same time would do".',
    limits: "Only the races listed, each once per history.",
  },
  owns: [
    "src/trpc/delivery-note.ts",
    "src/trpc/delivery-note-line.ts",
    "src/db/functions/delivery-note-line.ts#lockDeliveryNote",
    "src/db/functions/delivery-note-line.ts#deleteDeliveryNoteLine",
    "src/db/functions/sell-order-line.ts#getSellOrderLineForUpdate",
    "src/db/functions/sell-order-line.ts#lockSellOrderLines",
  ],
  histories: {
    arbitrary: raceArbitrary,
    states: [...RACES, COMPLETING],
    runs: 10,
    bases: 2,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: COMPLETING,
        enters: [RACES[0], COMPLETING],
        build: raceOf(RACES[0], { completing: true, sameNote: false }),
      },
      { name: "two deliveries to one Albarán", enters: [RACES[0]], build: raceOf(RACES[0], { sameNote: true }) },
      { name: RACES[1], enters: [RACES[1]], build: raceOf(RACES[1], { split: true }) },
      { name: RACES[2], enters: [RACES[2]], build: raceOf(RACES[2]) },
      { name: RACES[3], enters: [RACES[3]], build: raceOf(RACES[3]) },
      { name: RACES[4], enters: [RACES[4]], build: raceOf(RACES[4]) },
      { name: RACES[5], enters: [RACES[5]], build: raceOf(RACES[5], { split: false }) },
      { name: RACES[6], enters: [RACES[6]], build: raceOf(RACES[6]) },
      { name: RACES[7], enters: [RACES[7]], build: raceOf(RACES[7]) },
    ],
  },
  model: raceModel,
  reached: (race) =>
    new Set<string>([race.race, ...(race.race === RACES[0] && race.completing && !race.sameNote ? [COMPLETING] : [])]),
  driver: raceDriver,
  timeout: 120_000,
  check: (_race, observations, expected) => {
    if (observations.length === 0) return violation("end of the history", "no answer", AT_ONCE);
    for (const { checkpoint, value } of observations) {
      const verdict = differs(checkpoint, AT_ONCE, value, expected, "not what one after the other gives");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    {
      name: "both completing deliveries accepted",
      law: AT_ONCE,
      history: { constructed: COMPLETING },
      ...corrupt<TRaceEnd>(0, (value) => ({ ...value, refusals: [] })),
    },
  ],
});

// ---- A line added to an Albarán while it is deleted ----

const ADDITIONS = ["a delivery appended", "a line typed"] as const;
const FIRSTS = ["the deletion first", "the addition first"] as const;
interface TOverlap {
  addition: (typeof ADDITIONS)[number];
  first: (typeof FIRSTS)[number];
}
interface TOverlapEnd {
  pause: number;
  deletion: string;
  addition: string;
  albaranes: number;
  pending: number;
}

const ORDERED = 8;

async function overlapDriver({ addition, first }: TOverlap, observe: (checkpoint: string, value: unknown) => void) {
  const admin = getCaller(true);
  const ends: Array<TOverlapEnd> = [];
  for (let pause = 0, statements = 1; pause < statements; pause++) {
    await seed(
      [false, false],
      [ORDERED, ORDERED, ORDERED].map((quantity) => ({ quantity, referenced: false })),
    );
    const { item: note } = await admin.deliveryNote.create({
      clientId: 1,
      deliveryDate: new Date(),
      deliveryMethodId: null,
    });
    await admin.deliveryNote.appendLines({ deliveryNoteId: note.id, stagedSellOrderLines: [{ id: 3, quantity: 1 }] });
    const remove = async () => getOutcome(async () => admin.deliveryNote.delete({ id: note.id }));
    const add = async () =>
      getOutcome(async () =>
        addition === "a delivery appended"
          ? admin.deliveryNote.appendLines({ deliveryNoteId: note.id, stagedSellOrderLines: [{ id: 1, quantity: 3 }] })
          : admin.deliveryNoteLine.create({
              deliveryNoteId: note.id,
              description: "typed",
              partReferenceId: null,
              quantity: 3,
              unitPrice: null,
            }),
      );
    const run =
      first === "the deletion first" ? await interleave(remove, add, pause) : await interleave(add, remove, pause);
    statements = run.statements;
    const [deleted, added] = first === "the deletion first" ? run.outcomes : [...run.outcomes].reverse();
    const state = toState((await readRows()).tables);
    ends.push({
      pause,
      deletion: deleted.outcome,
      addition: added.outcome,
      albaranes: state.notes.length,
      pending: state.lines[0].pending,
    });
  }
  observe("every pause", ends);
}

// Either the line arrives first and is deleted with its Albarán, or there is no Albarán left to add it to
const isSerialEnd = (end: TOverlapEnd) =>
  end.deletion === "accepted" &&
  (end.addition === "accepted" || end.addition === "refused") &&
  end.albaranes === 0 &&
  end.pending === ORDERED;

const DELETED_AT_ONCE = "an Albarán deleted while a line is added to it";

oracleProperty({
  id: "delivery-note-delete-at-once",
  law: {
    statement:
      "For every deletion of an Albarán sent at once with a line added to it, the deletion is accepted, the line is " +
      "added or refused, and nothing of the Albarán is left.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-14: requests sent at once end as one after the other would, " +
      "deletions of the Albarán a new line lands on included.",
    limits: "The order of the two answers is not observed, only that each is one of the serial ones.",
  },
  owns: ["src/trpc/delivery-note.ts", "src/trpc/delivery-note-line.ts"],
  histories: ADDITIONS.flatMap((addition) => FIRSTS.map((first): TOverlap => ({ addition, first }))),
  model: (): Array<TOverlapEnd> => [],
  driver: overlapDriver,
  timeout: 120_000,
  check: (_overlap: TOverlap, [observation]: ReadonlyArray<Observation>, expected: Array<TOverlapEnd>) =>
    differs(
      "every pause",
      DELETED_AT_ONCE,
      (observation.value as Array<TOverlapEnd>).filter((end) => !isSerialEnd(end)),
      expected,
      "not what one after the other gives",
    ) ?? pass,
  calibrations: [
    {
      name: "an addition answered with a server error",
      law: DELETED_AT_ONCE,
      history: { enumerated: 0 },
      corrupt: (trace: ReadonlyArray<Observation>) => [
        { ...trace[0], value: [{ pause: 0, deletion: "accepted", addition: "error", albaranes: 0, pending: 8 }] },
      ],
    },
  ],
});
