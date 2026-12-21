/*
This oracle owns the money rules of src/lib/prices.ts: what a line comes to, the VAT and total of a set of lines, which
price an Albarán line takes, how an amount is written, and when two prices are the same, checked on what its exported
functions return.

```ts
getLineTotalInCents({ unitPrice: "1.005", quantity: 1 }) // → 101: the exact product, halves away from zero
getLineTotalInCents({ unitPrice: "10", quantity: NaN }) // → null: the quantity is still "-"
getVatBreakdown(twoLinesOf("0.02", 21)) // → base 4, VAT 1: rounded once on the rate's base
getTotalWithVatInCents(lines) // → the bases plus the VATs
getDeliveryNoteLineUnitPrice({ unitPrice: "0", sellOrderLine: { partPrice: "5" } }) // → "0": its own price
getUnpricedDeliveryNoteIds(deliveryNotes) // → the Albaranes with a line that has no price
```

1.005 € is 100.49999999999999 cents in floating point, so `Math.round(1.005 * 100)` gives 100. The same happens to a
half cent of either sign, and `Math.round` takes a negative half the wrong way.

Three parts make the amounts. A line total is rounded to cents. A rate's base is the sum of its rounded line totals, so
that the displayed totals match the sum of the displayed amounts. A rate's VAT is rounded once, on that base: two lines
of 2 cents at 21 % owe 1 cent of VAT together and nothing apart.

Line total: for every unit price (any decimals, either sign) and integer quantity, the line total is the exact product
rounded to cents, halves away from zero. VAT: for every set of lines, VAT is rounded once per rate on that rate's summed
base, and the total is the sum of bases and VATs. Price: for every Albarán line, its price is its own if it has one, else
the Línea's, else none; an Albarán is unpriced exactly when one of its lines has none. An own price of "0" is a price.
A line with no price has no total and adds nothing to a base, so a rate whose lines all have none keeps its row, with a
base and VAT of 0. A break shows, prints or exports an amount a cent off, or
invoices an Albarán at the wrong price. Amount text: for every amount of cents, its text reads back to the same cents,
with a sign only when negative, and its shown form is the same amount in the Spanish format. Same price: two prices are
the same exactly when their values are equal, however many trailing zeros they are written with.

While typed: for anything the price and quantity fields of a form hold while they are being typed, the line total does
not throw, and there is none until both are numbers. The price is then a sign or a separator without digits, and the
quantity of a lone "-" is NaN. A break takes the dialog down at a keystroke.

The model adds in BigInt from the digits of each price, never through a float, and reads no production value. Amounts
are compared as their decimal writing, so that -0, which is printed "-0,00 €", is not taken for 0.

Limits: the order of the VAT breakdown and of the unpriced Albarán ids is not checked, as the laws state none.
`isSamePrice` is exact only for the prices priceSchema accepts, up to 15 characters: beyond that it compares as floats.
Unit prices are written as `priceSchema` and Postgres write them, with up to 100 decimals, and half typed only in the "while
typed" law. VAT percentages are the integers from 0 to `MAX_VAT_PERCENTAGE` that `vatPercentageSchema` accepts.
*/
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import * as fc from "fast-check";
import { vi } from "vitest";

import {
  centsToDecimal,
  formatCents,
  getDeliveryNoteLineUnitPrice,
  getLinesTotalInCents,
  getLineTotalInCents,
  getTotalWithVatInCents,
  getUnpricedDeliveryNoteIds,
  getVatBreakdown,
  isSamePrice,
} from "@/lib/prices";
import { MAX_VAT_PERCENTAGE } from "@/schemas";

// prices.ts imports the formatters, whose logger needs the app's environment to load. No owned code logs
vi.mock("@/logging/log", () => ({ default: async () => {} }));

const LINE_TOTAL_LAW = "line total";
const VAT_LAW = "VAT once per rate";
const PRICE_LAW = "line price";
const WHILE_TYPED_LAW = "no total while typed";

const APPROVAL = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13: the law as stated.";

// A price as its sign, whole euros and decimal digits, so the model can add it up without reading production's string
interface TPrice {
  negative: boolean;
  units: number;
  decimals: Array<number>;
}

interface TLine {
  price: TPrice | null;
  quantity: number;
  vatPercentage: number;
}

const writePrice = ({ negative, units, decimals }: TPrice) =>
  `${negative ? "-" : ""}${units}${decimals.length > 0 ? `.${decimals.join("")}` : ""}`;

// The nearest integer to numerator / denominator, a half going away from zero
function roundHalfAway(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const twiceRemainder = 2n * (remainder < 0n ? -remainder : remainder);
  return twiceRemainder >= denominator ? quotient + (numerator < 0n ? -1n : 1n) : quotient;
}

// The line total: the exact product in cents, rounded
function getCents(price: TPrice, quantity: number): bigint {
  const magnitude = BigInt(`${price.units}${price.decimals.join("")}`);
  const signed = price.negative ? -magnitude : magnitude;
  return roundHalfAway(signed * BigInt(quantity) * 100n, 10n ** BigInt(price.decimals.length));
}

const writeCents = (cents: bigint) => String(cents);

// A throw is an observation like any other, which no law owes
function attempt<T>(call: () => T): T | string {
  try {
    return call();
  } catch (error) {
    return `threw ${String(error)}`;
  }
}

function compare(
  observations: ReadonlyArray<Observation>,
  expected: ReadonlyArray<readonly [checkpoint: string, value: unknown]>,
  law: string,
): Verdict {
  for (const [index, [checkpoint, value]] of expected.entries()) {
    const verdict = differs(checkpoint, law, observations[index]?.value, value);
    if (verdict) return verdict;
  }
  return differs("end of the history", law, observations.length, expected.length) ?? pass;
}

