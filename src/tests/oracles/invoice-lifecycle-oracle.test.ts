/*
This oracle owns the life of a Factura: its number, the Albaranes it takes, when it stops being accounted and sent, and
what the export for Prisma marks. It runs the real tRPC router of src/trpc/invoice.ts and src/db/functions/invoice.ts
over a real Postgres with the real migrations.

```ts
invoice.delete({ id }) // → only the last Factura, unsent and unaccounted; its Albaranes can be invoiced again
invoice.create({ clientId, startDate, endDate }) // → takes the Cliente's uninvoiced Albaranes of those Madrid days with lines
invoice.send({ id }) // → marks it sent, also when it is sent already: the email can be sent again
invoice.send({ id }) // → refused, nothing changes, when a line of it has no price
deliveryNoteLine.updatePrice({ id, unitPrice: "1.50" }) // → leaves accounted and sent when the price was already 1.5
deliveryNoteLine.update({ id, quantity: 7 }) // → a Factura never ends up accounted with the quantity from before
invoice.account() // → marks and writes every unaccounted Factura, or nothing
```

What does a Factura state? Its number, its Albaranes with their days, and their lines with quantity, price and VAT. A
line's price is its own or else the one of its Línea de pedido, and it is a number: "1.5" and "1.50" are one price.
Accounted and sent say that Prisma and the Cliente hold that statement. So the rule is about the statement and not about
the call: typing a price again or picking the same day in the calendar states nothing new, while an edit of a Línea de
pedido changes the Facturas of the Albaranes that take its price, far from any Factura screen.

The laws. For every sequence of creations and deletions, Factura numbers are consecutive, and only the last, unsent and
unaccounted one is deleted, which makes its Albaranes invoiceable again. For every creation, the Factura takes exactly
the Cliente's uninvoiced Albaranes with lines, dated within the range of whole Madrid days, so a range that ends
before it starts takes none and is refused, an unpriced Albarán refuses it, no Albarán is on two Facturas, it lists its
Albaranes in ascending number (getInvoiceForDocument, which the printed Factura reads), and it is due the payment
method's days after its day. For every unaccounting of a Factura not accounted, the call is refused and nothing changes, and
a Factura is sent as often as the user asks, unless a line of it has no price, which refuses the send. For every change to what a Factura states, it is no longer accounted nor sent, except that
a date change only clears sent, and a change to nothing it states leaves both. For every non-admin, a change to the
Albaranes of an accounted Factura is refused and nothing changes. For every export, exactly the unaccounted Facturas are
marked and written, in ascending number, or nothing is, when a Cliente has no account, a line has no price or an amount does not fit. The
same holds for two calls at once, except that of two creations taking one Albarán, the second is refused.

How the oracle knows. The model keeps the Albaranes, the Líneas de pedido and the Facturas, and clears the flags by
comparing each Factura's statement before and after a write, not by the kind of write. Each refusal is predicted by the
rule that the call breaks, and the driver observes it by the error code that the router returns, so a refusal that the
law does not predict is a difference. The histories turn positions into rows of the model. For two calls at once, a
deferred trigger holds the first one at its commit until the second one has finished or waits on a lock. The outcome
must be the one of either order, except that the second creation of two that take one Albarán is refused with a
conflict, since it reads the Albaranes before the first one commits. The driver writes each action through the router
and reads the tables and the export file back. For an export, the same trigger fails the commit after the file is
written. The changes to nothing stated and the changes during an export are properties of their own, apart from the
other changes.

Limits. The Cliente's data, the payment method's name and the Pedido's reference are not part of the statement here.
A negative
quantity on a line of a Pedido is sent as its positive, since a take-back beyond what was delivered is refused by
assertNoUndeliveredTakeBack, which the delivery oracle owns. Refusals are compared by their error code, not by their
wording. Numbering and dates of the Albaranes, their pending quantities, the printed PDF and the content rules of the
export file have other owners. Calls at once are run for two creations, two exports, a change during an export, and a
deletion beside a creation of the other Cliente: a creation of the same one may not see the Albaranes that the deletion
has not saved yet.
*/
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import fc from "fast-check";
import { Client } from "pg";
import { vi } from "vitest";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { getInvoiceForDocument } = await import("@/db/functions/invoice");

const PRICES = ["1.5", "1.500", "1.005", "-2", "0", "0.335", "100000000"];
const QUANTITIES = [-2, -1, 1, 2, 3];
// Three instants of no day in particular: the first one of each day is what the calendar of the UI sends
const DATES = [
  "2026-03-28T00:00:00+01:00",
  "2026-03-28T23:59:00+01:00",
  "2026-03-29T00:00:00+01:00",
  "2026-03-29T23:59:00+02:00",
  "2026-03-30T00:00:00+02:00",
  "2026-03-30T12:00:00+02:00",
  "2026-10-25T00:00:00+02:00",
  "2026-10-25T23:59:00+01:00",
  "2026-10-26T00:00:00+01:00",
  "2026-10-26T23:59:00+01:00",
];
// The moments a Factura is created: before a DST change, before another one, on New Year's Day in Madrid only, and any
const NOWS = [
  "2026-12-01T12:00:00+01:00",
  "2026-03-28T23:30:00+01:00",
  "2026-10-24T23:59:00+02:00",
  "2026-12-31T23:30:00Z",
];
const VAT = 21;
const METHODS = [
  { paymentDeadlineDays: 30, generatesReceipt: true },
  { paymentDeadlineDays: null, generatesReceipt: false },
  { paymentDeadlineDays: 1, generatesReceipt: true },
];
const CLIENTS = 2;
const SOL_CLIENTS = [0, 0, 1];
const MAX_CENTS = 9_999_999_999;
const PEDIDO_QUANTITY = 1_000_000;

type TAction =
  | { kind: "createNote"; client: number; at: number }
  | { kind: "addLine"; note: number; price: number | null; quantity: number; admin: boolean }
  | { kind: "stage"; note: number; sol: number; quantity: number; admin: boolean }
  | { kind: "setQuantity"; line: number; quantity: number; admin: boolean }
  | { kind: "setPrice"; line: number; price: number; admin: boolean }
  | { kind: "dropLine"; line: number; admin: boolean }
  | { kind: "dropNote"; note: number; admin: boolean }
  | { kind: "setDate"; note: number; at: number; admin: boolean }
  | { kind: "setMethod"; note: number; admin: boolean }
  | { kind: "setSolPrice"; sol: number; price: number | null }
  | { kind: "setSolQuantity"; sol: number; quantity: number }
  | { kind: "createInvoice"; client: number; start: number | null; end: number | null; now: number }
  | { kind: "dropInvoice"; invoice: number }
  | { kind: "send"; invoice: number }
  | { kind: "unaccount"; invoice: number }
  | { kind: "account" }
  // The database fails the commit of the export, after its file was written
  | { kind: "accountInterrupted" }
  | { kind: "setPayment"; client: number; method: number | null }
  | { kind: "setAccount"; client: number; has: boolean };

interface THistory {
  steps: Array<TAction>;
  // Two calls at once, the first one held before its commit
  last: [TAction, TAction] | null;
}

// Whether the edits change what they edit, or write back what it already has
type TMode = "change" | "same";

// The codes of the refusals the router gives, as the tRPC errors name them
type TCode = "BAD_REQUEST" | "CONFLICT" | "FORBIDDEN" | "NOT_FOUND";
const refusedBy = (code: TCode) => `refused ${code}`;
const isRefused = (outcome: string) => outcome.startsWith("refused ");

interface TLine {
  sol: number | null;
  price: string | null;
  quantity: number;
  vat: number;
}
interface TNote {
  id: number;
  client: number;
  at: number;
  method: number | null;
  invoice: number | null;
  lines: Array<TLine>;
}
interface TInvoice {
  id: number;
  client: number;
  accounted: boolean;
  sent: boolean;
  day: string;
  due: string;
  method: number | null;
}
interface TState {
  clients: Array<{ account: boolean; method: number | null }>;
  sols: Array<{ price: string | null; quantity: number }>;
  notes: Array<TNote>;
  invoices: Array<TInvoice>;
}

// ---- The model ----

const madridFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" });
const toDay = (date: Date) => madridFormat.format(date);
const dayOf = (at: number) => toDay(new Date(DATES[at]));
const addDays = (day: string, days: number) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
};
const midnightOf = (at: number) => DATES.findIndex((_, index) => dayOf(index) === dayOf(at));

const toNumber = (price: string | null) => (price === null ? null : Number(price));
const getPrice = (state: TState, line: TLine) => line.price ?? (line.sol === null ? null : state.sols[line.sol].price);
// The same number typed with other decimals, as a user who types a price again may
const retype = (price: string) => {
  const [, decimals = ""] = price.split(".");
  return decimals.length === 3 ? price : decimals === "" ? `${price}.0` : `${price}0`;
};

const roundHalfAway = (value: number, divisor: number) =>
  Math.sign(value) * Math.floor((Math.abs(value) + divisor / 2) / divisor) || 0;

function getVat(state: TState, invoiceId: number) {
  const bases = new Map<number, number>();
  for (const line of state.notes.filter((note) => note.invoice === invoiceId).flatMap((note) => note.lines)) {
    const thousandths = Math.round(Number(getPrice(state, line)) * 1000) * line.quantity;
    bases.set(line.vat, (bases.get(line.vat) ?? 0) + roundHalfAway(thousandths, 10));
  }
  return [...bases].sort(([a], [b]) => b - a).map(([vat, base]) => [vat * 100, base, roundHalfAway(base * vat, 100)]);
}

const isUnpriced = (state: TState, notes: Array<TNote>) =>
  notes.some((note) => note.lines.some((line) => getPrice(state, line) === null));
const notesOf = (state: TState, invoiceId: number) => state.notes.filter((note) => note.invoice === invoiceId);

