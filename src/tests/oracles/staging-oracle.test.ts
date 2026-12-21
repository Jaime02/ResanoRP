/*
This oracle owns how the pending Líneas of a Cliente are ordered, staged in rows and served: the order of
`sortPendingSellOrderLines`, the rows of `groupStagedSellOrderLines` and the quantities of `splitQuantityFifo` in
src/lib/sell-order-line.ts.

```ts
splitQuantityFifo([{ id: 1, pendingQuantity: 32 }, { id: 2, pendingQuantity: 40 }], 80) // → 32 and 48: the last takes the rest
// Línea 1: 8 of 10 delivered; Línea 2: none of 10
splitQuantityFifo(lines, -5) // → −5 and 0: a take-back fills up to what each delivered
sortPendingSellOrderLines(lines) // → the Líneas of a part together, parts by their earliest date, no date last
groupStagedSellOrderLines(lines, staged) // → one row for each part and direction, each staged Línea once
// part 1: a return of January and a delivery of March; part 2: a delivery of February
groupStagedSellOrderLines(sortPendingSellOrderLines(lines), staged) // → rows of January, March, February (open)
```

A part's total is typed once, on its row, and split back over its Líneas. Three parts make that right. The served
order is by delivery date. The row is what shares one total: a part, apart from its returns. The fill gives each Línea
of the row, in served order, up to what is pending of it. A take-back, a total against the row's direction, gives
back delivered parts, so capping it by what is pending sends the rest to a Línea that delivered nothing, and the server
refuses the whole Albarán.

Filled in order: for every total, the split adds up to it, gives each Línea in the given order up to the size of its
pending quantity, or for a take-back up to what it delivered (its quantity minus its pending quantity), and the last
one takes the rest. Decision by Jaime Resano (GitHub Jaime02), 2026-12-13: a take-back fills each Línea up to what it
delivered. Rows: every staged pending Línea is in exactly one row, with its
staged quantity and in the given order; a row is named after its first Línea and totals its quantities; the Líneas of
one part share a row, "apart from its returns" (a return has a negative pending quantity, so 0 is none), and a Línea
without a part has its own. Served by date: the Líneas of a part come together, "served by date, and the same date by id" (src/tests/e2e/part-tag-lib.test.ts), and the rows come
in the order of their earliest date. A break delivers a later Pedido first, loses a staged Línea, or lets a return
cancel out a delivery. Decision by Jaime Resano (GitHub Jaime02), 2026-12-13: these laws. Decision by Jaime Resano
(GitHub Jaime02), 2026-12-15: splitting and grouping never change their inputs.

The models read only the history: which Líneas share a row is a relation between two of them, and the order is a set of
conditions on the result, so parts with the same earliest date may come either way. The histories use few ids, parts
and days, so ties and shared parts are common.

Limits: "earliest date" of a row has two readings, the earliest staged date of the row itself or the earliest pending
date of its part, and they differ when a part has a return row and a delivery row or an earlier Línea that is not
staged; either is accepted. The split never meets a Línea with more taken back than delivered, as its pending quantity
is then its whole quantity. Lines of both directions are never split together, as they are never in one row. Staged ids
are unique. The app's queries never list a Línea with nothing pending. The sign of a zero quantity is not judged: the schema drops a zero quantity and a −0 alike, so no saved
quantity shows the difference.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Verdict } from "@tanstack/oracles";
import * as fc from "fast-check";

import { groupStagedSellOrderLines, sortPendingSellOrderLines, splitQuantityFifo } from "@/lib/sell-order-line";

const DECISION = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13.";
const INPUTS_DECISION =
  "Decision by Jaime Resano (GitHub Jaime02), 2026-12-15: splitting and grouping never change their inputs.";
const FILLED_LAW = "filled in order";
const ROWS_LAW = "rows";
const ORDER_LAW = "served by date";
const INPUTS_LAW = "inputs unchanged";
const NO_PENDING_LIMIT = "The app's queries never list a Línea with nothing pending.";

const sum = (quantities: ReadonlyArray<number>) => quantities.reduce((total, quantity) => total + quantity, 0);

// What production throws is an observation, which every check rejects
function attempt<T>(run: () => T): T | string {
  try {
    return run();
  } catch (error) {
    return `error: ${String(error)}`;
  }
}

// ---- Filled in order

interface TSplitLine {
  // The size of what is pending of the Línea
  size: number;
  // What its Albaranes delivered of it: its quantity minus its pending quantity, never against it in the pending list
  delivered: number;
}

interface TSplitHistory {
  isReturn: boolean;
  // The Líneas of the row, in served order
  lines: ReadonlyArray<TSplitLine>;
  total: number;
}

const splitArbitrary: fc.Arbitrary<TSplitHistory> = fc.record({
  isReturn: fc.boolean(),
  lines: fc.array(fc.record({ size: fc.integer({ min: 1, max: 40 }), delivered: fc.nat({ max: 40 }) }), {
    maxLength: 5,
  }),
  total: fc.integer({ min: -160, max: 160 }),
});

// A take-back: the total goes against the Líneas, so it gives back what they delivered
const isOpposite = ({ isReturn, total }: TSplitHistory) => total !== 0 && total < 0 !== isReturn;

// Each Línea but the last takes what is left of the total, up to what is pending of it, or up to what it delivered for
// a take-back; the last takes all that is left
function splitModel(history: TSplitHistory) {
  let units = Math.abs(history.total);
  return history.lines.map(({ size, delivered }, index) => {
    const taken = index === history.lines.length - 1 ? units : Math.min(units, isOpposite(history) ? delivered : size);
    units -= taken;
    // Adding 0 turns -0 into 0: a Línea that takes nothing takes 0
    return { id: index + 1, quantity: Math.sign(history.total) * taken + 0 };
  });
}

type TSplit = ReturnType<typeof splitQuantityFifo>;

const TAKE_BACK_PAST_PENDING = "a take-back gives back more of a Línea than is pending of it";
const TAKE_BACK_BELOW_PENDING = "a take-back stops at what a Línea delivered, below what is pending of it";
const TAKE_BACK_PAST_PENDING_HISTORY = "-5 over 2 pending of 10 and 10 pending of 10";

// The pending list gives each Línea its quantity and pending quantity, of the row's sign
const getSplitLines = ({ isReturn, lines }: TSplitHistory) => {
  const sign = isReturn ? -1 : 1;
  return lines.map(({ size, delivered }, index) => ({
    id: index + 1,
    pendingQuantity: sign * size,
    quantity: sign * (size + delivered),
  }));
};

function splitStates(history: TSplitHistory) {
  const expected = splitModel(history);
  const states: Array<string> = [];
  const last = history.lines.at(-1);
  if (last !== undefined && !isOpposite(history) && Math.abs(expected.at(-1)!.quantity) > last.size) {
    states.push("the last takes more than its pending");
  }
  const isInside = (quantity: number, index: number, cap: number) =>
    index < expected.length - 1 && quantity !== 0 && Math.abs(quantity) < cap;
  if (expected.some(({ quantity }, index) => isInside(quantity, index, history.lines[index].size))) {
    states.push("the total ends inside a Línea");
  }
  if (history.isReturn && history.total < 0) states.push("a return");
  if (isOpposite(history)) {
    states.push("a total of the opposite sign");
    const notLast = expected.slice(0, -1).map(({ quantity }, index) => ({ quantity, ...history.lines[index] }));
    if (notLast.some(({ quantity, size }) => Math.abs(quantity) > size)) states.push(TAKE_BACK_PAST_PENDING);
    if (notLast.some(({ quantity, size, delivered }) => Math.abs(quantity) === delivered && delivered < size)) {
      states.push(TAKE_BACK_BELOW_PENDING);
    }
  }
  if (history.lines.length === 0) states.push("no Líneas");
  return states;
}

const splitHistories = {
  arbitrary: splitArbitrary,
  states: [
    "the last takes more than its pending",
    "the total ends inside a Línea",
    "a return",
    "a total of the opposite sign",
    TAKE_BACK_PAST_PENDING,
    TAKE_BACK_BELOW_PENDING,
    "no Líneas",
  ],
  runs: 100,
  fixedSeeds: [20261212],
  constructed: [
    {
      name: "80 over 32 and 40",
      enters: ["the last takes more than its pending"],
      build: (): TSplitHistory => ({
        isReturn: false,
        lines: [
          { size: 32, delivered: 0 },
          { size: 40, delivered: 0 },
        ],
        total: 80,
      }),
    },
    {
      name: "20 over 32 and 40",
      enters: ["the total ends inside a Línea"],
      build: (): TSplitHistory => ({
        isReturn: false,
        lines: [
          { size: 32, delivered: 0 },
          { size: 40, delivered: 0 },
        ],
        total: 20,
      }),
    },
    {
      name: "a return of 15 over 10 and 20",
      enters: ["a return"],
      build: (): TSplitHistory => ({
        isReturn: true,
        lines: [
          { size: 10, delivered: 0 },
          { size: 20, delivered: 0 },
        ],
        total: -15,
      }),
    },
    {
      name: TAKE_BACK_PAST_PENDING_HISTORY,
      enters: ["a total of the opposite sign", TAKE_BACK_PAST_PENDING],
      build: (): TSplitHistory => ({
        isReturn: false,
        lines: [
          { size: 2, delivered: 8 },
          { size: 10, delivered: 0 },
        ],
        total: -5,
      }),
    },
    {
      name: "-5 over 10 pending of 12 and 5 pending of 10",
      enters: ["a total of the opposite sign", TAKE_BACK_BELOW_PENDING],
      build: (): TSplitHistory => ({
        isReturn: false,
        lines: [
          { size: 10, delivered: 2 },
          { size: 5, delivered: 5 },
        ],
        total: -5,
      }),
    },
    {
      name: "5 over no Líneas",
      enters: ["no Líneas"],
      build: (): TSplitHistory => ({ isReturn: false, lines: [], total: 5 }),
    },
  ],
};

oracleProperty({
  id: "staging-fifo-split",
  law: {
    statement:
      "For every total, the split adds up to it, gives each Línea in the given order up to the size of its pending " +
      "quantity, or for a total that goes against the Líneas (a take-back) up to what it delivered, its quantity " +
      "minus its pending quantity, and the last one takes the rest.",
    authority:
      'src/lib/sell-order-line.ts: "Fills the lines in order up to what is pending of each, and the last one takes ' +
      `the rest". ${DECISION} Decision by Jaime Resano (GitHub Jaime02), 2026-12-13: a take-back fills each Línea up ` +
      "to what it delivered.",
    limits:
      "All pending quantities of one split have one sign and are not 0, and no Línea has more taken back than " +
      "delivered, as the pending list holds them.",
  },
  owns: ["src/lib/sell-order-line.ts#splitQuantityFifo"],
  histories: splitHistories,
  model: splitModel,
  reached: splitStates,
  driver: (history, observe) =>
    observe(
      "split",
      attempt(() =>
        splitQuantityFifo(getSplitLines(history), history.total).map(({ id, quantity }) => ({
          id,
          quantity: quantity + 0,
        })),
      ),
    ),
  check: (_history, [{ value }], expected) =>
    typeof value === "string"
      ? violation("split", value, FILLED_LAW)
      : (differs("split", FILLED_LAW, value, expected) ?? pass),
  calibrations: [
    {
      name: "the rest dropped from the last Línea",
      law: FILLED_LAW,
      history: { constructed: "80 over 32 and 40" },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: (observation.value as TSplit).map((line) => ({ ...line, quantity: Math.min(line.quantity, 40) })),
        })),
    },
    {
      name: "a take-back capped by what is pending instead of what was delivered",
      law: FILLED_LAW,
      history: { constructed: TAKE_BACK_PAST_PENDING_HISTORY },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: [
            { id: 1, quantity: -2 },
            { id: 2, quantity: -3 },
          ],
        })),
    },
  ],
});

oracleProperty({
  id: "staging-split-keeps-inputs",
  law: {
    statement: "For every list of Líneas and total, the split leaves the list and each of its Líneas as they were.",
    authority: INPUTS_DECISION,
    limits: "The total is a number, so only the list of Líneas is observed.",
  },
  owns: ["src/lib/sell-order-line.ts#splitQuantityFifo"],
  histories: splitHistories,
  model: getSplitLines,
  reached: splitStates,
  driver: (history, observe) => {
    const lines = getSplitLines(history);
    // A throw is the split law's to judge; the list is judged after it
    attempt(() => splitQuantityFifo(lines, history.total));
    observe("inputs", lines);
  },
  check: (_history, [{ value }], expected) => differs("inputs", INPUTS_LAW, value, expected) ?? pass,
  calibrations: [
    {
      name: "the first Línea's quantity written over",
      law: INPUTS_LAW,
      history: { constructed: "80 over 32 and 40" },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: (observation.value as ReturnType<typeof getSplitLines>).map((line, index) =>
            index === 0 ? { ...line, quantity: line.quantity + 1 } : line,
          ),
        })),
    },
  ],
});

// ---- Rows and served order

// The part of a Línea's Referencia, or one of the ways it can have none
type TPart = 1 | 2 | 10 | "no reference" | "no reference field" | "no part" | "no part field";

interface TLineHistory {
  id: number;
  part: TPart;
  pendingQuantity: number;
  // The requested delivery day, or none
  day: number | null;
  // The quantity staged of it, if it is staged
  staged: number | null;
}

interface TRowsHistory {
  // In the order they are handed to the function
  lines: ReadonlyArray<TLineHistory>;
  // false while the pending Líneas or the staged ones are not there yet
  isPendingLoaded: boolean;
  isStagedLoaded: boolean;
  // A staged Línea that is no longer pending
  hasStrangerStaged: boolean;
}

const STRANGER_ID = 99;
const MAX_LINES = 10;

const lineArbitrary: fc.Arbitrary<TLineHistory> = fc.record({
  id: fc.integer({ min: 1, max: 12 }),
  part: fc.constantFrom<TPart>(1, 2, 10, "no reference", "no reference field", "no part", "no part field"),
  pendingQuantity: fc.integer({ min: -9, max: 9 }),
  day: fc.option(fc.integer({ min: 0, max: 4 }), { nil: null }),
  staged: fc.option(fc.integer({ min: -9, max: 9 }), { nil: null, freq: 4 }),
});

const rowsArbitrary: fc.Arbitrary<TRowsHistory> = fc.record({
  lines: fc.uniqueArray(lineArbitrary, { selector: (line) => line.id, maxLength: MAX_LINES }),
  isPendingLoaded: fc.boolean(),
  isStagedLoaded: fc.boolean(),
  hasStrangerStaged: fc.boolean(),
});

const getPartReference = (part: TPart) => {
  if (part === "no reference") return { partReference: null };
  if (part === "no reference field") return {};
  if (part === "no part") return { partReference: { part: null } };
  if (part === "no part field") return { partReference: {} };
  return { partReference: { part: { id: part } } };
};

const getDate = (day: number | null) => (day === null ? null : new Date(Date.UTC(2026, 2, 1 + day)));

const getLine = ({ id, part, pendingQuantity, day }: TLineHistory) => ({
  id,
  pendingQuantity,
  // What the Línea ordered, which a row must not take for the staged quantity
  quantity: 100 + id,
  requestedDeliveryDate: getDate(day),
  ...getPartReference(part),
});

// In the reverse order of the Líneas, so a row can not take its order from the staged ones
const getStaged = ({ lines, hasStrangerStaged }: TRowsHistory) => [
  ...(hasStrangerStaged ? [{ id: STRANGER_ID, quantity: 1 }] : []),
  ...[...lines].reverse().flatMap(({ id, staged }) => (staged === null ? [] : [{ id, quantity: staged }])),
];

const getPartKey = ({ id, part }: TLineHistory) => (typeof part === "number" ? `part ${part}` : `line ${id}`);

// Two staged Líneas share a row when they are of one part and of one direction
const sharesRow = (line: TLineHistory, other: TLineHistory) =>
  getPartKey(line) === getPartKey(other) && line.pendingQuantity < 0 === other.pendingQuantity < 0;

const getStagedLines = (history: TRowsHistory) =>
  history.isPendingLoaded && history.isStagedLoaded ? history.lines.filter((line) => line.staged !== null) : [];

interface TRow {
  id: number;
  quantity: number;
  lines: Array<{ id: number; quantity: number; pendingQuantity: number; time: number | null }>;
}

// The rows, listed by their first Línea
function rowsModel(history: TRowsHistory): Array<TRow> {
  const staged = getStagedLines(history);
  return staged
    .filter((line, index) => !staged.slice(0, index).some((earlier) => sharesRow(earlier, line)))
    .map((first) => {
      const lines = staged.filter((line) => sharesRow(first, line));
      return {
        id: first.id,
        quantity: sum(lines.map((line) => line.staged!)),
        lines: lines.map((line) => ({
          id: line.id,
          quantity: line.staged!,
          pendingQuantity: line.pendingQuantity,
          time: getDate(line.day)?.getTime() ?? null,
        })),
      };
    });
}

function groupRows(history: TRowsHistory, lines: Array<ReturnType<typeof getLine>>): Array<TRow> {
  return groupStagedSellOrderLines(
    history.isPendingLoaded ? lines : undefined,
    history.isStagedLoaded ? getStaged(history) : undefined,
  ).map((row) => ({
    id: row.id,
    quantity: row.quantity,
    lines: row.lines.map((line) => ({
      id: line.id,
      quantity: line.quantity,
      pendingQuantity: line.pendingQuantity,
      time: line.requestedDeliveryDate?.getTime() ?? null,
    })),
  }));
}

// The lists as they are given, with each date as its time
const toInputLine = (line: ReturnType<typeof getLine>) => ({
  ...line,
  requestedDeliveryDate: line.requestedDeliveryDate?.getTime() ?? null,
});

interface TRowsInputs {
  pending: Array<ReturnType<typeof toInputLine>> | undefined;
  staged: Array<{ id: number; quantity: number }> | undefined;
}

const staged = (id: number, part: TPart, pendingQuantity: number, day: number | null, quantity: number | null) => ({
  id,
  part,
  pendingQuantity,
  day,
  staged: quantity,
});

const loaded = (...lines: Array<TLineHistory>): TRowsHistory => ({
  lines,
  isPendingLoaded: true,
  isStagedLoaded: true,
  hasStrangerStaged: false,
});

const rowsReached = (history: TRowsHistory) => {
  const lines = getStagedLines(history);
  const states: Array<string> = [];
  const some = (predicate: (line: TLineHistory, other: TLineHistory) => boolean) =>
    lines.some((line) => lines.some((other) => line !== other && predicate(line, other)));
  if (some(sharesRow)) states.push("two Líneas in one row");
  if (some((line, other) => getPartKey(line) === getPartKey(other) && !sharesRow(line, other))) {
    states.push("a part delivered and returned");
  }
  if (some((line, other) => getPartKey(line) !== getPartKey(other) && line.id === other.part)) {
    states.push("a Línea without a part whose id is a part's");
  }
  if (some((line, other) => typeof line.part !== "number" && typeof other.part !== "number")) {
    states.push("two Líneas without a part");
  }
  if (history.isStagedLoaded && history.lines.some((line) => line.staged === null)) states.push("a Línea not staged");
  if (history.isStagedLoaded && history.hasStrangerStaged) states.push("a staged Línea no longer pending");
  if (!history.isPendingLoaded) states.push("pending Líneas not there yet");
  if (!history.isStagedLoaded) states.push("nothing staged yet");
  if (lines.some((line) => line.pendingQuantity === 0)) states.push("a Línea with nothing pending");
  return states;
};

const rowsHistories = {
  arbitrary: rowsArbitrary,
  states: [
    "two Líneas in one row",
    "a part delivered and returned",
    "a Línea without a part whose id is a part's",
    "two Líneas without a part",
    "a Línea not staged",
    "a staged Línea no longer pending",
    "pending Líneas not there yet",
    "nothing staged yet",
    "a Línea with nothing pending",
  ],
  runs: 100,
  fixedSeeds: [20261212],
  constructed: [
    {
      name: "a part delivered twice and returned, next to Líneas without a part",
      enters: [
        "two Líneas in one row",
        "a part delivered and returned",
        "a Línea without a part whose id is a part's",
        "two Líneas without a part",
        "a Línea not staged",
        "a staged Línea no longer pending",
        "a Línea with nothing pending",
      ],
      build: (): TRowsHistory => ({
        ...loaded(
          staged(3, 1, 5, 2, 4),
          staged(4, 1, -5, 0, -5),
          staged(5, 1, 7, 1, 7),
          staged(1, "no reference", 3, 0, 3),
          staged(2, "no part", 3, 0, 3),
          staged(6, "no part field", 2, null, 0),
          staged(7, "no reference field", 2, null, 2),
          staged(8, 2, 9, 0, null),
          staged(9, 1, 0, 3, 0),
        ),
        hasStrangerStaged: true,
      }),
    },
    {
      name: "nothing staged yet",
      enters: ["nothing staged yet"],
      build: (): TRowsHistory => ({ ...loaded(staged(1, 1, 5, 0, 5)), isStagedLoaded: false }),
    },
    {
      name: "pending Líneas not there yet",
      enters: ["pending Líneas not there yet"],
      build: (): TRowsHistory => ({ ...loaded(staged(1, 1, 5, 0, 5)), isPendingLoaded: false }),
    },
  ],
};

oracleProperty({
  id: "staging-rows",
  law: {
    statement:
      "For every list of pending Líneas and staged quantities, every staged pending Línea is in exactly one row, with " +
      "its staged quantity and in the given order; a row is named after its first Línea and totals its quantities; " +
      "staged Líneas of one part and one direction (a return has a negative pending quantity) share a row, and a Línea without a part has its own.",
    authority:
      'src/lib/sell-order-line.ts: "the lines of each group keep the order they are served in, and the group is ' +
      'identified by its earliest line. A return is grouped apart, so it never cancels out a delivery of the part"; ' +
      `src/form/hooks/use-stage-sell-order-lines.ts: "The part keeps a single total". ${DECISION}`,
    limits: `The order of the rows belongs to the served by date law. Staged ids are unique. ${NO_PENDING_LIMIT}`,
  },
  owns: ["src/lib/sell-order-line.ts#groupStagedSellOrderLines"],
  histories: rowsHistories,
  model: rowsModel,
  reached: rowsReached,
  driver: (history, observe) =>
    observe(
      "rows",
      attempt(() => groupRows(history, history.lines.map(getLine))),
    ),
  check: (history, [{ value }], expected) => {
    if (typeof value === "string") return violation("rows", value, ROWS_LAW);
    const position = (row: TRow) => history.lines.findIndex((line) => line.id === row.id);
    const rows = [...(value as Array<TRow>)].sort((a, b) => position(a) - position(b));
    return differs("rows", ROWS_LAW, rows, expected) ?? pass;
  },
  calibrations: [
    {
      name: "the return added to the delivery's row",
      law: ROWS_LAW,
      history: { constructed: "a part delivered twice and returned, next to Líneas without a part" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const [first, second, ...rest] = observation.value as Array<TRow>;
          return { ...observation, value: [{ ...first, lines: [...first.lines, ...second.lines] }, ...rest] };
        }),
    },
  ],
});

oracleProperty({
  id: "staging-rows-keep-inputs",
  law: {
    statement:
      "For every list of pending Líneas and staged quantities, the grouping leaves both lists and each of their entries as they were.",
    authority: INPUTS_DECISION,
    limits: "A date is observed as its time. The rows are judged by the rows law.",
  },
  owns: ["src/lib/sell-order-line.ts#groupStagedSellOrderLines"],
  histories: rowsHistories,
  model: (history: TRowsHistory): TRowsInputs => ({
    pending: history.isPendingLoaded ? history.lines.map(getLine).map(toInputLine) : undefined,
    staged: history.isStagedLoaded ? getStaged(history) : undefined,
  }),
  reached: rowsReached,
  driver: (history, observe) => {
    const pendingLines = history.isPendingLoaded ? history.lines.map(getLine) : undefined;
    const stagedLines = history.isStagedLoaded ? getStaged(history) : undefined;
    // A throw is the rows law's to judge; the lists are judged after it
    attempt(() => groupStagedSellOrderLines(pendingLines, stagedLines));
    observe("inputs", { pending: pendingLines?.map(toInputLine), staged: stagedLines });
  },
  check: (_history, [{ value }], expected) => differs("inputs", INPUTS_LAW, value, expected) ?? pass,
  calibrations: [
    {
      name: "a pending Línea's quantity written over",
      law: INPUTS_LAW,
      history: { constructed: "a part delivered twice and returned, next to Líneas without a part" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const inputs = observation.value as TRowsInputs;
          return {
            ...observation,
            value: {
              ...inputs,
              pending: inputs.pending?.map((line, index) =>
                index === 0 ? { ...line, quantity: line.quantity + 1 } : line,
              ),
            },
          };
        }),
    },
  ],
});

interface TServed {
  sorted: Array<number>;
  rows: Array<Array<number>>;
}

const isAscending = (keys: ReadonlyArray<ReadonlyArray<number>>) =>
  keys.every((key, index) => {
    if (index === 0) return true;
    const previous = keys[index - 1];
    const differing = key.findIndex((part, position) => part !== previous[position]);
    return differing === -1 || previous[differing] < key[differing];
  });

// A Línea without a date is served after every dated one
const getDay = (line: TLineHistory) => line.day ?? Number.MAX_SAFE_INTEGER;

const getPartDay = (history: TRowsHistory, line: TLineHistory) =>
  Math.min(...history.lines.filter((other) => getPartKey(other) === getPartKey(line)).map(getDay));

const areTogether = (keys: ReadonlyArray<string>) =>
  keys.every((key, index) => index === 0 || keys[index - 1] === key || !keys.slice(0, index).includes(key));

function checkServed(history: TRowsHistory, { sorted, rows }: TServed): Verdict {
  const byId = new Map(history.lines.map((line) => [line.id, line]));
  const everyLine = differs(
    "sorted",
    ORDER_LAW,
    [...sorted].sort((a, b) => a - b),
    [...byId.keys()].sort((a, b) => a - b),
    "the sorted Líneas are not the pending ones",
  );
  if (everyLine) return everyLine;
  const lines = sorted.map((id) => byId.get(id)!);
  if (!areTogether(lines.map(getPartKey))) {
    return violation("sorted", `the Líneas of a part are apart: ${sorted.join()}`, ORDER_LAW);
  }
  if (!isAscending(lines.map((line) => [getPartDay(history, line)]))) {
    return violation("sorted", `a part comes before one with an earlier date: ${sorted.join()}`, ORDER_LAW);
  }
  for (const key of new Set(lines.map(getPartKey))) {
    if (!isAscending(lines.filter((line) => getPartKey(line) === key).map((line) => [getDay(line), line.id]))) {
      return violation("sorted", `a part is not served by date and then id: ${sorted.join()}`, ORDER_LAW);
    }
  }
  const firstLines = rows.map(([id]) => byId.get(id)!);
  // Both readings of a row's earliest date: that of the row, or that of its part, whose rows stay together
  const byRow = isAscending(firstLines.map((line) => [getDay(line)]));
  const byPart =
    areTogether(firstLines.map(getPartKey)) &&
    isAscending(firstLines.map((line) => [getPartDay(history, line)])) &&
    [...new Set(firstLines.map(getPartKey))].every((key) =>
      isAscending(firstLines.filter((line) => getPartKey(line) === key).map((line) => [getDay(line)])),
    );
  if (!byRow && !byPart) {
    return violation(
      "rows",
      `the rows are not in the order of their earliest date: ${JSON.stringify(rows)}`,
      ORDER_LAW,
    );
  }
  return pass;
}

oracleProperty({
  id: "staging-served-by-date",
  law: {
    statement:
      "For every list of pending Líneas, sorting keeps each one once, the Líneas of a part come together, parts come " +
      "by their earliest date and a part's Líneas by date and then id, no date last; and the staged rows come in the " +
      "order of their earliest date.",
    authority:
      'src/tests/e2e/part-tag-lib.test.ts: "the pending lines of a part are served by date, and the same date by id". ' +
      DECISION,
    limits:
      "A row's earliest date is read as that of its staged Líneas or as that of its part, either one. Parts with the " +
      `same earliest date may come either way. ${NO_PENDING_LIMIT}`,
  },
  owns: [
    "src/lib/sell-order-line.ts#sortPendingSellOrderLines",
    "src/lib/sell-order-line.ts#groupStagedSellOrderLines",
  ],
  histories: {
    ...rowsHistories,
    states: ["parts with one date", "a Línea without a date", "a Línea with an earlier date than its part's other"],
    constructed: [
      {
        name: "two parts with interleaved dates, and ties",
        enters: ["a Línea without a date", "a Línea with an earlier date than its part's other"],
        build: (): TRowsHistory =>
          loaded(
            staged(9, 1, 1, null, 1),
            staged(5, 2, 1, 3, 1),
            staged(2, 1, 1, null, 1),
            staged(4, 1, 1, 1, 1),
            staged(3, 1, 1, 1, 1),
            staged(1, "no reference", 1, null, 1),
            staged(11, 10, 1, 2, 1),
            staged(7, 10, 1, 0, 1),
            staged(8, 1, 1, 4, 1),
          ),
      },
      {
        name: "two parts whose earliest date is the same",
        enters: ["parts with one date"],
        build: (): TRowsHistory =>
          loaded(staged(1, 1, 1, 0, 1), staged(2, 2, 1, 0, 1), staged(3, 1, 1, 2, 1), staged(4, 2, 1, 1, 1)),
      },
    ],
  },
  model: (history) => history,
  reached: (history) => {
    const states: Array<string> = [];
    const keys = new Set(history.lines.map(getPartKey));
    const partDays = [...keys].map((key) =>
      Math.min(...history.lines.filter((line) => getPartKey(line) === key).map(getDay)),
    );
    if (new Set(partDays).size < partDays.length) states.push("parts with one date");
    if (history.lines.some((line) => line.day === null)) states.push("a Línea without a date");
    if (history.lines.some((line) => getDay(line) > getPartDay(history, line))) {
      states.push("a Línea with an earlier date than its part's other");
    }
    return states;
  },
  driver: (history, observe) =>
    observe(
      "served",
      attempt((): TServed => {
        const sorted = sortPendingSellOrderLines(history.lines.map(getLine));
        return {
          sorted: sorted.map(({ id }) => id),
          rows: groupRows(history, sorted).map((row) => row.lines.map(({ id }) => id)),
        };
      }),
    ),
  check: (history, [{ value }]) =>
    typeof value === "string" ? violation("served", value, ORDER_LAW) : checkServed(history, value as TServed),
  calibrations: [
    {
      name: "the order reversed",
      law: ORDER_LAW,
      history: { constructed: "two parts with interleaved dates, and ties" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const served = observation.value as TServed;
          return { ...observation, value: { ...served, sorted: [...served.sorted].reverse() } };
        }),
    },
  ],
});