// Replaces one observation, for the calibrations
const corruptAt = (checkpoint: string, value: unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((observation) => (observation.checkpoint === checkpoint ? { ...observation, value } : observation));

// Halves need a last 5, so it is drawn more often than the other digits
const digitArbitrary = fc.oneof(fc.nat({ max: 9 }), fc.constantFrom(0, 5));

const priceArbitrary = (maxUnits: number): fc.Arbitrary<TPrice> =>
  fc.record({
    negative: fc.boolean(),
    units: fc.oneof(fc.nat({ max: 2 }), fc.nat({ max: maxUnits })),
    decimals: fc.oneof(fc.array(digitArbitrary, { maxLength: 3 }), fc.array(digitArbitrary, { maxLength: 100 })),
  });

const quantityArbitrary = (max: number) => fc.oneof(fc.integer({ min: -3, max: 3 }), fc.integer({ min: -max, max }));

// ---- Line total

interface TProduct {
  price: TPrice;
  quantity: number;
}

const MAX_INTEGER_COLUMN = 2_147_483_647;

const lineTotalModel = ({ price, quantity }: TProduct) =>
  [["line total", getCents(price, quantity).toString()]] as const;

function lineTotalDriver({ price, quantity }: TProduct, observe: (checkpoint: string, value: unknown) => void) {
  observe(
    "line total",
    attempt(() => {
      const cents = getLineTotalInCents({ quantity, unitPrice: writePrice(price) });
      return cents === null ? null : writeCents(cents);
    }),
  );
}

const HALF_UP = "a positive half cent";
const HALF_DOWN = "a negative half cent";
const BELOW_HALF_TO_ZERO = "a negative amount that rounds to zero";
const LONG_DECIMALS = "more than 3 decimals";
const HUGE_QUANTITY = "a quantity at the limit of the column";

function lineTotalStates({ price, quantity }: TProduct): Array<string> {
  const cents = getCents(price, quantity);
  const scale = 10n ** BigInt(price.decimals.length);
  const magnitude = BigInt(`${price.units}${price.decimals.join("")}`) * BigInt(Math.abs(quantity)) * 100n;
  const negative = price.negative !== quantity < 0;
  const isHalf = 2n * (magnitude % scale) === scale;
  return [
    isHalf && !negative && HALF_UP,
    isHalf && negative && HALF_DOWN,
    negative && magnitude > 0n && cents === 0n && BELOW_HALF_TO_ZERO,
    price.decimals.length > 3 && LONG_DECIMALS,
    Math.abs(quantity) === MAX_INTEGER_COLUMN && HUGE_QUANTITY,
  ].filter((state) => state !== false);
}

const product = (negative: boolean, units: number, decimals: Array<number>, quantity: number) => (): TProduct => ({
  price: { negative, units, decimals },
  quantity,
});

// Bounded so that the exact cents is a number that can be written exactly: a large price with a small quantity, or a
// price up to 40 000 € with any quantity an integer column holds. Larger amounts are the next property's
const lineTotalArbitrary: fc.Arbitrary<TProduct> = fc.oneof(
  fc.record({ price: priceArbitrary(1_000_000_000_000), quantity: quantityArbitrary(80) }),
  fc.record({
    price: priceArbitrary(40_000),
    quantity: fc.oneof(quantityArbitrary(MAX_INTEGER_COLUMN), fc.constantFrom(MAX_INTEGER_COLUMN, -MAX_INTEGER_COLUMN)),
  }),
);

const lineTotalLaw = {
  statement:
    "For every unit price (any decimals, either sign) and integer quantity, the line total is the exact product " +
    "rounded to cents, halves away from zero.",
  authority:
    'src/lib/prices.ts: "Amounts are added up as whole cents. Prices are stored with any number of decimals, and ' +
    'multiplying them as floating point numbers lands just below the halves (1.005 becomes 1.00)". ' +
    APPROVAL,
};

oracleProperty({
  id: "money-line-total",
  law: {
    ...lineTotalLaw,
    limits:
      "Amounts whose exact cents exceed what a number holds exactly are run by money-line-total-beyond-2^53. Prices of up to 100 decimals are generated.",
  },
  owns: ["src/lib/prices.ts#getLineTotalInCents"],
  histories: {
    arbitrary: lineTotalArbitrary,
    states: [HALF_UP, HALF_DOWN, BELOW_HALF_TO_ZERO, LONG_DECIMALS, HUGE_QUANTITY],
    runs: 300,
    fixedSeeds: [20261212],
    constructed: [
      { name: "1.005", enters: [HALF_UP], build: product(false, 1, [0, 0, 5], 1) },
      { name: "-1.005", enters: [HALF_DOWN], build: product(true, 1, [0, 0, 5], 1) },
      { name: "-0.005", enters: [HALF_DOWN], build: product(true, 0, [0, 0, 5], 1) },
      { name: "-0.004", enters: [BELOW_HALF_TO_ZERO], build: product(true, 0, [0, 0, 4], 1) },
      {
        name: "just under half a cent, in 20 decimals",
        enters: [LONG_DECIMALS],
        build: product(false, 0, [0, 0, 4, ...Array<number>(17).fill(9)], 1),
      },
      {
        name: "just under half a cent, in 100 decimals",
        enters: [LONG_DECIMALS],
        build: product(false, 0, [0, 0, 4, ...Array<number>(97).fill(9)], 1),
      },
      {
        name: "the largest quantity",
        enters: [HUGE_QUANTITY],
        build: product(false, 40_000, [0, 0, 5], MAX_INTEGER_COLUMN),
      },
    ],
  },
  model: lineTotalModel,
  reached: lineTotalStates,
  driver: lineTotalDriver,
  check: (_history, observations, expected) => compare(observations, expected, LINE_TOTAL_LAW),
  calibrations: [
    {
      name: "1.005 multiplied as a float",
      law: LINE_TOTAL_LAW,
      history: { constructed: "1.005" },
      corrupt: corruptAt("line total", "100"),
    },
  ],
});

// ---- While typed

// A price as far as it has been typed: any of its parts can still be missing
interface TTypedLine {
  negative: boolean;
  units: string;
  separator: boolean;
  decimals: string;
  quantity: number;
}

const writeTypedPrice = ({ negative, units, separator, decimals }: TTypedLine) =>
  `${negative ? "-" : ""}${units}${separator ? `.${decimals}` : ""}`;

// The digits typed so far, which make the price a number as soon as there is one
const typedDigits = ({ units, separator, decimals }: TTypedLine) => units + (separator ? decimals : "");

function whileTypedModel(line: TTypedLine) {
  const digits = typedDigits(line);
  if (digits === "" || Number.isNaN(line.quantity)) return [["line total", null]] as const;
  const scale = 10n ** BigInt(line.separator ? line.decimals.length : 0);
  const cents = roundHalfAway(BigInt(digits) * (line.negative ? -1n : 1n) * BigInt(line.quantity) * 100n, scale);
  return [["line total", cents.toString()]] as const;
}

const typedDigitsArbitrary = fc.constantFrom("", "0", "5", "12", "005");
const typedLine = (negative: boolean, units: string, separator: boolean, quantity: number) => (): TTypedLine => ({
  negative,
  units,
  separator,
  decimals: "",
  quantity,
});

const LONE_MINUS_PRICE = "a lone minus as the price";
const LONE_SEPARATOR = "a separator without digits";
const LONE_MINUS_QUANTITY = "a lone minus as the quantity";

oracleProperty({
  id: "money-line-total-while-typed",
  law: {
    statement:
      "For anything the price and quantity fields can hold while they are being typed, the line total does not " +
      "throw, and there is none until both are numbers.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13: a half-typed number leaves the total empty.",
    limits: "A field left empty is null before it gets here, and is not run.",
  },
  owns: ["src/lib/prices.ts#getLineTotalInCents"],
  histories: {
    arbitrary: fc.record({
      negative: fc.boolean(),
      units: typedDigitsArbitrary,
      separator: fc.boolean(),
      decimals: typedDigitsArbitrary,
      quantity: fc.oneof(fc.integer({ min: -50, max: 50 }), fc.constant(Number.NaN)),
    }),
    states: [LONE_MINUS_PRICE, LONE_SEPARATOR, LONE_MINUS_QUANTITY],
    runs: 200,
    fixedSeeds: [20261212],
    constructed: [
      { name: "- as the price", enters: [LONE_MINUS_PRICE], build: typedLine(true, "", false, 10) },
      { name: ", as the price", enters: [LONE_SEPARATOR], build: typedLine(false, "", true, 10) },
      { name: "- as the quantity", enters: [LONE_MINUS_QUANTITY], build: typedLine(false, "12", false, Number.NaN) },
    ],
  },
  model: whileTypedModel,
  reached: (line) =>
    [
      line.negative && !line.separator && line.units === "" && LONE_MINUS_PRICE,
      line.separator && typedDigits(line) === "" && LONE_SEPARATOR,
      Number.isNaN(line.quantity) && LONE_MINUS_QUANTITY,
    ].filter((state) => state !== false),
  driver: (line, observe: (checkpoint: string, value: unknown) => void) => {
    observe(
      "line total",
      attempt(() => {
        const cents = getLineTotalInCents({ quantity: line.quantity, unitPrice: writeTypedPrice(line) });
        return cents === null ? null : writeCents(cents);
      }),
    );
  },
  check: (_history, observations, expected) => compare(observations, expected, WHILE_TYPED_LAW),
  calibrations: [
    {
      name: "a total of 0 for a lone minus",
      law: WHILE_TYPED_LAW,
      history: { constructed: "- as the price" },
      corrupt: corruptAt("line total", "0"),
    },
  ],
});

const BEYOND_NUMBERS = "cents no number holds";

oracleProperty({
  id: "money-line-total-beyond-2^53",
  law: { ...lineTotalLaw, limits: "Only amounts past 2^53 cents: the rest are run by money-line-total." },
  owns: ["src/lib/prices.ts#getLineTotalInCents"],
  histories: {
    arbitrary: fc.record({
      price: priceArbitrary(1_000_000_000_000),
      quantity: fc.integer({ min: 1_000_000_000, max: MAX_INTEGER_COLUMN }),
    }),
    states: [BEYOND_NUMBERS],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: "50000.01 by the largest quantity",
        enters: [BEYOND_NUMBERS],
        build: product(false, 50_000, [0, 1], MAX_INTEGER_COLUMN),
      },
    ],
  },
  model: lineTotalModel,
  reached: ({ price, quantity }) =>
    getCents(price, quantity) > BigInt(Number.MAX_SAFE_INTEGER) ? [BEYOND_NUMBERS] : [],
  driver: lineTotalDriver,
  check: (_history, observations, expected) => compare(observations, expected, LINE_TOTAL_LAW),
  calibrations: [
    {
      name: "50000.01 by the largest quantity through a Number",
      law: LINE_TOTAL_LAW,
      history: { constructed: "50000.01 by the largest quantity" },
      corrupt: corruptAt("line total", String(Number(5_000_001n * BigInt(MAX_INTEGER_COLUMN)))),
    },
  ],
});