// What the Factura states, the days of its Albaranes apart
const statementOf = (state: TState, invoiceId: number) =>
  notesOf(state, invoiceId).map(({ id, lines }) => [
    id,
    lines.map((line) => [line.quantity, toNumber(getPrice(state, line)), line.vat]),
  ]);
const daysOf = (state: TState, invoiceId: number) => notesOf(state, invoiceId).map((note) => dayOf(note.at));

// A Factura whose statement changed has to be accounted and sent again, and one with another date, sent again
function clearStale(before: TState, after: TState): TState {
  for (const invoice of after.invoices) {
    if (!before.invoices.some((each) => each.id === invoice.id)) continue;
    if (!isDeepStrictEqual(statementOf(before, invoice.id), statementOf(after, invoice.id))) {
      invoice.accounted = false;
      invoice.sent = false;
    } else if (!isDeepStrictEqual(daysOf(before, invoice.id), daysOf(after, invoice.id))) {
      invoice.sent = false;
    }
  }
  return after;
}

const flatLines = (state: TState) => state.notes.flatMap((note) => note.lines.map((line) => ({ line, note })));
const pick = <TItem>(items: Array<TItem>, position: number): TItem | undefined => items[position % items.length];
// The last Factura first, the only one that can be deleted
const pickInvoice = (state: TState, position: number) => pick([...state.invoices].reverse(), position);

// The positions of an action made into the rows they name, or undefined when there is no such write
function toWrite(state: TState, action: TAction, mode: TMode) {
  switch (action.kind) {
    case "createNote": {
      const lastDay = state.notes.length > 0 ? dayOf(state.notes.at(-1)!.at) : "";
      const dates = DATES.map((_, index) => index).filter((index) => dayOf(index) >= lastDay);
      const id = Math.max(0, ...state.notes.map((note) => note.id)) + 1;
      return { ...action, id, at: pick(dates, action.at)! };
    }
    case "addLine": {
      const note = pick(state.notes, action.note);
      const price = action.price === null ? null : PRICES[action.price];
      return note && { ...action, noteId: note.id, price };
    }
    case "stage": {
      const note = pick(state.notes, action.note);
      const sols = SOL_CLIENTS.flatMap((client, index) => (client === note?.client ? [index] : []));
      return note && { ...action, noteId: note.id, sol: pick(sols, action.sol)! };
    }
    case "setQuantity": {
      const lines = flatLines(state);
      const target = pick(lines, action.line);
      if (!target) return undefined;
      // Parts that were never delivered cannot be taken back, so the lines of a Pedido stay positive
      const typed = target.line.sol === null ? action.quantity : Math.abs(action.quantity);
      const quantity = mode === "same" ? target.line.quantity : typed;
      if (mode === "change" && quantity === target.line.quantity) return undefined;
      return { ...action, line: lines.indexOf(target), quantity };
    }
    case "setPrice": {
      const lines = flatLines(state);
      const target = pick(lines, action.line);
      if (!target) return undefined;
      const current = getPrice(state, target.line);
      if (mode === "same" && current === null) return undefined;
      const price = mode === "same" ? retype(current!) : PRICES[action.price];
      if (mode === "change" && current !== null && Number(price) === Number(current)) return undefined;
      return { ...action, line: lines.indexOf(target), price };
    }
    case "dropLine": {
      const lines = flatLines(state);
      const target = pick(lines, action.line);
      return target && { ...action, line: lines.indexOf(target) };
    }
    case "dropNote": {
      const note = pick(state.notes, action.note);
      return note && { ...action, noteId: note.id };
    }
    case "setDate": {
      const note = pick(state.notes, action.note);
      if (!note) return undefined;
      const index = state.notes.indexOf(note);
      const previous = index > 0 ? state.notes[index - 1] : undefined;
      const next = state.notes.at(index + 1);
      const dates = DATES.map((_, at) => at).filter(
        (at) =>
          dayOf(at) !== dayOf(note.at) &&
          (!previous || dayOf(at) >= dayOf(previous.at)) &&
          (!next || dayOf(at) <= dayOf(next.at)),
      );
      // Picking the selected day again in the calendar sends its midnight
      const at = mode === "same" ? midnightOf(note.at) : pick(dates, action.at);
      return at === undefined ? undefined : { ...action, noteId: note.id, at, method: note.method };
    }
    case "setMethod": {
      const note = pick(state.notes, action.note);
      return note && { ...action, noteId: note.id, at: note.at, method: note.method === null ? 1 : null };
    }
    case "setSolPrice": {
      const current = state.sols[action.sol].price;
      const price =
        action.price !== null ? PRICES[action.price] : mode === "same" && current !== null ? retype(current) : null;
      if (mode === "change") return { ...action, price, admin: true };
      const after = structuredClone(state);
      after.sols[action.sol].price = price;
      const states = (each: TState) => each.invoices.map(({ id }) => statementOf(each, id));
      return isDeepStrictEqual(states(state), states(after)) ? { ...action, price, admin: true } : undefined;
    }
    case "setSolQuantity":
      return { ...action, quantity: PEDIDO_QUANTITY + action.quantity, admin: true };
    case "createInvoice":
      return { ...action, admin: true };
    case "dropInvoice": {
      const invoice = pickInvoice(state, action.invoice);
      return invoice && { ...action, id: invoice.id, admin: true };
    }
    case "send": {
      const invoice = pickInvoice(state, action.invoice);
      return invoice && { ...action, id: invoice.id, admin: true };
    }
    case "unaccount": {
      const invoice = pickInvoice(state, action.invoice);
      return invoice && { ...action, id: invoice.id, admin: true };
    }
    case "account":
    case "accountInterrupted":
    case "setPayment":
    case "setAccount":
      return { ...action, admin: true };
  }
}
type TWrite = NonNullable<ReturnType<typeof toWrite>>;

interface TExported {
  id: number;
  account: string;
  date: string;
  due: string | null;
  total: number;
  vat: Array<Array<number>>;
}

const getAccount = (client: number) => `43000000${client + 1}`;
const toExportDate = (day: string) => day.slice(2).replaceAll("-", "");

function getExported(state: TState, invoice: TInvoice): TExported {
  const vat = getVat(state, invoice.id);
  return {
    id: invoice.id,
    account: getAccount(invoice.client),
    date: toExportDate(invoice.day),
    due: invoice.method !== null && METHODS[invoice.method].generatesReceipt ? toExportDate(invoice.due) : null,
    total: vat.reduce((total, [, base, amount]) => total + base + amount, 0),
    vat,
  };
}

const fits = ({ total, vat }: TExported) =>
  [
    total,
    vat.reduce((sum, [, base]) => sum + base, 0),
    ...vat.flatMap(([, base, amount]) => [base, amount, base + amount]),
  ].every((cents) => Math.abs(cents) <= MAX_CENTS);

interface TResult {
  state: TState;
  outcome: string;
  exported: Array<TExported>;
}

// The uninvoiced Albaranes of a Cliente within the range of a creation. One without lines states nothing to invoice
const takesOf = (state: TState, write: { client: number; start: number | null; end: number | null }) =>
  state.notes.filter(
    (note) =>
      note.client === write.client &&
      note.invoice === null &&
      note.lines.length > 0 &&
      (write.start === null || dayOf(note.at) >= dayOf(write.start)) &&
      (write.end === null || dayOf(note.at) <= dayOf(write.end)),
  );

