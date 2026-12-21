import { tmpdir } from "node:os";
import { join } from "node:path";

/*
This oracle owns which Pedidos each part tag lists, and with how many units: what `allocateTagSellOrders` returns for
the Pedidos that `getTagSellOrder` builds, both in src/lib/part-tag.ts.

```ts
// Pedido A: 32 units, Pedido B: 40; tags of 30, 30 and 12
allocateTagSellOrders([30, 30, 12], [a, b]) // → A 30; A 2 and B 28; B 12
allocateTagSellOrders([30, 50], [a, b]) // → A 30; A 2 and B 48: the last Pedido takes the units beyond
allocateTagSellOrders([5], [{ ...a, quantity: 0 }, b]) // → B 5
allocateTagSellOrders([10], [a, b]) // → one nameless entry of 10 when neither has a client reference
getTagSellOrder({ clientReference: null }, date, 3).reference // → null: without a client reference it has no name
```

A box holds units of one part, and several Pedidos may want them. The Pedidos are a queue: each gives its quantity of
units, in the order given, and the last one never runs out. The tags take from that queue one after the other. What a
tag lists is one entry per reference among its units, although several Líneas of one Pedido, or of Pedidos with one
reference or none, may be in the queue, with another Pedido between them.

Units in order: for every list of Pedidos and tag sizes, each tag lists exactly its own units, taken from the Pedidos
in order, "so a box holds the earliest Pedidos first, and the last Pedido takes the units beyond the quantities given";
a Pedido of 0 or less gives nothing unless it is the last; "The lines of the same Pedido share one entry on the tag";
and a Pedido is named by its client reference only, so Pedidos without one have no name and share one nameless entry.
A break sends a box whose tag names a Pedido that is not in it, or counts units twice. Decision by Jaime Resano (GitHub
Jaime02), 2026-12-13: this law. Decision by Jaime Resano (GitHub Jaime02), 2026-12-15: the tag does not print the
number of a Pedido without a client reference.

The model lists the units of each tag by the Línea they come from, and groups them into entries.

Limits: an entry of several Líneas may carry the delivery date of any of them; the tag prints the earliest date of its
entries, so a later Línea with an earlier date is lost. Without any Pedido a tag lists none. An empty client
reference is not generated.
*/
import { oracleProperty, pass, violation } from "@tanstack/oracles";
import * as fc from "fast-check";

// part-tag.ts imports the formatters, whose logger refuses to load without these
process.env.LOGS_PATH ??= join(tmpdir(), "resanorp-oracle-logs");
process.env.VITE_ENV_NAME ??= "test";
const { allocateTagSellOrders, getTagSellOrder } = await import("@/lib/part-tag");

const LAW = "units in order";

// What production throws is an observation, which every check rejects
function attempt<T>(run: () => T): T | string {
  try {
    return run();
  } catch (error) {
    return `error: ${String(error)}`;
  }
}

const SELL_ORDER_COUNT = 4;

interface TTagLine {
  // Which Pedido the Línea is of
  sellOrder: number;
  day: number | null;
  quantity: number;
}

interface THistory {
  clientReferences: ReadonlyArray<string | null>;
  lines: ReadonlyArray<TTagLine>;
  tags: ReadonlyArray<number>;
}

const historyArbitrary: fc.Arbitrary<THistory> = fc.record({
  clientReferences: fc.tuple(...Array.from({ length: SELL_ORDER_COUNT }, () => fc.constantFrom(null, "A", "B"))),
  lines: fc.array(
    fc.record({
      sellOrder: fc.nat({ max: SELL_ORDER_COUNT - 1 }),
      day: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
      // The server gives Infinity for a tag of a single Pedido
      quantity: fc.oneof({ arbitrary: fc.integer({ min: -5, max: 40 }), weight: 8 }, fc.constant(Infinity)),
    }),
    { maxLength: 5 },
  ),
  tags: fc.array(fc.integer({ min: 0, max: 100 }), { maxLength: 5 }),
});

const getDate = (day: number | null) => (day === null ? null : new Date(Date.UTC(2026, 2, 1 + day)));

const getReference = (history: THistory, { sellOrder }: TTagLine) => history.clientReferences[sellOrder];

interface TContribution {
  line: TTagLine;
  units: number;
}