// ---- VAT

interface TLines {
  lines: Array<TLine>;
}

interface TBreakdown {
  rate: number;
  base: bigint;
  vat: bigint;
}

// One entry for each rate any line has: its base is the sum of its line totals, and its VAT is rounded from that sum
function getRates(lines: ReadonlyArray<TLine>): Array<TBreakdown> {
  return [...new Set(lines.map((line) => line.vatPercentage))]
    .sort((a, b) => a - b)
    .map((rate) => {
      const base = lines
        .filter((line) => line.vatPercentage === rate)
        .reduce((total, line) => total + (line.price === null ? 0n : getCents(line.price, line.quantity)), 0n);
      return { rate, base, vat: roundHalfAway(base * BigInt(rate), 100n) };
    });
}

function vatModel({ lines }: TLines) {
  const rates = getRates(lines);
  const linesTotal = rates.reduce((total, { base }) => total + base, 0n);
  const totalVat = rates.reduce((total, { vat }) => total + vat, 0n);
  return [
    ["VAT breakdown", rates.map(({ rate, base, vat }) => [rate, base.toString(), vat.toString()])],
    ["lines total", linesTotal.toString()],
    ["total with VAT", (linesTotal + totalVat).toString()],
  ] as const;
}

function vatDriver({ lines }: TLines, observe: (checkpoint: string, value: unknown) => void) {
  const pricedLines = lines.map(({ price, quantity, vatPercentage }) => ({
    quantity,
    unitPrice: price === null ? null : writePrice(price),
    vatPercentage,
  }));
  observe(
    "VAT breakdown",
    attempt(() =>
      getVatBreakdown(pricedLines)
        .sort((a, b) => a.vatPercentage - b.vatPercentage)
        .map((item) => [item.vatPercentage, writeCents(item.taxableBaseInCents), writeCents(item.vatInCents)]),
    ),
  );
  observe(
    "lines total",
    attempt(() => writeCents(getLinesTotalInCents(pricedLines))),
  );
  observe(
    "total with VAT",
    attempt(() => writeCents(getTotalWithVatInCents(pricedLines))),
  );
}