function apply(before: TState, write: TWrite): TResult {
  const state = structuredClone(before);
  const done = (outcome = "ok", exported: Array<TExported> = []) => ({
    state: clearStale(before, state),
    outcome,
    exported,
  });
  const refused = (code: TCode): TResult => ({ state: before, outcome: refusedBy(code), exported: [] });
  const noteById = (id: number) => state.notes.find((note) => note.id === id)!;
  const isAccounted = (note: TNote) => state.invoices.some(({ id, accounted }) => accounted && id === note.invoice);

  switch (write.kind) {
    case "createNote":
      state.notes.push({
        id: write.id,
        client: write.client,
        at: write.at,
        method: null,
        invoice: null,
        lines: [],
      });
      return done();
    case "addLine":
    case "stage": {
      const note = noteById(write.noteId);
      // A hand-set price is refused for a non-admin, as the delivery oracle states (oracles-plan.md, T5.4)
      if (write.kind === "addLine" && write.price !== null && !write.admin) return refused("FORBIDDEN");
      if (!write.admin && isAccounted(note)) return refused("FORBIDDEN");
      note.lines.push({
        sol: write.kind === "stage" ? write.sol : null,
        price: write.kind === "stage" ? null : write.price,
        quantity: write.quantity,
        vat: VAT,
      });
      return done();
    }
    case "setQuantity": {
      const { line, note } = flatLines(state)[write.line];
      if (!write.admin && isAccounted(note)) return refused("FORBIDDEN");
      line.quantity = write.quantity;
      return done();
    }
    case "setPrice":
      if (!write.admin) return refused("FORBIDDEN");
      flatLines(state)[write.line].line.price = write.price;
      return done();
    case "dropLine": {
      if (!write.admin) return refused("FORBIDDEN");
      const { line, note } = flatLines(state)[write.line];
      note.lines.splice(note.lines.indexOf(line), 1);
      return done();
    }
    case "dropNote":
      if (!write.admin) return refused("FORBIDDEN");
      state.notes = state.notes.filter((note) => note.id !== write.noteId);
      return done();
    case "setDate":
    case "setMethod": {
      const note = noteById(write.noteId);
      // A non-admin changes the Transporte of an Albarán, never its day
      if (!write.admin && (dayOf(write.at) !== dayOf(note.at) || isAccounted(note))) return refused("FORBIDDEN");
      note.at = write.at;
      note.method = write.method;
      return done();
    }
    case "setSolPrice":
      state.sols[write.sol].price = write.price;
      return done();
    case "setSolQuantity":
      state.sols[write.sol].quantity = write.quantity;
      return done();
    case "createInvoice": {
      // The dates are in time order, so the schema refuses a range that ends before it starts
      if (write.start !== null && write.end !== null && write.start > write.end) return refused("BAD_REQUEST");
      const notes = takesOf(state, write);
      if (notes.length === 0) return refused("NOT_FOUND");
      if (isUnpriced(state, notes)) return refused("BAD_REQUEST");
      const id = Math.max(0, ...state.invoices.map((invoice) => invoice.id)) + 1;
      const { method } = state.clients[write.client];
      const day = toDay(new Date(NOWS[write.now]));
      const due = addDays(day, method === null ? 0 : (METHODS[method].paymentDeadlineDays ?? 0));
      state.invoices.push({ id, client: write.client, accounted: false, sent: false, day, due, method });
      for (const note of notes) note.invoice = id;
      return done(`ok ${id}`);
    }
    case "dropInvoice": {
      const invoice = state.invoices.find(({ id }) => id === write.id);
      if (!invoice || invoice.accounted) return refused("NOT_FOUND");
      if (invoice.sent || invoice !== state.invoices.at(-1)) return refused("BAD_REQUEST");
      state.invoices.pop();
      for (const note of state.notes) if (note.invoice === write.id) note.invoice = null;
      return done(`ok ${write.id}`);
    }
    case "send": {
      const invoice = state.invoices.find(({ id }) => id === write.id)!;
      if (isUnpriced(state, notesOf(state, invoice.id))) return refused("BAD_REQUEST");
      invoice.sent = true;
      return done(`ok ${write.id}`);
    }
    case "unaccount": {
      const invoice = state.invoices.find(({ id }) => id === write.id)!;
      if (!invoice.accounted) return refused("NOT_FOUND");
      invoice.accounted = false;
      return done(`ok ${write.id}`);
    }
    case "account":
    case "accountInterrupted": {
      const pending = state.invoices.filter((invoice) => !invoice.accounted);
      const exported = pending.map((invoice) => getExported(state, invoice));
      if (pending.length === 0) return refused("NOT_FOUND");
      if (
        pending.some((invoice) => !state.clients[invoice.client].account) ||
        pending.some((invoice) => isUnpriced(state, notesOf(state, invoice.id))) ||
        !exported.every(fits)
      ) {
        return refused("BAD_REQUEST");
      }
      if (write.kind === "accountInterrupted") return { state: before, outcome: "interrupted", exported: [] };
      for (const invoice of pending) invoice.accounted = true;
      return done(`ok ${pending.map(({ id }) => id).join()}`, exported);
    }
    case "setPayment":
      state.clients[write.client].method = write.method;
      return done();
    case "setAccount":
      state.clients[write.client].account = write.has;
      return done();
  }
}

// Two calls at once: each one reads the Albaranes as they were before either commits, and a creation that takes an
// Albarán the other one has taken is refused with a conflict
function runAtOnce(before: TState, writes: Array<TWrite>, order: Array<number>) {
  const results: Array<TResult> = [];
  const claimed = new Set<number>();
  let current = before;
  for (const index of order) {
    const write = writes[index];
    if (write.kind !== "createInvoice") {
      results[index] = apply(current, write);
    } else {
      const seen = apply(before, write);
      const takes = takesOf(before, write);
      if (isRefused(seen.outcome)) {
        results[index] = { ...seen, state: current };
      } else if (takes.some((note) => claimed.has(note.id))) {
        results[index] = { state: current, outcome: refusedBy("CONFLICT"), exported: [] };
      } else {
        results[index] = apply(current, write);
        for (const note of takes) claimed.add(note.id);
      }
    }
    current = results[index].state;
  }
  return { state: current, results };
}

const snapshot = (state: TState, outcomes: Array<string>, exported: Array<TExported>) => ({
  outcomes,
  exported,
  linePrices: state.sols.map(({ price }) => toNumber(price)),
  documents: state.invoices.map(({ id }) =>
    state.notes
      .filter(({ invoice }) => invoice === id)
      .map((note) => note.id)
      .sort((a, b) => a - b),
  ),
  notes: state.notes.map(({ id, client, at, invoice, method, lines }) => ({
    id,
    client,
    day: dayOf(at),
    invoice,
    method,
    lines: lines.map(({ price, quantity, vat }) => ({ price: toNumber(price), quantity, vat })),
  })),
  invoices: state.invoices.map(({ id, client, accounted, sent, day, due }) => ({
    id,
    client,
    accounted,
    sent,
    day,
    due,
  })),
});
type TSnapshot = ReturnType<typeof snapshot>;

const SEED_SOL_PRICES = ["1.5", null, "1.5"];
const SEED_NOTES: Array<TNote> = [
  { id: 1, client: 0, at: 0, method: null, invoice: null, lines: [{ sol: null, price: "1.5", quantity: 2, vat: 10 }] },
  { id: 2, client: 0, at: 3, method: null, invoice: null, lines: [{ sol: 0, price: null, quantity: 2, vat: VAT }] },
  { id: 3, client: 1, at: 4, method: null, invoice: null, lines: [{ sol: null, price: "1.5", quantity: 1, vat: VAT }] },
];

const initialState = (): TState => ({
  clients: [
    { account: true, method: 0 },
    { account: false, method: null },
  ],
  sols: SEED_SOL_PRICES.map((price) => ({ price, quantity: PEDIDO_QUANTITY })),
  notes: structuredClone(SEED_NOTES),
  invoices: [],
});

interface TStep {
  writes: Array<TWrite>;
  // Every observation the laws allow, the first one the one of running the calls in order
  allowed: Array<TSnapshot>;
  before: TState;
  results: Array<TResult>;
}

const toSnapshot = ({ state, results }: { state: TState; results: Array<TResult> }) =>
  snapshot(
    state,
    results.map(({ outcome }) => outcome),
    results.flatMap(({ exported }) => exported),
  );

function model(history: THistory, mode: TMode): Array<TStep> {
  let state = initialState();
  const steps = [...history.steps.map((action) => [action]), ...(history.last ? [history.last] : [])];
  return steps.map((actions) => {
    const before = state;
    const writes = actions.flatMap((action) => toWrite(before, action, mode) ?? []);
    // Both calls of a pair run at the same instant
    const [one, other] = writes;
    if (writes.length === 2 && one.kind === "createInvoice" && other.kind === "createInvoice") other.now = one.now;
    // A deletion is run beside a creation of the other Cliente only, whose Albaranes it does not release
    const deletion = writes.find((write) => write.kind === "dropInvoice");
    for (const write of writes) {
      if (deletion && write.kind === "createInvoice") {
        write.client = 1 - before.invoices.find(({ id }) => id === deletion.id)!.client;
      }
    }
    const inOrder = runAtOnce(
      before,
      writes,
      writes.map((_, index) => index),
    );
    state = inOrder.state;
    const allowed = [toSnapshot(inOrder)];
    if (writes.length === 2) allowed.push(toSnapshot(runAtOnce(before, writes, [1, 0])));
    return { writes, allowed, before, results: inOrder.results };
  });
}

// ---- The driver ----

const side = () => new Client({ connectionString: process.env.DATABASE_URL });

const FAIL_TURN = 1_000_000;

// A trigger that runs at commit holds or fails the first transaction that wrote a row once it is armed
async function installGate() {
  await db.execute("CREATE SCHEMA gate");
  await db.execute("CREATE SEQUENCE gate.turn");
  await db.execute("SELECT setval('gate.turn', 2)");
  await db.execute(`CREATE FUNCTION gate.hold() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE turn bigint := nextval('gate.turn');
    BEGIN
      IF turn = 1 THEN PERFORM pg_advisory_xact_lock(7, 7); END IF;
      IF turn = ${FAIL_TURN} THEN RAISE EXCEPTION 'commit refused by the oracle'; END IF;
      RETURN NULL;
    END $$`);
  for (const table of ["invoice", "delivery_note", "delivery_note_line", "sell_order_line"]) {
    await db.execute(`CREATE CONSTRAINT TRIGGER gate_hold AFTER INSERT OR UPDATE OR DELETE ON ${table}
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gate.hold()`);
  }
}
await installGate();