// The units of each tag, by the Línea they come from: the queue of Pedidos, whose last one never runs out
function getTagContributions({ lines, tags }: THistory): Array<Array<TContribution>> {
  const left = lines.map((line, index) => (index === lines.length - 1 ? Infinity : Math.max(line.quantity, 0)));
  return tags.map((tag) => {
    let wanted = tag;
    return lines.flatMap((line, index) => {
      const units = Math.min(wanted, left[index]);
      // Infinity less some units stays Infinity
      left[index] -= units;
      wanted -= units;
      return units > 0 ? [{ line, units }] : [];
    });
  });
}

interface TExpectedEntry {
  reference: string | null;
  quantity: number;
  // The delivery dates the entry may carry
  times: Array<number | null>;
}

// One entry for each different key among the contributions, in the order of their first units
function toEntries(
  history: THistory,
  contributions: ReadonlyArray<TContribution>,
  getKey: (line: TTagLine) => string | number | null,
): Array<TExpectedEntry> {
  return [...new Set(contributions.map(({ line }) => getKey(line)))].map((key) => {
    const own = contributions.filter(({ line }) => getKey(line) === key);
    return {
      reference: getReference(history, own[0].line),
      quantity: own.reduce((total, { units }) => total + units, 0),
      times: own.map(({ line }) => getDate(line.day)?.getTime() ?? null),
    };
  });
}

// For each tag, its entries by the reference the tag shows: two Pedidos with one reference share an entry
const model = (history: THistory) =>
  getTagContributions(history).map((contributions) =>
    toEntries(history, contributions, (line) => getReference(history, line)),
  );

interface TEntry {
  reference: string | null;
  quantity: number;
  time: number | null;
}

const matches = (entries: ReadonlyArray<TEntry>, expected: ReadonlyArray<TExpectedEntry>) =>
  entries.length === expected.length &&
  entries.every(
    ({ reference, quantity, time }, index) =>
      reference === expected[index].reference &&
      quantity === expected[index].quantity &&
      expected[index].times.includes(time),
  );

const line = (sellOrder: number, quantity: number, day: number | null = sellOrder): TTagLine => ({
  sellOrder,
  day,
  quantity,
});

const history = (lines: Array<TTagLine>, tags: Array<number>, clientReferences = [null, "A", "B", null]): THistory => ({
  clientReferences,
  lines,
  tags,
});

const TWO_PEDIDOS = "32 and 40 units on tags of 30, 30 and 50";