const NO_LINES = "no lines";
const ZERO_RATE = "0 % VAT";
const HIGHEST_RATE = "the highest VAT rate";
const CANCELLED_BASE = "a rate whose lines cancel to a zero base";
const ROUNDED_ONCE = "a rate whose VAT differs from the sum of its lines' VAT";
const VAT_HALF_UP = "a positive half cent of VAT";
const VAT_HALF_DOWN = "a negative half cent of VAT";
const NEGATIVE_TO_ZERO = "a negative base whose VAT rounds to zero";
const UNPRICED_LINE = "a line with no price";
const UNPRICED_ONLY_RATE = "a rate whose lines all have no price";

function vatStates({ lines }: TLines): Array<string> {
  const states = new Set<string>();
  if (lines.length === 0) states.add(NO_LINES);
  if (lines.some((line) => line.price === null)) states.add(UNPRICED_LINE);
  for (const { rate, base, vat } of getRates(lines)) {
    const rateLines = lines.filter((line) => line.vatPercentage === rate);
    const vatByLine = rateLines.reduce((total, line) => total + getRates([line])[0].vat, 0n);
    if (rate === 0) states.add(ZERO_RATE);
    if (rate === MAX_VAT_PERCENTAGE) states.add(HIGHEST_RATE);
    if (rateLines.every((rateLine) => rateLine.price === null)) states.add(UNPRICED_ONLY_RATE);
    if (base === 0n && rateLines.some((line) => getRates([line])[0].base !== 0n)) states.add(CANCELLED_BASE);
    if (vat !== vatByLine) states.add(ROUNDED_ONCE);
    if ((base * BigInt(rate)) % 100n === 50n) states.add(VAT_HALF_UP);
    if ((base * BigInt(rate)) % 100n === -50n) states.add(VAT_HALF_DOWN);
    if (base < 0n && rate > 0 && vat === 0n) states.add(NEGATIVE_TO_ZERO);
  }
  return [...states];
}

// Few rates, so that lines share them
const rateArbitrary = fc.oneof(fc.constantFrom(0, 10, 21, MAX_VAT_PERCENTAGE), fc.nat({ max: MAX_VAT_PERCENTAGE }));

const lineArbitrary: fc.Arbitrary<TLine> = fc.record({
  price: fc.option(priceArbitrary(40_000), { freq: 8 }),
  quantity: quantityArbitrary(1_000),
  vatPercentage: rateArbitrary,
});

const line = (
  negative: boolean,
  units: number,
  decimals: Array<number>,
  vatPercentage: number,
  quantity = 1,
): TLine => ({
  price: { negative, units, decimals },
  quantity,
  vatPercentage,
});

const linesOf =
  (...lines: Array<TLine>) =>
  (): TLines => ({ lines });

const vatLaw = {
  statement:
    "For every set of lines, VAT is rounded once per rate on that rate's summed base, and the total is the sum of " +
    "bases and VATs.",
  authority:
    'src/lib/prices.ts: "The VAT is rounded once for each rate, which is how the invoices state it, instead of once for ' +
    'each line"; "an odd number of halves is taken one further from zero". src/trpc/invoice.ts, of a line with no price: ' +
    '"it would be exported at 0 €". ' +
    APPROVAL +
    " Decision by Jaime Resano (GitHub Jaime02), 2026-12-21: a rate whose lines all have no price keeps its row, at 0.",
};