async function atOnce(first: () => Promise<string>, second: () => Promise<string>) {
  const client = side();
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock(7, 7)");
    await client.query("SELECT setval('gate.turn', 1, false)");
    const waitFor = async (call: Promise<string>, waiting: number) => {
      const settled: Array<true> = [];
      void call.then(() => settled.push(true));
      for (let attempt = 0; settled.length === 0; attempt++) {
        const { rows } = await client.query<{ count: number }>(
          "SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        if (rows[0].count >= waiting) return true;
        if (attempt === 2000) throw new Error("the calls neither finished nor waited on a lock");
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return false;
    };
    const firstCall = first();
    const isHeld = await waitFor(firstCall, 1);
    if (!isHeld) await client.query("SELECT setval('gate.turn', 2)");
    const secondCall = second();
    await waitFor(secondCall, isHeld ? 2 : 1);
    await client.query("SELECT pg_advisory_unlock(7, 7)");
    return await Promise.all([firstCall, secondCall]);
  } finally {
    await client.query("SELECT setval('gate.turn', 2)");
    await client.end();
  }
}

async function seed() {
  await resetDatabase();
  await db.insert(schema.dbTableConfiguration).values({ legalName: "Empresa", vatPercentage: VAT });
  await db
    .insert(schema.dbTablePaymentMethod)
    .values(METHODS.map((method, index) => ({ ...method, name: `${index}` })));
  await db.insert(schema.dbTableDeliveryMethod).values({ name: "a" });
  await db.insert(schema.dbTableClient).values(
    Array.from({ length: CLIENTS }, (_, client) => ({
      ...getClient(client),
      defaultPaymentMethodId: initialState().clients[client].method === null ? null : 1,
      prismaAccountingAccountId: initialState().clients[client].account ? getAccount(client) : null,
    })),
  );
  const date = new Date(DATES[0]);
  await db
    .insert(schema.dbTableSellOrder)
    .values(Array.from({ length: CLIENTS }, (_, client) => ({ clientId: client + 1, receptionDate: date })));
  await db.insert(schema.dbTableSellOrderLine).values(
    SEED_SOL_PRICES.map((partPrice, sol) => ({
      sellOrderId: SOL_CLIENTS[sol] + 1,
      description: "pieza",
      partPrice,
      quantity: PEDIDO_QUANTITY,
      pendingQuantity: PEDIDO_QUANTITY,
    })),
  );
  for (const note of SEED_NOTES) {
    await db.insert(schema.dbTableDeliveryNote).values({
      id: note.id,
      clientId: note.client + 1,
      createdAt: date,
      deliveryDate: new Date(DATES[note.at]),
    });
    await db.insert(schema.dbTableDeliveryNoteLine).values(
      note.lines.map((line) => ({
        deliveryNoteId: note.id,
        description: "pieza",
        quantity: line.quantity,
        unitPrice: line.price,
        sellOrderLineId: line.sol === null ? null : line.sol + 1,
        vatPercentage: line.vat,
      })),
    );
  }
}

const getClient = (client: number) => ({
  name: `Cliente ${client + 1}`,
  legalName: `Cliente ${client + 1}`,
  address: "Calle",
  city: "Pamplona",
  postalCode: "31001",
  taxId: "A0",
});

// Reads the rows a write names, and returns the call, so both calls of a pair are ready before either starts
// Postgres reads a small table in the order of its disk, which is by number until a row is rewritten, so an export that
// did not order its Facturas would pass by luck. With the disk in reverse, only an ordered query passes
async function reverseInvoiceDiskOrder() {
  await db.execute("CREATE INDEX IF NOT EXISTS invoice_oracle_reverse ON invoice (id DESC)");
  await db.execute("CLUSTER invoice USING invoice_oracle_reverse");
}

async function prepare(write: TWrite): Promise<() => Promise<string>> {
  const caller = getCaller(write.kind === "createNote" || write.admin);
  if (write.kind === "account") await reverseInvoiceDiskOrder();
  const lines =
    "line" in write
      ? await db.query.dbTableDeliveryNoteLine.findMany({ orderBy: { deliveryNoteId: "asc", id: "asc" } })
      : [];
  const lineId = () => lines[(write as { line: number }).line]?.id ?? 0;
  const call = async (): Promise<string> => {
    switch (write.kind) {
      case "createNote":
        await caller.deliveryNote.create({
          clientId: write.client + 1,
          deliveryDate: new Date(DATES[write.at]),
          deliveryMethodId: null,
        });
        break;
      case "addLine":
        await caller.deliveryNoteLine.create({
          deliveryNoteId: write.noteId,
          description: "pieza",
          partReferenceId: null,
          quantity: write.quantity,
          unitPrice: write.price,
        });
        break;
      case "stage":
        await caller.deliveryNote.appendLines({
          deliveryNoteId: write.noteId,
          stagedSellOrderLines: [{ id: write.sol + 1, quantity: write.quantity }],
        });
        break;
      case "setQuantity":
        await caller.deliveryNoteLine.update({ id: lineId(), quantity: write.quantity });
        break;
      case "setPrice":
        await caller.deliveryNoteLine.updatePrice({ id: lineId(), unitPrice: write.price });
        break;
      case "dropLine":
        await caller.deliveryNoteLine.delete({ id: lineId() });
        break;
      case "dropNote":
        await caller.deliveryNote.delete({ id: write.noteId });
        break;
      case "setDate":
      case "setMethod":
        await caller.deliveryNote.update({
          id: write.noteId,
          deliveryDate: new Date(DATES[write.at]),
          deliveryMethodId: write.method,
        });
        break;
      case "setSolPrice":
        await caller.sellOrderLine.update({ id: write.sol + 1, partPrice: write.price });
        break;
      case "setSolQuantity":
        await caller.sellOrderLine.update({ id: write.sol + 1, quantity: write.quantity });
        break;
      case "createInvoice": {
        const { item } = await caller.invoice.create({
          clientId: write.client + 1,
          startDate: write.start === null ? null : new Date(DATES[write.start]),
          endDate: write.end === null ? null : new Date(DATES[write.end]),
        });
        return `ok ${item.id}`;
      }
      case "dropInvoice":
        return `ok ${(await caller.invoice.delete({ id: write.id })).item.id}`;
      case "send":
        return `ok ${(await caller.invoice.send({ id: write.id })).item.id}`;
      case "unaccount":
        return `ok ${(await caller.invoice.unaccount({ id: write.id })).item.id}`;
      case "account": {
        const { fileName, invoiceIds } = await caller.invoice.account();
        // The UI downloads the file by this name
        if (!fs.existsSync(path.join(process.env.INVOICE_ROOT_PATH!, fileName))) return "ok without its file";
        return `ok ${[...invoiceIds].sort((a, b) => a - b).join()}`;
      }
      case "accountInterrupted":
        await db.execute(`SELECT setval('gate.turn', ${FAIL_TURN}, false)`);
        try {
          await caller.invoice.account();
        } catch (error) {
          if (error instanceof TRPCError && error.code !== "INTERNAL_SERVER_ERROR") throw error;
          return "interrupted";
        } finally {
          await db.execute("SELECT setval('gate.turn', 2)");
        }
        break;
      case "setPayment":
        await caller.client.update({
          id: write.client + 1,
          ...(await readClient(write.client)),
          defaultPaymentMethodId: write.method === null ? null : write.method + 1,
        });
        break;
      case "setAccount":
        await caller.client.update({
          id: write.client + 1,
          ...(await readClient(write.client)),
          prismaAccountingAccountId: write.has ? getAccount(write.client) : null,
        });
        break;
    }
    return "ok";
  };
  return async () => {
    try {
      return await call();
    } catch (error) {
      if (error instanceof TRPCError && error.code !== "INTERNAL_SERVER_ERROR") return `refused ${error.code}`;
      return `crashed: ${String(error)}`;
    }
  };
}

async function readClient(client: number) {
  const row = (await db.query.dbTableClient.findFirst({ where: { id: client + 1 } }))!;
  return {
    ...getClient(client),
    country: null,
    defaultDeliveryMethodId: null,
    defaultPaymentMethodId: row.defaultPaymentMethodId,
    iban: null,
    notes: null,
    phone: null,
    prismaAccountingAccountId: row.prismaAccountingAccountId,
    province: null,
    splitSellOrdersInDeliveryNotes: false,
  };
}

function clearExports() {
  const root = process.env.INVOICE_ROOT_PATH!;
  if (!fs.existsSync(root)) return;
  for (const name of fs.readdirSync(root)) fs.rmSync(path.join(root, name));
}

// The records of the file for Prisma, by the Factura number that each kind writes in its own column
function readExport(): Array<TExported> {
  const root = process.env.INVOICE_ROOT_PATH!;
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).flatMap((name) => {
    const invoices = new Map<number, TExported>();
    const content = fs.readFileSync(path.join(root, name), "latin1");
    for (const record of content.split("\r\n").filter(Boolean)) {
      const fields = record.split(",").map((field) => field.replaceAll('"', "").trim());
      const [type] = fields;
      const id = Number(fields[type === "1" ? 4 : type === "2" ? 11 : 5]);
      const invoice = invoices.get(id) ?? { id, account: "", date: "", due: null, total: 0, vat: [] };
      invoices.set(id, invoice);
      if (type === "1" && fields[5] === "D") {
        Object.assign(invoice, { account: fields[2], date: fields[1], total: Number(fields[6]) });
      }
      if (type === "2") invoice.vat.push([Number(fields[5]), Number(fields[7]), Number(fields[8])]);
      if (type === "3") invoice.due = fields[2];
    }
    return [...invoices.values()];
  });
}

async function read(outcomes: Array<string>): Promise<TSnapshot> {
  const sols = await db.query.dbTableSellOrderLine.findMany({ orderBy: { id: "asc" } });
  const notes = await db.query.dbTableDeliveryNote.findMany({
    orderBy: { id: "asc" },
    with: { deliveryNoteLines: { orderBy: { id: "asc" } } },
  });
  const invoices = await db.query.dbTableInvoice.findMany({ orderBy: { id: "asc" } });
  return {
    outcomes,
    exported: readExport(),
    linePrices: sols.map(({ partPrice }) => toNumber(partPrice)),
    documents: await Promise.all(
      invoices.map(async ({ id }) => (await getInvoiceForDocument(id))!.deliveryNotes.map((note) => note.id)),
    ),
    notes: notes.map((note) => ({
      id: note.id,
      client: note.clientId - 1,
      day: toDay(note.deliveryDate),
      invoice: note.invoiceId,
      method: note.deliveryMethodId,
      lines: note.deliveryNoteLines.map((line) => ({
        price: toNumber(line.unitPrice),
        quantity: line.quantity,
        vat: line.vatPercentage,
      })),
    })),
    invoices: invoices.map(({ id, clientId, accounted, sent, createdAt, dueDate }) => ({
      id,
      client: clientId - 1,
      accounted,
      sent,
      day: toDay(createdAt),
      due: toDay(dueDate),
    })),
  };
}

const driverOf = (mode: TMode) => async (history: THistory, observe: (checkpoint: string, value: unknown) => void) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOWS[0]) });
  try {
    await seed();
    for (const [index, { writes }] of model(history, mode).entries()) {
      clearExports();
      const creation = writes.find((write) => write.kind === "createInvoice");
      vi.setSystemTime(new Date(NOWS[creation?.now ?? 0]));
      const calls: Array<() => Promise<string>> = [];
      for (const write of writes) calls.push(await prepare(write));
      const outcomes =
        calls.length === 2 ? await atOnce(calls[0], calls[1]) : calls.length === 1 ? [await calls[0]()] : [];
      observe(`after step ${index + 1} (${writes.map(({ kind }) => kind).join(" + ")})`, await read(outcomes));
    }
  } finally {
    vi.useRealTimers();
  }
};

