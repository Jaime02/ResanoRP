/*
This oracle owns which Máquinas can make a part of a given width: what
`isMachineCompatible(machine, getNumericPartWidth(width))` returns, both in src/lib/machine.ts.

```ts
const machine = { minDiameter: 10, maxDiameter: 20 };
isMachineCompatible(machine, getNumericPartWidth("20")) // → true: the bounds are inside
isMachineCompatible(machine, getNumericPartWidth("20.5")) // → false
isMachineCompatible(machine, getNumericPartWidth("abc")) // → true: no numeric width rules out none
isMachineCompatible(machine, getNumericPartWidth("")) // → true: an empty width is no numeric width
```

A part's width is free text. Read as a number it can rule a Máquina out; anything else must not. An empty or blank
text is the trap: JavaScript's `Number` reads it as 0, which is below every minimum diameter.

Within its bounds: for every Máquina and numeric part width, it is compatible exactly when the width is neither below
its minimum diameter nor above its maximum one, where a missing bound limits nothing. None ruled out: for every width
that holds no number, every Máquina is compatible, "parts without a numeric width can't rule out any machine"
(src/lib/machine.ts). A break hides the Máquinas that can make a part, or offers ones that can not. Decision by Jaime
Resano (GitHub Jaime02), 2026-12-13: these laws.

The model reads the width from the tenths the text is written from. The blank widths have their own property, so that
their verdict stands apart from the other texts'.

A width written with a decimal comma, "12,5", is no number, so it rules out no Máquina (decided by Jaime Resano (GitHub
Jaime02), 2026-12-21: the existing behavior).

Limits: whether "12 mm" is a numeric width is open: it may rule out none or be read as its number. Widths in other notations ("1e3", "0x10", "Infinity") are not generated.
*/
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";

import { getNumericPartWidth, isMachineCompatible } from "@/lib/machine";

const WITHIN_LAW = "within its bounds";
const NONE_LAW = "none ruled out";
const DECISION = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13.";
const COMMENT =
  'src/lib/machine.ts: "The width is free text, parts without a numeric width can\'t rule out any machine"';

interface TMachine {
  minDiameter: number | null;
  maxDiameter: number | null;
}

const diameter = fc.option(fc.integer({ min: 1, max: 30 }), { nil: null });
const machineArbitrary: fc.Arbitrary<TMachine> = fc.record({ minDiameter: diameter, maxDiameter: diameter });

const isWithin = ({ minDiameter, maxDiameter }: TMachine, width: number) =>
  (minDiameter === null || width >= minDiameter) && (maxDiameter === null || width <= maxDiameter);

const observeCompatible = (
  machine: TMachine,
  width: string | null | undefined,
  observe: (checkpoint: string, value: unknown) => void,
) => {
  // A throw is an observation too, so that the laws judge it
  try {
    observe("compatible", isMachineCompatible({ ...machine }, getNumericPartWidth(width)));
  } catch (error) {
    observe("compatible", `threw ${String(error)}`);
  }
};

const flip = <TObservation extends { value: unknown }>(trace: ReadonlyArray<TObservation>) =>
  trace.map((observation) => ({ ...observation, value: observation.value !== true }));

// ---- Within its bounds

interface TNumericHistory {
  machine: TMachine;
  // The width in tenths, so 125 is 12.5 and -25 is -2.5
  tenths: number;
  isPadded: boolean;
}

const getText = ({ tenths, isPadded }: TNumericHistory) => {
  const text = String(tenths / 10);
  return isPadded ? ` ${text} ` : text;
};

const numeric = (minDiameter: number | null, maxDiameter: number | null, tenths: number) => {
  return (): TNumericHistory => ({ machine: { minDiameter, maxDiameter }, tenths, isPadded: false });
};

oracleProperty({
  id: "machine-compatibility-within-bounds",
  law: {
    statement:
      "For every Máquina and numeric part width, it is compatible exactly when the width is neither below its minimum " +
      "diameter nor above its maximum one, where a missing bound limits nothing.",
    authority: `${COMMENT}. ${DECISION}`,
    limits:
      "Widths are plain decimal texts with at most one decimal, from -10 to 60, with or without spaces around them.",
  },
  owns: ["src/lib/machine.ts#getNumericPartWidth", "src/lib/machine.ts#isMachineCompatible"],
  histories: {
    arbitrary: fc.record({
      machine: machineArbitrary,
      tenths: fc.integer({ min: -100, max: 600 }),
      isPadded: fc.boolean(),
    }),
    states: ["at the minimum", "at the maximum", "below the minimum", "above the maximum", "no bounds"],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      { name: "20 of 10 to 20", enters: ["at the maximum"], build: numeric(10, 20, 200) },
      { name: "10 of 10 to 20", enters: ["at the minimum"], build: numeric(10, 20, 100) },
      { name: "9.9 of 10 to 20", enters: ["below the minimum"], build: numeric(10, 20, 99) },
      { name: "20.5 of 10 to 20", enters: ["above the maximum"], build: numeric(10, 20, 205) },
      { name: "5 with no bounds", enters: ["no bounds"], build: numeric(null, null, 50) },
    ],
  },
  model: ({ machine, tenths }: TNumericHistory) => isWithin(machine, tenths / 10),
  reached: ({ machine: { minDiameter, maxDiameter }, tenths }) => {
    const width = tenths / 10;
    const states: Array<string> = [];
    if (width === minDiameter) states.push("at the minimum");
    if (width === maxDiameter) states.push("at the maximum");
    if (minDiameter !== null && width < minDiameter) states.push("below the minimum");
    if (maxDiameter !== null && width > maxDiameter) states.push("above the maximum");
    if (minDiameter === null && maxDiameter === null) states.push("no bounds");
    return states;
  },
  driver: (history, observe) => observeCompatible(history.machine, getText(history), observe),
  check: (_history, [{ value }], expected) => differs("compatible", WITHIN_LAW, value, expected) ?? pass,
  calibrations: [
    { name: "the maximum left out", law: WITHIN_LAW, history: { constructed: "20 of 10 to 20" }, corrupt: flip },
  ],
});