oracleProperty({
  id: "money-vat",
  law: {
    ...vatLaw,
    limits:
      "The order of the breakdown is not checked. Bases whose product with the rate passes 2^53 are run by " +
      "money-vat-beyond-2^53.",
  },
  owns: [
    "src/lib/prices.ts#getVatBreakdown",
    "src/lib/prices.ts#getTotalWithVatInCents",
    "src/lib/prices.ts#getLinesTotalInCents",
  ],
  histories: {
    arbitrary: fc.record({ lines: fc.array(lineArbitrary, { maxLength: 8 }) }),
    states: [
      NO_LINES,
      ZERO_RATE,
      HIGHEST_RATE,
      CANCELLED_BASE,
      ROUNDED_ONCE,
      VAT_HALF_UP,
      VAT_HALF_DOWN,
      NEGATIVE_TO_ZERO,
      UNPRICED_LINE,
      UNPRICED_ONLY_RATE,
    ],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      { name: "no lines", enters: [NO_LINES], build: linesOf() },
      { name: "a line at 0 %", enters: [ZERO_RATE], build: linesOf(line(false, 3, [], 0)) },
      {
        name: "a line at the highest rate",
        enters: [HIGHEST_RATE],
        build: linesOf(line(true, 3, [5], MAX_VAT_PERCENTAGE)),
      },
      {
        name: "1.005 sold and returned",
        enters: [CANCELLED_BASE],
        build: linesOf(line(false, 1, [0, 0, 5], 21), line(false, 1, [0, 0, 5], 21, -1)),
      },
      {
        name: "two lines of 2 cents at 21 %",
        enters: [ROUNDED_ONCE],
        build: linesOf(line(false, 0, [0, 2], 21), line(false, 0, [0, 2], 21)),
      },
      { name: "21 % of 2.50", enters: [VAT_HALF_UP], build: linesOf(line(false, 2, [5], 21)) },
      { name: "21 % of -2.50", enters: [VAT_HALF_DOWN], build: linesOf(line(true, 2, [5], 21)) },
      { name: "21 % of -0.01", enters: [NEGATIVE_TO_ZERO], build: linesOf(line(true, 0, [0, 1], 21)) },
      {
        name: "a line with no price beside a priced one",
        enters: [UNPRICED_LINE],
        build: linesOf({ price: null, quantity: 2, vatPercentage: 10 }, line(false, 1, [], 21)),
      },
      {
        name: "a rate with a line with no price only",
        enters: [UNPRICED_ONLY_RATE],
        build: linesOf({ price: null, quantity: 2, vatPercentage: 10 }),
      },
    ],
  },
  // A zero base has no sign to put back, so its VAT is returned without looking at it
  work: { ratio: 1.01 },
  model: vatModel,
  reached: vatStates,
  driver: vatDriver,
  check: (_history, observations, expected) => compare(observations, expected, VAT_LAW),
  calibrations: [
    {
      name: "VAT rounded once for each line",
      law: VAT_LAW,
      history: { constructed: "two lines of 2 cents at 21 %" },
      corrupt: corruptAt("VAT breakdown", [[21, "4", "0"]]),
    },
  ],
});

const LARGE_BASE = "a base whose product with its rate no number holds";
const SUMMED_BASE = "a rate whose summed bases no number holds";

oracleProperty({
  id: "money-vat-beyond-2^53",
  law: {
    ...vatLaw,
    limits:
      "Up to 3 lines of prices up to 10 trillion euros and quantities up to 8: the smaller amounts are run by money-vat.",
  },
  owns: [
    "src/lib/prices.ts#getVatBreakdown",
    "src/lib/prices.ts#getTotalWithVatInCents",
    "src/lib/prices.ts#getLinesTotalInCents",
  ],
  histories: {
    arbitrary: fc.record({
      lines: fc.array(
        fc.record({
          price: priceArbitrary(10_000_000_000_000),
          quantity: fc.integer({ min: 1, max: 8 }),
          vatPercentage: rateArbitrary,
        }),
        { maxLength: 3 },
      ),
    }),
    states: [LARGE_BASE, SUMMED_BASE],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: "21 % of 9 000 000 000 000.50",
        enters: [LARGE_BASE],
        build: (): TLines => ({ lines: [line(false, 9_000_000_000_000, [5], 21)] }),
      },
      {
        name: "three lines whose bases pass 2^53 cents",
        enters: [SUMMED_BASE],
        build: (): TLines => ({
          lines: [
            line(false, 5_629_499_534_213, [1, 2], 21, 8),
            line(false, 5_629_499_534_213, [1, 2], 21, 8),
            line(false, 0, [0, 1], 21),
          ],
        }),
      },
    ],
  },
  model: vatModel,
  reached: ({ lines }) => {
    const rates = getRates(lines);
    return [
      rates.some(({ base, rate }) => base * BigInt(rate) > BigInt(Number.MAX_SAFE_INTEGER)) && LARGE_BASE,
      rates.some(({ base }) => base > BigInt(Number.MAX_SAFE_INTEGER)) && SUMMED_BASE,
    ].filter((state) => state !== false);
  },
  driver: vatDriver,
  check: (_history, observations, expected) => compare(observations, expected, VAT_LAW),
  calibrations: [
    {
      name: "three lines summed through a Number",
      law: VAT_LAW,
      history: { constructed: "three lines whose bases pass 2^53 cents" },
      corrupt: corruptAt("lines total", String(Number(9_007_199_254_740_993n))),
    },
  ],
});

// ---- Line price