// ---- The check ----

const check =
  (law: string) => (_history: THistory, observations: ReadonlyArray<Observation>, expected: Array<TStep>) => {
    for (const [index, { checkpoint, value }] of observations.entries()) {
      const { allowed } = expected[index];
      if (allowed.some((each) => isDeepStrictEqual(each, value))) continue;
      const observed = value as TSnapshot;
      const field = (Object.keys(allowed[0]) as Array<keyof TSnapshot>).find(
        (key) => !isDeepStrictEqual(observed[key], allowed[0][key]),
      )!;
      const message = `${field} ${JSON.stringify(observed[field])}, expected ${JSON.stringify(allowed[0][field])}`;
      return differs(checkpoint, law, observed, allowed[0], message) ?? violation(checkpoint, message, law);
    }
    return differs("end of the history", law, observations.length, expected.length) ?? pass;
  };

// ---- The histories ----

const position = fc.nat({ max: 9 });
const client = fc.nat({ max: CLIENTS - 1 });
const at = fc.nat({ max: DATES.length - 1 });
const bound = fc.option(at, { nil: null, freq: 2 });
const price = fc.nat({ max: PRICES.length - 1 });
const quantity = fc.constantFrom(...QUANTITIES);
const admin = fc.boolean();
const sol = fc.nat({ max: SOL_CLIENTS.length - 1 });
const action = <TKind extends TAction["kind"]>(kind: TKind) => ({ kind: fc.constant(kind) });

const ACTIONS = {
  createNote: fc.record({ ...action("createNote"), client, at }),
  addLine: fc.record({ ...action("addLine"), note: position, price: fc.option(price, { nil: null }), quantity, admin }),
  stage: fc.record({ ...action("stage"), note: position, sol, quantity: fc.constantFrom(1, 2, 3), admin }),
  setQuantity: fc.record({ ...action("setQuantity"), line: position, quantity, admin }),
  setPrice: fc.record({ ...action("setPrice"), line: position, price, admin }),
  dropLine: fc.record({ ...action("dropLine"), line: position, admin }),
  dropNote: fc.record({ ...action("dropNote"), note: position, admin }),
  setDate: fc.record({ ...action("setDate"), note: position, at, admin }),
  setMethod: fc.record({ ...action("setMethod"), note: position, admin }),
  setSolPrice: fc.record({ ...action("setSolPrice"), sol, price: fc.option(price, { nil: null }) }),
  setSolQuantity: fc.record({ ...action("setSolQuantity"), sol, quantity: fc.nat({ max: 3 }) }),
  createInvoice: fc.record({
    ...action("createInvoice"),
    client,
    start: bound,
    end: bound,
    now: fc.nat({ max: NOWS.length - 1 }),
  }),
  dropInvoice: fc.record({ ...action("dropInvoice"), invoice: fc.nat({ max: 2 }) }),
  send: fc.record({ ...action("send"), invoice: fc.nat({ max: 2 }) }),
  unaccount: fc.record({ ...action("unaccount"), invoice: fc.nat({ max: 2 }) }),
  account: fc.record(action("account")),
  accountInterrupted: fc.record(action("accountInterrupted")),
  setPayment: fc.record({
    ...action("setPayment"),
    client,
    method: fc.option(fc.nat({ max: METHODS.length - 1 }), { nil: null }),
  }),
  setAccount: fc.record({ ...action("setAccount"), client, has: fc.boolean() }),
};

const actionsOf = (weights: Partial<Record<TAction["kind"], number>>) =>
  fc.array(
    fc.oneof(
      ...Object.entries(weights).map(([kind, weight]) => ({
        arbitrary: ACTIONS[kind as TAction["kind"]] as fc.Arbitrary<TAction>,
        weight,
      })),
    ),
    { maxLength: 20, size: "max" },
  );

const historiesOf = (
  weights: Partial<Record<TAction["kind"], number>>,
  last: fc.Arbitrary<[TAction, TAction] | null> = fc.constant(null),
): fc.Arbitrary<THistory> => fc.record({ steps: actionsOf(weights), last });

// ---- The constructed histories ----

const invoiceAll = (of = 0, now = 0): TAction => ({
  kind: "createInvoice",
  client: of,
  start: null,
  end: null,
  now,
});
const account: TAction = { kind: "account" };
const send: TAction = { kind: "send", invoice: 0 };
const unaccount: TAction = { kind: "unaccount", invoice: 0 };
const drop: TAction = { kind: "dropInvoice", invoice: 0 };
const newNote = (of = 0, date = 9): TAction => ({ kind: "createNote", client: of, at: date });
const range = (start: number | null, end: number | null, now = 0): TAction => ({
  kind: "createInvoice",
  client: 0,
  start,
  end,
  now,
});
// Note 0 is the Albarán with its own price, note 1 the one that takes the price of its Línea
const setQuantity = (line: number, value: number, asAdmin = true): TAction => ({
  kind: "setQuantity",
  line,
  quantity: value,
  admin: asAdmin,
});
const setPrice = (line: number, value: number, asAdmin = true): TAction => ({
  kind: "setPrice",
  line,
  price: value,
  admin: asAdmin,
});
const setSolPrice = (of: number, value: number | null): TAction => ({ kind: "setSolPrice", sol: of, price: value });
const addLine = (note: number, value: number | null, asAdmin = true): TAction => ({
  kind: "addLine",
  note,
  price: value,
  quantity: 1,
  admin: asAdmin,
});
const dropNote = (note: number, asAdmin = true): TAction => ({ kind: "dropNote", note, admin: asAdmin });
const dropLine = (line: number, asAdmin = true): TAction => ({ kind: "dropLine", line, admin: asAdmin });
const setDate = (note: number, date: number, asAdmin = true): TAction => ({
  kind: "setDate",
  note,
  at: date,
  admin: asAdmin,
});
const setMethod = (note: number, asAdmin = true): TAction => ({ kind: "setMethod", note, admin: asAdmin });
const stage = (note: number, asAdmin = true): TAction => ({
  kind: "stage",
  note,
  sol: 0,
  quantity: 1,
  admin: asAdmin,
});

const steps = (...list: Array<TAction>): THistory => ({ steps: list, last: null });
const pair = (before: Array<TAction>, first: TAction, second: TAction): THistory => ({
  steps: before,
  last: [first, second],
});

const BUDGET = { runs: 8, bases: 1, fixedSeeds: [20261214] };

const reachedBy =
  (tag: (step: TStep) => Array<string>) =>
  (_history: THistory, _trace: ReadonlyArray<Observation>, expected: Array<TStep>) =>
    new Set(expected.flatMap(tag));

const succeeded = (step: TStep, index = 0) => step.results[index]?.outcome.startsWith("ok") === true;
const invoiceOf = (step: TStep) => {
  const write = step.writes.at(0);
  return write && "id" in write ? step.before.invoices.find(({ id }) => id === write.id) : undefined;
};

// A wrong answer: what the driver observed, changed on the way to the check
const wrongAnswer = (
  name: string,
  law: string,
  constructed: string,
  mode: TMode,
  change: (observed: TSnapshot) => void,
) => ({
  name,
  law,
  history: { constructed },
  driver: async (history: THistory, observe: (checkpoint: string, value: unknown) => void) =>
    driverOf(mode)(history, (checkpoint, value) => {
      const observed = structuredClone(value as TSnapshot);
      change(observed);
      observe(checkpoint, observed);
    }),
});

const AUTHORITY = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T3): the law above.";

const oracle = ({
  id,
  law,
  statement,
  authority,
  mode = "change",
  histories,
  tag,
  calibrations,
}: {
  id: string;
  law: string;
  statement: string;
  authority: string;
  mode?: TMode;
  histories: {
    arbitrary: fc.Arbitrary<THistory>;
    constructed: Array<{ name: string; enters: Array<string>; build: () => THistory }>;
  };
  tag: (step: TStep) => Array<string>;
  calibrations: Array<[string, string, (observed: TSnapshot) => void]>;
}) => ({
  id,
  law: { statement, authority, limits: "See the limits of the file." },
  histories: {
    ...BUDGET,
    ...histories,
    states: [...new Set(histories.constructed.flatMap(({ enters }) => enters))],
  },
  model: (history: THistory) => model(history, mode),
  reached: reachedBy(tag),
  driver: driverOf(mode),
  check: check(law),
  calibrations: calibrations.map(([name, constructed, change]) => wrongAnswer(name, law, constructed, mode, change)),
});

// ---- Numbering ----