// ---- None ruled out

// Texts that hold a number but are not one: the number they may be read as
const BORDERLINE_WIDTHS: Partial<Record<string, number>> = { "12 mm": 12 };

interface TTextHistory {
  machine: TMachine;
  width: string | null | undefined;
}

const text = (width: string | null | undefined, minDiameter: number | null, maxDiameter: number | null) => {
  return (): TTextHistory => ({ machine: { minDiameter, maxDiameter }, width });
};

// Every answer the law allows: compatible, or for a borderline text also what its number would give
const allowed = ({ machine, width }: TTextHistory) => {
  const number = BORDERLINE_WIDTHS[width ?? ""];
  return number === undefined ? [true] : [true, isWithin(machine, number)];
};

const checkAllowed = (
  _history: TTextHistory,
  [{ value }]: ReadonlyArray<{ value: unknown }>,
  expected: Array<boolean>,
) =>
  differs("compatible", NONE_LAW, expected.includes(value as boolean), true, "a width without a number rules out") ??
  pass;

const textDriver = (history: TTextHistory, observe: (checkpoint: string, value: unknown) => void) =>
  observeCompatible(history.machine, history.width, observe);

const NONE_STATEMENT = "every Máquina is compatible.";

oracleProperty({
  id: "machine-compatibility-no-number",
  law: {
    statement:
      `For every Máquina and every missing width or non-blank text that is not a number, a decimal comma such as ` +
      `"12,5" included, ${NONE_STATEMENT}`,
    authority: `${COMMENT}. ${DECISION} "12,5" is no number: decision by Jaime Resano (GitHub Jaime02), 2026-12-21.`,
    limits: '"12 mm" may also be read as its number.',
  },
  owns: ["src/lib/machine.ts#getNumericPartWidth", "src/lib/machine.ts#isMachineCompatible"],
  histories: {
    arbitrary: fc.record({
      machine: machineArbitrary,
      width: fc.constantFrom<string | null | undefined>(null, undefined, "abc", "M", "Ø", "-", ".", "12,5", "12 mm"),
    }),
    states: ["no width", "a text", "a text holding a number"],
    runs: 50,
    fixedSeeds: [20261212],
    constructed: [
      { name: "no width", enters: ["no width"], build: text(null, 10, 20) },
      { name: "an absent width", enters: ["no width"], build: text(undefined, 10, 20) },
      { name: "letters", enters: ["a text"], build: text("abc", 10, 20) },
      { name: "a comma", enters: ["a text"], build: text("12,5", 13, 20) },
      { name: "a unit", enters: ["a text holding a number"], build: text("12 mm", 13, 20) },
    ],
  },
  model: allowed,
  reached: ({ width }) => {
    if (width === null || width === undefined) return ["no width"];
    return [width in BORDERLINE_WIDTHS ? "a text holding a number" : "a text"];
  },
  driver: textDriver,
  check: checkAllowed,
  calibrations: [{ name: "letters ruling out", law: NONE_LAW, history: { constructed: "letters" }, corrupt: flip }],
});

oracleProperty({
  id: "machine-compatibility-blank",
  law: {
    statement: `For every Máquina and every empty or blank width, ${NONE_STATEMENT}`,
    authority: `${COMMENT}. ${DECISION}`,
    limits: "The part form saves an empty width as none, so only imported or API data holds a blank one.",
  },
  owns: ["src/lib/machine.ts#getNumericPartWidth", "src/lib/machine.ts#isMachineCompatible"],
  histories: {
    arbitrary: fc.record({
      machine: machineArbitrary,
      width: fc.constantFrom<string | null | undefined>("", " ", "\t"),
    }),
    states: ["a minimum diameter", "no minimum diameter"],
    runs: 50,
    fixedSeeds: [20261212],
    constructed: [
      { name: "an empty width with no bounds", enters: ["no minimum diameter"], build: text("", null, null) },
      { name: "an empty width and a minimum", enters: ["a minimum diameter"], build: text("", 10, 20) },
    ],
  },
  model: allowed,
  reached: ({ machine }) => [machine.minDiameter === null ? "no minimum diameter" : "a minimum diameter"],
  driver: textDriver,
  check: checkAllowed,
  calibrations: [
    {
      name: "a Máquina without bounds ruled out",
      law: NONE_LAW,
      history: { constructed: "an empty width with no bounds" },
      corrupt: flip,
    },
  ],
});