interface TAlbaranLine {
  unitPrice: string | null;
  // The Línea of a Pedido de venta: not loaded, none, or one with its price
  sellOrderLine: { partPrice: string | null } | null | undefined;
  quantity: number;
}

interface TAlbaranes {
  deliveryNotes: Array<{ id: number; deliveryNoteLines: Array<TAlbaranLine> }>;
}

const getPrice = (deliveryNoteLine: TAlbaranLine): string | null => {
  if (deliveryNoteLine.unitPrice !== null && deliveryNoteLine.unitPrice !== "") return deliveryNoteLine.unitPrice;
  const partPrice = deliveryNoteLine.sellOrderLine ? deliveryNoteLine.sellOrderLine.partPrice : null;
  return partPrice;
};

const isUnpriced = (deliveryNoteLines: ReadonlyArray<TAlbaranLine>) =>
  deliveryNoteLines.some((deliveryNoteLine) => getPrice(deliveryNoteLine) === null);

// For each line its price and whether it has a total, then the unpriced Albaranes
function priceModel({ deliveryNotes }: TAlbaranes) {
  const lines = deliveryNotes.flatMap(({ id, deliveryNoteLines }) =>
    deliveryNoteLines.map((deliveryNoteLine, index) => {
      const price = getPrice(deliveryNoteLine);
      return [`Albarán ${id}, line ${index + 1}`, [price, price !== null]] as const;
    }),
  );
  const unpriced = deliveryNotes
    .filter(({ deliveryNoteLines }) => isUnpriced(deliveryNoteLines))
    .map(({ id }) => id)
    .sort((a, b) => a - b);
  return [...lines, ["unpriced Albaranes", unpriced] as const];
}

function priceDriver({ deliveryNotes }: TAlbaranes, observe: (checkpoint: string, value: unknown) => void) {
  for (const { id, deliveryNoteLines } of deliveryNotes) {
    deliveryNoteLines.forEach((deliveryNoteLine, index) => {
      observe(
        `Albarán ${id}, line ${index + 1}`,
        attempt(() => {
          const unitPrice = getDeliveryNoteLineUnitPrice(deliveryNoteLine);
          return [unitPrice, getLineTotalInCents({ quantity: deliveryNoteLine.quantity, unitPrice }) !== null];
        }),
      );
    });
  }
  observe(
    "unpriced Albaranes",
    attempt(() => getUnpricedDeliveryNoteIds(deliveryNotes).sort((a, b) => a - b)),
  );
}

const OWN_ZERO = 'an own price of "0" over the price of the Línea';
const FROM_SELL_ORDER_LINE = "the price of the Línea";
const NO_SELL_ORDER_LINE = "no price and no Línea";
const UNPRICED_SELL_ORDER_LINE = "no price and an unpriced Línea";
const PARTLY_UNPRICED = "an Albarán with priced and unpriced lines";
const EMPTY_DELIVERY_NOTE = "an Albarán with no lines";

function priceStates({ deliveryNotes }: TAlbaranes): Array<string> {
  const states = new Set<string>();
  for (const { deliveryNoteLines } of deliveryNotes) {
    if (deliveryNoteLines.length === 0) states.add(EMPTY_DELIVERY_NOTE);
    if (isUnpriced(deliveryNoteLines) && deliveryNoteLines.some((line) => getPrice(line) !== null)) {
      states.add(PARTLY_UNPRICED);
    }
    for (const { unitPrice, sellOrderLine } of deliveryNoteLines) {
      if (unitPrice === "0" && sellOrderLine?.partPrice === "12") states.add(OWN_ZERO);
      if (unitPrice === null && sellOrderLine && sellOrderLine.partPrice !== null) states.add(FROM_SELL_ORDER_LINE);
      if (unitPrice === null && !sellOrderLine) states.add(NO_SELL_ORDER_LINE);
      if (unitPrice === null && sellOrderLine && sellOrderLine.partPrice === null) {
        states.add(UNPRICED_SELL_ORDER_LINE);
      }
    }
  }
  return [...states];
}

const optionalPriceArbitrary = fc.option(fc.constantFrom("0", "0.00", "1.5", "-2.005", "12"), { freq: 2 });

const ownPriceArbitrary = fc.option(fc.constantFrom("", "0", "0.00", "1.5", "-2.005", "12"), { freq: 2 });

const albaranLineArbitrary: fc.Arbitrary<TAlbaranLine> = fc.record({
  unitPrice: ownPriceArbitrary,
  sellOrderLine: fc.oneof(fc.constantFrom(null, undefined), fc.record({ partPrice: optionalPriceArbitrary })),
  quantity: quantityArbitrary(1_000),
});

const albaranesArbitrary: fc.Arbitrary<TAlbaranes> = fc.record({
  deliveryNotes: fc.uniqueArray(
    fc.record({ id: fc.nat({ max: 200 }), deliveryNoteLines: fc.array(albaranLineArbitrary, { maxLength: 4 }) }),
    { maxLength: 5, selector: (deliveryNote) => deliveryNote.id },
  ),
});

const albaranLine = (unitPrice: string | null, sellOrderLine: TAlbaranLine["sellOrderLine"]): TAlbaranLine => ({
  unitPrice,
  sellOrderLine,
  quantity: 2,
});