const DELETED = "the last Factura deleted and its number taken again";
const NOT_LAST = "a Factura that is not the last refused deletion";
const KEPT = "an accounted or sent Factura refused deletion";
const AT_ONCE = "a deletion and a creation at once";
const numbering = oracle({
  id: "invoice-numbering",
  law: "consecutive numbers",
  statement:
    "For every sequence of creations and deletions, Factura numbers are consecutive, only the last, unsent and " +
    "unaccounted one can be deleted, and its Albaranes become invoiceable again.",
  authority:
    `${AUTHORITY} src/trpc/invoice.ts: "Invoice numbers must be consecutive", "Prisma already has an accounted Factura", ` +
    '"The Cliente would keep a Factura that no longer exists".',
  histories: {
    arbitrary: historiesOf(
      { createNote: 2, addLine: 1, createInvoice: 6, dropInvoice: 4, send: 1, account: 1, unaccount: 1 },
      fc.option(
        fc.oneof(
          fc.tuple(ACTIONS.dropInvoice as fc.Arbitrary<TAction>, ACTIONS.createInvoice as fc.Arbitrary<TAction>),
          fc.tuple(ACTIONS.createInvoice as fc.Arbitrary<TAction>, ACTIONS.dropInvoice as fc.Arbitrary<TAction>),
        ),
        { nil: null },
      ),
    ),
    constructed: [
      {
        name: "deleting and invoicing again",
        enters: [DELETED, NOT_LAST, KEPT],
        build: () =>
          steps(
            invoiceAll(0),
            drop,
            invoiceAll(0),
            newNote(0),
            addLine(3, 0),
            invoiceAll(0),
            { kind: "dropInvoice", invoice: 1 },
            send,
            drop,
            account,
            drop,
            unaccount,
            drop,
          ),
      },
      {
        name: "a creation during a deletion",
        enters: [AT_ONCE],
        build: () => pair([invoiceAll(0)], drop, invoiceAll(1)),
      },
      {
        name: "a deletion during a creation",
        enters: [AT_ONCE],
        build: () => pair([invoiceAll(0)], invoiceAll(1), drop),
      },
    ],
  },
  tag: (step) => {
    if (step.writes.length === 2) return step.writes.some((each) => each.kind === "dropInvoice") ? [AT_ONCE] : [];
    const write = step.writes.at(0);
    if (write?.kind !== "dropInvoice") return [];
    const invoice = invoiceOf(step)!;
    if (succeeded(step)) return [DELETED];
    return invoice.accounted || invoice.sent ? [KEPT] : [NOT_LAST];
  },
  calibrations: [
    [
      "a number skipped",
      "deleting and invoicing again",
      (observed) => observed.invoices.forEach((invoice) => (invoice.id += 1)),
    ],
    [
      "a refused deletion reported as not found",
      "deleting and invoicing again",
      (observed) =>
        (observed.outcomes = observed.outcomes.map((outcome) => outcome.replace("BAD_REQUEST", "NOT_FOUND"))),
    ],
  ],
});
oracleProperty({
  owns: [
    "src/trpc/invoice.ts",
    "src/db/functions/invoice.ts#getDeliveryNotesToInvoice",
    "src/db/functions/invoice.ts#unaccountInvoice",
    "src/db/functions/invoice.ts#sendInvoice",
  ],
  ...numbering,
});

// ---- Creation ----

const BY_DATE = "an Albarán left out by its day";
const LAST_MINUTE = "an Albarán of 23:59 of the last day taken";
const UNPRICED = "a creation refused for a line without price";
const EMPTY_NOTE = "an Albarán without lines left out";
const DST = "a due date across a change of the clocks";
const TAKEN = "a creation that skips an invoiced Albarán";
const TWICE = "two creations of one Cliente at once, sharing an Albarán";
const DISJOINT = "two creations of one Cliente at once, Albaranes apart";
const TWO_CLIENTS = "two creations of different Clientes at once";
const EMPTY_RANGE = "a creation refused for having no Albarán";
const REVERSED = "a range that ends before it starts refused";
const creation = oracle({
  id: "invoice-creation",
  law: "Albaranes taken",
  statement:
    "For every creation, the Factura takes exactly the Cliente's uninvoiced Albaranes with lines dated within the " +
    "range of whole Madrid days, unpriced ones refuse it, no Albarán is ever on two Facturas, it lists its Albaranes in " +
    "ascending number, and it is due the payment method's days after its creation.",
  authority:
    `${AUTHORITY} src/trpc/invoice.ts: "Another Factura took some of them since they were listed". Decision by Jaime ` +
    "Resano (GitHub Jaime02), 2026-12-15: a range that ends before it starts is refused. Decision by Jaime Resano " +
    "(GitHub Jaime02), 2026-12-15: two creations at once conflict only when they take the same Albarán. Decision by " +
    "Jaime Resano (GitHub Jaime02), 2026-12-15: an Albarán without lines is not invoiced. Decision by Jaime Resano " +
    "(GitHub Jaime02), 2026-12-21: a Factura lists its Albaranes by ascending number, as getInvoiceForDocument does.",
  histories: {
    arbitrary: historiesOf(
      {
        createNote: 3,
        addLine: 2,
        stage: 1,
        createInvoice: 6,
        dropInvoice: 2,
        setDate: 1,
        setSolPrice: 1,
        setPayment: 2,
      },
      fc.option(fc.tuple(ACTIONS.createInvoice, ACTIONS.createInvoice), { nil: null }),
    ),
    constructed: [
      {
        name: "ranges of whole days",
        enters: [BY_DATE, LAST_MINUTE, TAKEN, DST, EMPTY_RANGE, REVERSED],
        build: () =>
          steps(range(2, 2, 1), range(4, 4), range(null, 0, 2), range(3, 1), invoiceAll(0, 3), invoiceAll(0)),
      },
      {
        name: "unpriced and empty",
        enters: [UNPRICED, EMPTY_NOTE],
        build: () =>
          steps(
            { kind: "setPayment", client: 1, method: 2 },
            newNote(1),
            invoiceAll(1, 2),
            newNote(1),
            addLine(4, null),
            invoiceAll(1),
            setSolPrice(0, null),
            invoiceAll(0),
          ),
      },
      {
        name: "two Albaranes on one Factura, the first one edited",
        enters: [],
        build: () => steps(setDate(0, 1), invoiceAll(0)),
      },
      {
        name: "the same Albaranes twice at once",
        enters: [TWICE],
        build: () => pair([], range(null, 0), invoiceAll(0)),
      },
      {
        name: "two Clientes at once",
        enters: [TWO_CLIENTS],
        build: () => pair([], invoiceAll(0), invoiceAll(1)),
      },
      {
        name: "Albaranes apart at once",
        enters: [DISJOINT],
        build: () => pair([], range(0, 0), range(3, 3)),
      },
    ],
  },
  tag: (step) => {
    const states: Array<string> = [];
    if (step.writes.length === 2) {
      const [one, other] = step.writes;
      if (one.kind === "createInvoice" && other.kind === "createInvoice") {
        if (one.client !== other.client) states.push(TWO_CLIENTS);
        else if (step.results.some((result) => result.outcome === refusedBy("CONFLICT"))) states.push(TWICE);
        else if (step.results.every((result) => result.outcome.startsWith("ok"))) states.push(DISJOINT);
      }
    }
    for (const [index, write] of step.writes.entries()) {
      if (write.kind !== "createInvoice") continue;
      if (step.results[index].outcome === refusedBy("CONFLICT")) continue;
      const pending = step.before.notes.filter((note) => note.client === write.client && note.invoice === null);
      const uninvoiced = pending.filter((note) => note.lines.length > 0);
      if (pending.length > uninvoiced.length) states.push(EMPTY_NOTE);
      if (step.before.notes.some((note) => note.client === write.client && note.invoice !== null)) states.push(TAKEN);
      if (!succeeded(step, index)) {
        if (write.start !== null && write.end !== null && write.start > write.end) states.push(REVERSED);
        else if (uninvoiced.length === 0) states.push(EMPTY_RANGE);
        else if (isUnpriced(step.before, uninvoiced)) states.push(UNPRICED);
        else states.push(BY_DATE);
        continue;
      }
      const invoice = step.results[index].state.invoices.at(-1)!;
      const taken = notesOf(step.results[index].state, invoice.id);
      if (taken.length < uninvoiced.length) states.push(BY_DATE);
      if (write.end !== null && taken.some((note) => note.at % 2 === 1 && dayOf(note.at) === dayOf(write.end!))) {
        states.push(LAST_MINUTE);
      }
      const offset = (day: string) =>
        new Intl.DateTimeFormat("en", { timeZone: "Europe/Madrid", hour: "numeric" }).format(
          new Date(`${day}T12:00:00Z`),
        );
      if (offset(invoice.day) !== offset(invoice.due)) states.push(DST);
    }
    return states;
  },
  calibrations: [
    [
      "due a day later",
      "ranges of whole days",
      (observed) => observed.invoices.forEach((invoice) => (invoice.due = addDays(invoice.due, 1))),
    ],
    [
      "an empty range reported as a bad request",
      "ranges of whole days",
      (observed) =>
        (observed.outcomes = observed.outcomes.map((outcome) => outcome.replace("NOT_FOUND", "BAD_REQUEST"))),
    ],
    [
      "a reversed range accepted",
      "ranges of whole days",
      (observed) =>
        (observed.outcomes = observed.outcomes.map((outcome) =>
          outcome === refusedBy("BAD_REQUEST") ? "ok" : outcome,
        )),
    ],
    [
      "a conflict reported as not found",
      "the same Albaranes twice at once",
      (observed) => (observed.outcomes = observed.outcomes.map((outcome) => outcome.replace("CONFLICT", "NOT_FOUND"))),
    ],
    [
      "a creation of another Cliente refused",
      "two Clientes at once",
      (observed) =>
        (observed.outcomes = observed.outcomes.map((outcome, index) =>
          index === 1 ? refusedBy("CONFLICT") : outcome,
        )),
    ],
    [
      "the Albaranes of a Factura listed newest first",
      "two Albaranes on one Factura, the first one edited",
      (observed) => (observed.documents = observed.documents.map((ids) => [...ids].reverse())),
    ],
    [
      "a creation of the same Cliente refused though its Albaranes are apart",
      "Albaranes apart at once",
      (observed) =>
        (observed.outcomes = observed.outcomes.map((outcome, index) =>
          index === 1 ? refusedBy("CONFLICT") : outcome,
        )),
    ],
  ],
});
oracleProperty({
  owns: ["src/trpc/invoice.ts", "src/db/functions/invoice.ts#getDeliveryNotesToInvoice"],
  ...creation,
});

// ---- Changes to what a Factura states ----