oracleProperty({
  id: "part-tag-units-in-order",
  law: {
    statement:
      "For every list of Pedidos and tag sizes, each tag lists exactly its own units, taken from the Pedidos in order " +
      "up to their quantities, the last Pedido taking the units beyond them; the Líneas that show one reference share " +
      "one entry, named by the client reference of their Pedido, or nameless without one.",
    authority:
      'src/lib/part-tag.ts: "The tags take their units from the Pedidos in order, so a box holds the earliest Pedidos ' +
      'first, and the last Pedido takes the units beyond the quantities given" and "The lines of the same Pedido ' +
      'share one entry on the tag". Decision by Jaime Resano (GitHub Jaime02), 2026-12-13. Decision by Jaime Resano ' +
      "(GitHub Jaime02), 2026-12-15: the tag does not print the number of a Pedido without a client reference.",
    limits: "An entry of several Líneas may carry any of their dates; without a Pedido a tag lists none.",
  },
  owns: ["src/lib/part-tag.ts#allocateTagSellOrders", "src/lib/part-tag.ts#getTagSellOrder"],
  histories: {
    arbitrary: historyArbitrary,
    states: [
      "a tag of two Pedidos",
      "units beyond the last Pedido",
      "a Pedido of nothing before another",
      "a Pedido's Líneas on one tag",
      "two Pedidos with one reference",
      "a Pedido of Infinity",
      "no Pedidos",
      "units left after the last tag",
    ],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: TWO_PEDIDOS,
        enters: ["a tag of two Pedidos", "units beyond the last Pedido"],
        build: (): THistory => history([line(0, 32), line(1, 40)], [30, 30, 50]),
      },
      {
        name: "Pedidos of 0 and less, and tags left short",
        enters: ["a Pedido of nothing before another", "units left after the last tag"],
        build: (): THistory => history([line(0, 0), line(1, -3), line(2, 10), line(3, 10)], [5]),
      },
      {
        name: "the same Pedido around another",
        enters: ["a Pedido's Líneas on one tag"],
        build: (): THistory => history([line(0, 30, null), line(1, 40), line(0, 8, 2)], [80, 0]),
      },
      {
        name: "two Pedidos without a reference",
        enters: ["two Pedidos with one reference"],
        build: (): THistory => history([line(0, 5), line(1, 5)], [10], [null, null, "A", "B"]),
      },
      {
        name: "a single Pedido of Infinity",
        enters: ["a Pedido of Infinity"],
        build: (): THistory => history([line(0, Infinity)], [20, 20]),
      },
      { name: "no Pedidos", enters: ["no Pedidos"], build: (): THistory => history([], [20]) },
    ],
  },
  // Without a Pedido there is nothing to take units from, so no tag is worked on
  work: { ratio: 3.49 },
  model,
  reached: ({ clientReferences, lines, tags }) => {
    const past = { clientReferences, lines, tags };
    const contributions = getTagContributions(past);
    const states: Array<string> = [];
    if (contributions.some((tag) => new Set(tag.map(({ line }) => line.sellOrder)).size > 1)) {
      states.push("a tag of two Pedidos");
    }
    const lastLine = lines.at(-1);
    const lastUnits = contributions.flat().filter(({ line }) => line === lastLine);
    if (lastLine && lastUnits.reduce((total, { units }) => total + units, 0) > lastLine.quantity) {
      states.push("units beyond the last Pedido");
    }
    if (tags.length > 0 && lines.some(({ quantity }, index) => quantity <= 0 && index < lines.length - 1)) {
      states.push("a Pedido of nothing before another");
    }
    if (contributions.some((tag) => new Set(tag.map(({ line }) => line.sellOrder)).size < tag.length)) {
      states.push("a Pedido's Líneas on one tag");
    }
    if (
      contributions.some(
        (tag) =>
          new Set(tag.map(({ line }) => line.sellOrder)).size >
          new Set(tag.map(({ line }) => getReference(past, line))).size,
      )
    ) {
      states.push("two Pedidos with one reference");
    }
    if (tags.length > 0 && lines.some(({ quantity }) => quantity === Infinity)) states.push("a Pedido of Infinity");
    if (tags.length > 0 && lines.length === 0) states.push("no Pedidos");
    const wanted = lines.reduce((total, { quantity }) => total + Math.max(quantity, 0), 0);
    if (tags.length > 0 && tags.reduce((total, tag) => total + tag, 0) < wanted) {
      states.push("units left after the last tag");
    }
    return states;
  },
  driver: ({ clientReferences, lines, tags }, observe) => {
    const sellOrders = lines.map(({ sellOrder, day, quantity }) =>
      getTagSellOrder({ clientReference: clientReferences[sellOrder] }, getDate(day), quantity),
    );
    observe(
      "tags",
      attempt(() =>
        allocateTagSellOrders([...tags], sellOrders).map((entries) =>
          entries.map(({ reference, quantity, requestedDeliveryDate }) => ({
            reference,
            quantity,
            time: requestedDeliveryDate?.getTime() ?? null,
          })),
        ),
      ),
    );
  },
  check: (_history, [{ value }], expected) => {
    if (typeof value === "string") return violation("tags", value, LAW);
    const tags = value as Array<Array<TEntry>>;
    if (tags.length !== expected.length) return violation("tags", `${tags.length} tags listed`, LAW);
    const wrong = tags.findIndex((entries, index) => !matches(entries, expected[index]));
    return wrong === -1
      ? pass
      : violation(`tag ${wrong + 1}`, "the tag does not list its units from the Pedidos in order", LAW, {
          actual: tags[wrong],
          expected: expected[wrong],
        });
  },
  calibrations: [
    {
      name: "two Pedidos of one reference listed apart",
      law: LAW,
      history: { constructed: "two Pedidos without a reference" },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: (observation.value as Array<Array<TEntry>>).map((entries) =>
            entries.flatMap((entry) => [
              { ...entry, quantity: entry.quantity / 2 },
              { ...entry, quantity: entry.quantity / 2 },
            ]),
          ),
        })),
    },
    {
      name: "the last Pedido stops at its quantity",
      law: LAW,
      history: { constructed: TWO_PEDIDOS },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: (observation.value as Array<Array<TEntry>>).map((entries) =>
            entries.map((entry) => ({ ...entry, quantity: Math.min(entry.quantity, 40) })),
          ),
        })),
    },
  ],
});