oracleProperty({
  id: "money-line-price",
  law: {
    statement:
      "For every Albarán line, its price is its own if it has one, else the Línea's, else none; an Albarán is " +
      'unpriced exactly when one of its lines has none. An own price of "0" is a price.',
    authority:
      'src/lib/prices.ts: "A Línea from a Pedido de venta takes its price, so changing it also changes its Albaranes ' +
      'and Facturas. Unless the Línea has a price of its own: the one agreed when it was delivered". ' +
      APPROVAL,
    limits: "The order of the unpriced ids is not checked.",
  },
  owns: ["src/lib/prices.ts#getDeliveryNoteLineUnitPrice", "src/lib/prices.ts#getUnpricedDeliveryNoteIds"],
  histories: {
    arbitrary: albaranesArbitrary,
    states: [
      OWN_ZERO,
      FROM_SELL_ORDER_LINE,
      NO_SELL_ORDER_LINE,
      UNPRICED_SELL_ORDER_LINE,
      PARTLY_UNPRICED,
      EMPTY_DELIVERY_NOTE,
    ],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: 'own "0" over 12',
        enters: [OWN_ZERO],
        build: (): TAlbaranes => ({
          deliveryNotes: [{ id: 1, deliveryNoteLines: [albaranLine("0", { partPrice: "12" })] }],
        }),
      },
      {
        name: "every source of a price, and an empty Albarán",
        enters: [
          FROM_SELL_ORDER_LINE,
          NO_SELL_ORDER_LINE,
          UNPRICED_SELL_ORDER_LINE,
          PARTLY_UNPRICED,
          EMPTY_DELIVERY_NOTE,
        ],
        build: (): TAlbaranes => ({
          deliveryNotes: [
            { id: 2, deliveryNoteLines: [albaranLine(null, { partPrice: "12" }), albaranLine(null, null)] },
            { id: 1, deliveryNoteLines: [albaranLine(null, { partPrice: null }), albaranLine(null, undefined)] },
            { id: 3, deliveryNoteLines: [] },
          ],
        }),
      },
    ],
  },
  model: priceModel,
  reached: priceStates,
  driver: priceDriver,
  check: (_history, observations, expected) => compare(observations, expected, PRICE_LAW),
  calibrations: [
    {
      name: 'an own "0" taken for no price',
      law: PRICE_LAW,
      history: { constructed: 'own "0" over 12' },
      corrupt: corruptAt("Albarán 1, line 1", ["12", true]),
    },
  ],
});

// ---- Amounts written for people to read, and the same price

const CENTS_NEGATIVE = "a negative amount";
const CENTS_NONE = "no amount";
const CENTS_BEYOND_NUMBER = "an amount no number holds";
const SAME_VALUE = "two prices of equal value";
const DIFFERENT_VALUE = "two prices of different value";
const ONE_BLANK = "a price against no price";
const AMOUNT_LAW = "amount text";
const SAME_PRICE_LAW = "same price";
const M5_APPROVAL = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-16: the laws as stated.";

const typedPriceArbitrary = fc.option(
  fc.record({
    negative: fc.boolean(),
    units: fc.integer({ min: 0, max: 99_999_999 }),
    decimals: fc.array(digitArbitrary, { maxLength: 3 }),
  }),
  { nil: null, freq: 4 },
);

// Two prices as they are typed. A twin is the left one with trailing zeros, which keep its value
interface TPricePair {
  left: TPrice | null;
  right: TPrice | null;
  twin: boolean;
  zeros: number;
}

const pairOf = (left: TPrice | null, right: TPrice | null, twin = false, zeros = 0): TPricePair => ({
  left,
  right,
  twin,
  zeros,
});

const textOf = (price: TPrice | null) => (price === null ? null : writePrice(price));

// Trailing zeros after the digits, which keep the value
const withZeros = (text: string, zeros: number) => {
  if (zeros === 0) return text;
  return `${text.includes(".") ? text : `${text}.`}${"0".repeat(zeros)}`;
};

const pairTexts = ({ left, right, twin, zeros }: TPricePair): [string | null, string | null] => {
  const leftText = textOf(left);
  return [leftText, twin && leftText !== null ? withZeros(leftText, zeros) : textOf(right)];
};

// Compared exactly, as the digits over their powers of ten
function isSameValue(left: string | null, right: string | null): boolean {
  if (left === null || right === null) return left === right;
  const [leftDigits, leftUnit] = scaled(left);
  const [rightDigits, rightUnit] = scaled(right);
  return leftDigits * rightUnit === rightDigits * leftUnit;
}

function scaled(text: string): [bigint, bigint] {
  const [whole, fraction = ""] = text.split(".");
  return [BigInt(whole + fraction), 10n ** BigInt(fraction.length)];
}

const TEXT_SHAPE = /^-?\d+\.\d{2}$/;
const SHOWN_SHAPE = /^-?\d{1,3}(\.\d{3})*,\d{2}\s€$/;

interface TAmountView {
  text: string | null;
  shown: string;
}

// Each text reads back to the same cents, with a sign only when negative, and a null amount shows nothing
function holdsFor(amount: bigint | null, value: unknown): boolean {
  const { text, shown } = value as TAmountView;
  if (amount === null) return shown === "";
  const negative = amount < 0n;
  return (
    text !== null &&
    TEXT_SHAPE.test(text) &&
    text.startsWith("-") === negative &&
    BigInt(text.replace(".", "")) === amount &&
    SHOWN_SHAPE.test(shown) &&
    shown.startsWith("-") === negative &&
    BigInt(shown.replace(/\s€$/, "").replace(/\./g, "").replace(",", "")) === amount
  );
}

const amountArbitrary = fc.option(
  fc.oneof(
    { weight: 3, arbitrary: fc.bigInt({ min: -1000n, max: 1000n }) },
    { weight: 1, arbitrary: fc.bigInt({ min: -(10n ** 21n), max: 10n ** 21n }) },
  ),
  { nil: null, freq: 4 },
);