// A Factura of each Cliente, accounted and sent, and the same again after a change cleared one
const resettle: Array<TAction> = [account, send, { kind: "send", invoice: 1 }];
const settled: Array<TAction> = [
  { kind: "setAccount", client: 1, has: true },
  // The second Cliente's Factura also takes a price from its Línea, so a change of another Línea must not reach it
  stage(2),
  invoiceAll(0),
  invoiceAll(1),
  ...resettle,
];

const flagged = (step: TStep) => step.before.invoices.filter((invoice) => invoice.accounted || invoice.sent);
const changedIds = (step: TStep, statement: typeof statementOf | typeof daysOf) =>
  step.writes.length === 1
    ? flagged(step)
        .filter(({ id }) => !isDeepStrictEqual(statement(step.before, id), statement(step.results[0].state, id)))
        .map(({ id }) => id)
    : [];

const EDITS = {
  createNote: 1,
  addLine: 2,
  stage: 1,
  setQuantity: 2,
  setPrice: 2,
  dropLine: 1,
  dropNote: 1,
  setDate: 2,
  setMethod: 1,
  setSolPrice: 2,
  setSolQuantity: 1,
  createInvoice: 3,
  send: 3,
  account: 3,
  unaccount: 1,
  setAccount: 1,
} as const;

const CHANGED_LINEA = "a Línea de pedido's price changed under a Factura";
const CHANGED_DATE = "a date changed under a sent Factura";
const LAST_NOTE = "the last Albarán of a Factura deleted";
const ADDED = "a line added to a Factura";
const PEDIDO_ADDED = "a Línea de pedido delivered onto a Factura";
const DROPPED = "a line deleted from a Factura";
const REQUANTIFIED = "a quantity changed under a Factura";
const REPRICED = "a price changed under a Factura";
const changed = oracle({
  id: "invoice-statement-changed",
  law: "changed statement",
  statement:
    "For every change to what a Factura states (its Albaranes, their lines, quantities, prices, the Línea's price), " +
    "it is no longer accounted nor sent. A date change clears only sent.",
  authority:
    `${AUTHORITY} src/db/functions/invoice.ts: "The content of the Factura changed, so it has to be accounted and sent ` +
    'again".',
  histories: {
    arbitrary: historiesOf(EDITS),
    constructed: [
      {
        name: "dates and Línea de pedido prices",
        enters: [CHANGED_DATE, CHANGED_LINEA],
        build: () => steps(...settled, setDate(1, 4), ...resettle, setSolPrice(0, 2)),
      },
      {
        name: "quantities and own prices",
        enters: [REQUANTIFIED, REPRICED],
        build: () => steps(...settled, setQuantity(0, 3), ...resettle, setPrice(1, 3)),
      },
      {
        name: "lines added and deleted",
        enters: [ADDED, PEDIDO_ADDED, DROPPED],
        build: () => steps(...settled, addLine(0, 0), ...resettle, stage(1), ...resettle, dropLine(0)),
      },
      {
        name: "a Factura sent and not accounted",
        enters: [CHANGED_LINEA],
        build: () => steps(invoiceAll(0), send, setQuantity(0, 3), send, setSolPrice(0, 2)),
      },
      {
        name: "Albaranes deleted",
        enters: [LAST_NOTE],
        build: () => steps(...settled, dropNote(0), ...resettle, dropNote(0)),
      },
    ],
  },
  tag: (step) => {
    const write = step.writes.at(0);
    if (!write || step.writes.length > 1 || !succeeded(step)) return [];
    const ids = changedIds(step, statementOf);
    if (changedIds(step, daysOf).length > 0 && ids.length === 0) return [CHANGED_DATE];
    if (ids.length === 0) return [];
    switch (write.kind) {
      case "setSolPrice":
        return [CHANGED_LINEA];
      case "addLine":
        return [ADDED];
      case "stage":
        return [PEDIDO_ADDED];
      case "dropLine":
        return [DROPPED];
      case "setQuantity":
        return [REQUANTIFIED];
      case "setPrice":
        return [REPRICED];
      case "dropNote":
        return ids.some((id) => notesOf(step.results[0].state, id).length === 0) ? [LAST_NOTE] : [];
      default:
        return [];
    }
  },
  calibrations: [
    [
      "still accounted",
      "quantities and own prices",
      (observed) => observed.invoices.forEach((invoice) => (invoice.accounted = true)),
    ],
  ],
});
oracleProperty({
  owns: [
    "src/db/functions/invoice.ts#resetInvoiceStatus",
    "src/db/functions/invoice.ts#resetChangedDeliveryNoteInvoice",
    "src/db/functions/invoice.ts#resetSellOrderLineInvoices",
    "src/trpc/delivery-note.ts",
    "src/trpc/delivery-note-line.ts",
    "src/trpc/invoice.ts",
    "src/trpc/sell-order-line.ts",
  ],
  ...changed,
});

// ---- Changes to nothing it states ----

const SAME_PRICE = "a price written again on a Factura";
const SAME_QUANTITY = "a quantity saved again on a Factura";
const SAME_DAY = "the day of an Albarán picked again";
const RETYPED_LINEA = "a Línea de pedido's price typed again";
const SHIELDED = "a Línea's price changed that no Factura takes";
const METHOD = "a delivery method changed";
const PEDIDO_EDITED = "a Línea de pedido's quantity changed";
const unchanged = oracle({
  id: "invoice-statement-unchanged",
  law: "unchanged statement",
  statement: "For every change to nothing a Factura states, it stays accounted and sent as it was.",
  authority: `${AUTHORITY} src/lib/prices.ts: "Compared as numbers, as the same price can be typed with more trailing zeros".`,
  mode: "same",
  histories: {
    arbitrary: historiesOf(EDITS),
    constructed: [
      {
        name: "nothing that reaches a line",
        enters: [RETYPED_LINEA, SHIELDED, METHOD, PEDIDO_EDITED],
        build: () =>
          steps(setPrice(1, 0), ...settled, setSolPrice(0, 3), setSolPrice(0, null), setSolPrice(1, 3), setMethod(0), {
            kind: "setSolQuantity",
            sol: 0,
            quantity: 1,
          }),
      },
      { name: "a price typed again", enters: [SAME_PRICE], build: () => steps(...settled, setPrice(0, 0)) },
      { name: "a day picked again", enters: [SAME_DAY], build: () => steps(...settled, setDate(1, 0)) },
      { name: "a quantity saved again", enters: [SAME_QUANTITY], build: () => steps(...settled, setQuantity(0, 1)) },
    ],
  },
  tag: (step) => {
    const write = step.writes.at(0);
    if (!write || flagged(step).length === 0 || !succeeded(step)) return [];
    switch (write.kind) {
      case "setPrice":
        return [SAME_PRICE];
      case "setQuantity":
        return [SAME_QUANTITY];
      case "setDate":
        return [SAME_DAY];
      case "setSolPrice":
        return [
          isDeepStrictEqual(toNumber(write.price), toNumber(step.before.sols[write.sol].price))
            ? RETYPED_LINEA
            : SHIELDED,
        ];
      case "setMethod":
        return [METHOD];
      case "setSolQuantity":
        return [PEDIDO_EDITED];
      default:
        return [];
    }
  },
  calibrations: [
    [
      "cleared by nothing",
      "nothing that reaches a line",
      (observed) =>
        observed.invoices.forEach((invoice) => {
          invoice.accounted = false;
          invoice.sent = false;
        }),
    ],
    [
      "a delivery method not saved",
      "nothing that reaches a line",
      (observed) => observed.notes.forEach((note) => (note.method = null)),
    ],
  ],
});
oracleProperty({
  owns: [
    "src/db/functions/invoice.ts#resetSellOrderLineInvoices",
    "src/trpc/delivery-note.ts",
    "src/trpc/sell-order-line.ts",
  ],
  ...unchanged,
});

// ---- A change during an export ----

const FRESH = "a change during the export of a Factura never sent";
const SENT = "a change during the export of a sent Factura";
const NON_ADMIN = "a non-admin's change during the export of its Factura";
const change = fc.oneof(ACTIONS.setQuantity, ACTIONS.setPrice, ACTIONS.setSolPrice, ACTIONS.addLine);
const duringExport = oracle({
  id: "invoice-change-during-export",
  law: "changed statement",
  statement:
    "For every change to what a Factura states made while it is being exported, the outcome is that of one order or " +
    "the other: the Factura is not accounted with another statement than the exported one.",
  authority:
    `${AUTHORITY} src/db/functions/invoice.ts: "Locked, so an export that is accounting the Factura at the same time is ` +
    'waited for and then seen".',
  histories: {
    arbitrary: historiesOf(
      { createInvoice: 4, send: 2, account: 1, unaccount: 2 },
      fc.oneof(
        fc.tuple(ACTIONS.account as fc.Arbitrary<TAction>, change as fc.Arbitrary<TAction>),
        fc.tuple(change as fc.Arbitrary<TAction>, ACTIONS.account as fc.Arbitrary<TAction>),
      ),
    ),
    constructed: [
      { name: "a sent Factura", enters: [SENT], build: () => pair([invoiceAll(0), send], account, setQuantity(0, 3)) },
      { name: "a new Factura", enters: [FRESH], build: () => pair([invoiceAll(0)], account, setQuantity(0, 3)) },
      { name: "a Línea price", enters: [FRESH], build: () => pair([invoiceAll(0)], account, setSolPrice(0, 3)) },
      {
        name: "a change by a non-admin",
        enters: [NON_ADMIN],
        build: () => pair([invoiceAll(0)], account, setQuantity(0, 3, false)),
      },
    ],
  },
  tag: (step) => {
    if (step.writes.length !== 2) return [];
    const after = step.results[1].state;
    const refused = step.writes.some(
      (write, index) => "admin" in write && !write.admin && isRefused(step.results[index].outcome),
    );
    return [
      ...(refused ? [NON_ADMIN] : []),
      ...step.before.invoices
        .filter(({ id }) => !isDeepStrictEqual(statementOf(step.before, id), statementOf(after, id)))
        .flatMap((invoice) => (invoice.accounted ? [] : [invoice.sent ? SENT : FRESH])),
    ];
  },
  calibrations: [
    [
      "accounted whatever changed",
      "a sent Factura",
      (observed) => observed.invoices.forEach((invoice) => (invoice.accounted = !invoice.accounted)),
    ],
  ],
});
oracleProperty({
  owns: ["src/trpc/invoice.ts", "src/db/functions/invoice.ts#resetInvoiceStatus"],
  ...duringExport,
});