const amountStates = (amounts: Array<bigint | null>) => {
  const states = new Set<string>();
  for (const amount of amounts) {
    if (amount === null) states.add(CENTS_NONE);
    else if (amount < 0n) states.add(CENTS_NEGATIVE);
    if (amount !== null && (amount > 2n ** 53n || amount < -(2n ** 53n))) states.add(CENTS_BEYOND_NUMBER);
  }
  return [...states];
};

oracleProperty({
  id: "money-amount-text",
  law: {
    statement:
      "For every amount of cents, its text is a sign when negative, whole euros, a dot and exactly two digits, and reads " +
      "back to the same cents; its shown form is the same amount in the Spanish format with €, and no amount shows nothing.",
    authority: 'src/lib/prices.ts: "Amounts are added up as whole cents". ' + M5_APPROVAL,
    limits: "The shown form is checked for the thousands groups and the decimal comma, not for its spacing.",
  },
  owns: ["src/lib/prices.ts#centsToDecimal", "src/lib/prices.ts#formatCents"],
  histories: {
    arbitrary: fc.array(amountArbitrary, { minLength: 1, maxLength: 4 }),
    states: [CENTS_NEGATIVE, CENTS_NONE, CENTS_BEYOND_NUMBER],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      { name: "minus 5 cents", enters: [CENTS_NEGATIVE], build: () => [-5n] },
      { name: "no amount", enters: [CENTS_NONE], build: () => [null] },
      { name: "an amount of 21 digits", enters: [CENTS_BEYOND_NUMBER], build: () => [10n ** 20n + 1n] },
    ],
  },
  model: (amounts: Array<bigint | null>) => amounts.map((_amount, index) => [`amount ${index}`, true] as const),
  reached: amountStates,
  driver: (amounts: Array<bigint | null>, observe: (checkpoint: string, value: unknown) => void) => {
    amounts.forEach((amount, index) => {
      observe(`amount ${index}`, {
        text: amount === null ? null : attempt(() => centsToDecimal(amount)),
        shown: attempt(() => formatCents(amount)),
      } satisfies TAmountView);
    });
  },
  check: (amounts: Array<bigint | null>, observations, expected) => {
    for (const [index, [checkpoint, holds]] of expected.entries()) {
      const verdict = differs(checkpoint, AMOUNT_LAW, holdsFor(amounts[index], observations[index]?.value), holds);
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    {
      name: "minus sign dropped",
      law: AMOUNT_LAW,
      history: { constructed: "minus 5 cents" },
      corrupt: corruptAt("amount 0", { text: "5.00", shown: "-0,05 €" } satisfies TAmountView),
    },
  ],
});

oracleProperty({
  id: "money-same-price",
  law: {
    statement:
      "For every two prices, they are the same exactly when their values are equal, however many trailing zeros they " +
      "are written with; a price is the same as another only when both are blank or both hold a value.",
    authority:
      'src/lib/prices.ts: "Compared as numbers, as the same price can be typed with more trailing zeros". ' +
      M5_APPROVAL,
    limits:
      "Prices are generated up to 15 characters, the length priceSchema accepts. Beyond that, isSamePrice compares them as " +
      "floats, and 9007199254740993 is taken for 9007199254740992.",
  },
  owns: ["src/lib/prices.ts#isSamePrice"],
  histories: {
    arbitrary: fc.array(
      fc.record({
        left: typedPriceArbitrary,
        right: typedPriceArbitrary,
        twin: fc.boolean(),
        zeros: fc.nat({ max: 2 }),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    states: [SAME_VALUE, DIFFERENT_VALUE, ONE_BLANK],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: "1.5 and 1.500",
        enters: [SAME_VALUE],
        build: () => [pairOf({ negative: false, units: 1, decimals: [5] }, null, true, 2)],
      },
      {
        name: "-0 and 0",
        enters: [SAME_VALUE],
        build: () => [pairOf({ negative: true, units: 0, decimals: [] }, { negative: false, units: 0, decimals: [] })],
      },
      {
        name: "1.5 and 1.6",
        enters: [DIFFERENT_VALUE],
        build: () => [
          pairOf({ negative: false, units: 1, decimals: [5] }, { negative: false, units: 1, decimals: [6] }),
        ],
      },
      {
        name: "a blank against 0",
        enters: [ONE_BLANK],
        build: () => [pairOf(null, { negative: false, units: 0, decimals: [] })],
      },
    ],
  },
  model: (pairs: Array<TPricePair>) =>
    pairs.map((pair, index) => {
      const [left, right] = pairTexts(pair);
      return [`pair ${index}`, isSameValue(left, right)] as const;
    }),
  reached: (pairs: Array<TPricePair>) => {
    const states = new Set<string>();
    for (const pair of pairs) {
      const [left, right] = pairTexts(pair);
      if ((left === null) !== (right === null)) states.add(ONE_BLANK);
      else if (left !== null && right !== null) states.add(isSameValue(left, right) ? SAME_VALUE : DIFFERENT_VALUE);
    }
    return [...states];
  },
  driver: (pairs: Array<TPricePair>, observe: (checkpoint: string, value: unknown) => void) => {
    pairs.forEach((pair, index) => {
      const [left, right] = pairTexts(pair);
      observe(
        `pair ${index}`,
        attempt(() => isSamePrice(left, right)),
      );
    });
  },
  check: (_history, observations, expected) => compare(observations, expected, SAME_PRICE_LAW),
  calibrations: [
    {
      name: "equal prices told apart",
      law: SAME_PRICE_LAW,
      history: { constructed: "1.5 and 1.500" },
      corrupt: corruptAt("pair 0", false),
    },
  ],
});