// ---- Non-admins and accounted Facturas ----

const REFUSED = "a non-admin's change to an accounted Factura";
const ALLOWED = "a non-admin's change to a sent Factura";
const nonAdmin = oracle({
  id: "invoice-accounted-non-admin",
  law: "accounted refused",
  statement: "For every non-admin, a change to the Albaranes of an accounted Factura is refused and nothing changes.",
  authority: `${AUTHORITY} src/db/functions/invoice.ts: "Once it is accounted, only the Administrador can do that".`,
  histories: {
    arbitrary: historiesOf({
      addLine: 3,
      stage: 2,
      setQuantity: 3,
      setPrice: 1,
      dropLine: 1,
      dropNote: 1,
      setDate: 1,
      setMethod: 1,
      createInvoice: 4,
      send: 2,
      account: 3,
      unaccount: 1,
    }),
    constructed: [
      {
        name: "every change by a non-admin",
        enters: [REFUSED, ALLOWED],
        build: () =>
          steps(
            invoiceAll(0),
            account,
            addLine(0, null, false),
            addLine(0, 2, false),
            stage(0, false),
            setQuantity(0, 3, false),
            setPrice(0, 2, false),
            dropLine(0, false),
            dropNote(0, false),
            setDate(1, 4, false),
            setMethod(0, false),
            unaccount,
            send,
            setMethod(0, false),
            setQuantity(0, 3, false),
          ),
      },
    ],
  },
  tag: (step) => {
    const write = step.writes.at(0);
    if (!write || write.kind === "createNote" || write.admin) return [];
    if (isRefused(step.results[0].outcome) && step.before.invoices.some((invoice) => invoice.accounted)) {
      return [REFUSED];
    }
    return changedIds(step, statementOf).length > 0 ? [ALLOWED] : [];
  },
  calibrations: [
    [
      "a refused change accepted",
      "every change by a non-admin",
      (observed) => (observed.outcomes = observed.outcomes.map((outcome) => (isRefused(outcome) ? "ok" : outcome))),
    ],
  ],
});
oracleProperty({
  owns: [
    "src/db/functions/invoice.ts#resetChangedDeliveryNoteInvoice",
    "src/trpc/delivery-note.ts",
    "src/trpc/delivery-note-line.ts",
  ],
  ...nonAdmin,
});

// ---- The export ----

const EXPORTED = "an export of several Facturas";
const NO_ACCOUNT = "an export refused for a Cliente without account";
const NO_PRICE = "an export refused for a line without price";
const TOO_LARGE = "an export refused for an amount too large";
const NOTHING = "an export with nothing pending";
const EXPORTS = "two exports at once";
const INTERRUPTED = "an export that fails at its commit";
const exporting = oracle({
  id: "invoice-export",
  law: "export all or nothing",
  statement:
    "For every export, exactly the unaccounted Facturas are marked and written, in ascending number, or nothing is " +
    "(missing account, unpriced line, amount too large).",
  authority:
    `${AUTHORITY} src/trpc/invoice.ts: "The Facturas are marked before being read, so an export running at the same time ` +
    'waits". The order of Facturas: decided by Jaime Resano (GitHub Jaime02), 2026-12-16, "Promise order"; ' +
    "src/db/functions/invoice.ts orders the query by id.",
  histories: {
    arbitrary: historiesOf(
      {
        createNote: 1,
        addLine: 2,
        createInvoice: 6,
        setSolPrice: 1,
        dropNote: 1,
        account: 5,
        accountInterrupted: 1,
        unaccount: 2,
        setAccount: 2,
        setPayment: 1,
      },
      fc.option(fc.tuple(ACTIONS.account as fc.Arbitrary<TAction>, ACTIONS.account as fc.Arbitrary<TAction>), {
        nil: null,
      }),
    ),
    constructed: [
      {
        name: "every refusal",
        enters: [EXPORTED, NO_ACCOUNT, NO_PRICE, TOO_LARGE, NOTHING],
        build: () =>
          steps(
            account,
            invoiceAll(0),
            invoiceAll(1),
            account,
            { kind: "setAccount", client: 1, has: true },
            account,
            account,
            unaccount,
            account,
            setSolPrice(0, null),
            account,
            setSolPrice(0, 2),
            addLine(2, 6),
            account,
            dropNote(2),
            { kind: "setPayment", client: 0, method: 2 },
            newNote(0),
            addLine(2, 3),
            invoiceAll(0),
            account,
          ),
      },
      {
        name: "an export that fails at its commit",
        enters: [INTERRUPTED],
        build: () => steps(invoiceAll(0), { kind: "accountInterrupted" }, account),
      },
      {
        name: "two exports at once",
        enters: [EXPORTS],
        build: () => pair([invoiceAll(0)], account, account),
      },
    ],
  },
  tag: (step) => {
    const write = step.writes.at(0);
    if (step.results.at(0)?.outcome === "interrupted") return [INTERRUPTED];
    if (write?.kind !== "account") return [];
    if (step.writes.length === 2) return step.before.invoices.length > 0 ? [EXPORTS] : [];
    if (succeeded(step)) return step.results[0].exported.length > 1 ? [EXPORTED] : [];
    const pending = step.before.invoices.filter((invoice) => !invoice.accounted);
    if (pending.length === 0) return [NOTHING];
    if (pending.some((invoice) => !step.before.clients[invoice.client].account)) return [NO_ACCOUNT];
    return pending.some((invoice) => isUnpriced(step.before, notesOf(step.before, invoice.id)))
      ? [NO_PRICE]
      : [TOO_LARGE];
  },
  calibrations: [
    ["a Factura left out of the file", "every refusal", (observed) => (observed.exported = observed.exported.slice(1))],
    [
      "Facturas written in descending number",
      "every refusal",
      (observed) => (observed.exported = [...observed.exported].reverse()),
    ],
    [
      "an export with nothing pending reported as a bad request",
      "every refusal",
      (observed) =>
        (observed.outcomes = observed.outcomes.map((outcome) => outcome.replace("NOT_FOUND", "BAD_REQUEST"))),
    ],
  ],
});
oracleProperty({
  owns: [
    "src/trpc/invoice.ts",
    "src/db/functions/invoice.ts#getInvoicesForAccountingExport",
    "src/db/functions/invoice.ts#unaccountInvoice",
  ],
  ...exporting,
});

// ---- Sending and unaccounting ----

const SENT_AGAIN = "a Factura sent again";
const UNACCOUNTED_AGAIN = "a Factura unaccounted again refused";
const SENT_UNPRICED = "a send refused for a line without price";
const sending = oracle({
  id: "invoice-sent-unaccounted",
  law: "send repeats, unaccount refused",
  statement:
    "For every send of a Factura, also one already sent, the call succeeds and the Factura is sent, unless a line of " +
    "it has no price, and for every such send and every unaccounting of one not accounted, the call is refused and " +
    "nothing changes.",
  authority:
    "Decision by Jaime Resano (GitHub Jaime02), 2026-12-15: a Factura can be sent again, and it can be unaccounted " +
    "while accounted; the server refuses to unaccount one that is not accounted and writes nothing. Decision by " +
    "Jaime Resano (GitHub Jaime02), 2026-12-21: a send of a Factura with an unpriced line is refused; src/trpc/invoice.ts: " +
    '"A Línea can lose its price after its Factura was created, and the Cliente would get it at 0 €".',
  histories: {
    arbitrary: historiesOf({ createInvoice: 3, send: 3, unaccount: 3, account: 2, dropInvoice: 1, setSolPrice: 2 }),
    constructed: [
      {
        name: "sending and unaccounting twice",
        enters: [SENT_AGAIN, UNACCOUNTED_AGAIN],
        build: () => steps(invoiceAll(0), send, send, unaccount, account, unaccount, unaccount),
      },
      {
        name: "sending a Factura that lost a price",
        enters: [SENT_UNPRICED],
        build: () => steps(invoiceAll(0), setSolPrice(0, null), send, setSolPrice(0, 2), send),
      },
    ],
  },
  tag: (step) => {
    const write = step.writes.at(0);
    if (write?.kind === "send" && step.before.invoices.some((invoice) => invoice.id === write.id && invoice.sent))
      return [SENT_AGAIN];
    if (write?.kind === "unaccount" && isRefused(step.results[0].outcome)) return [UNACCOUNTED_AGAIN];
    if (write?.kind === "send" && isRefused(step.results[0].outcome)) return [SENT_UNPRICED];
    return [];
  },
  calibrations: [
    [
      "a Factura unaccounted again accepted",
      "sending and unaccounting twice",
      (observed) => (observed.outcomes = observed.outcomes.map((outcome) => (isRefused(outcome) ? "ok" : outcome))),
    ],
    [
      "a sent Factura left unsent",
      "sending and unaccounting twice",
      (observed) => {
        for (const invoice of observed.invoices) invoice.sent = false;
      },
    ],
    [
      "a send of a Factura without price accepted",
      "sending a Factura that lost a price",
      (observed) => (observed.outcomes = observed.outcomes.map((outcome) => (isRefused(outcome) ? "ok" : outcome))),
    ],
  ],
});
oracleProperty({
  owns: [
    "src/trpc/invoice.ts",
    "src/db/functions/invoice.ts#sendInvoice",
    "src/db/functions/invoice.ts#unaccountInvoice",
  ],
  ...sending,
});
