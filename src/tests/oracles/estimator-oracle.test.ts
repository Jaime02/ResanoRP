/*
This oracle owns the price estimate of a part: the material, production and other costs and the base price that
`getEstimation(values, material, quantity)` returns, with `getEstimatorCalculatedMaterialCost`, both in
src/lib/part-price-estimator.ts.

```ts
getEstimation(values, material, 10).basePrice // → materialCost + productionCost + othersCost
getEstimation(values, undefined, 10) // → materialCost null and basePrice null, when no material cost is typed
getEstimation({ ...values, coatingCost: "9".repeat(15) }, material, 10).basePrice // → a finite number
getEstimation({ ...values, partLength: "1" + "0".repeat(14) }, material, 10).basePrice // → a finite number
getEstimation({ ...values, unexpectedPercentage: "100" }, material, 10).basePrice // → null
```

The schema takes decimal texts of at most `MAX_DECIMAL_LENGTH` characters, which keep every product of the estimate's
fields inside the range of a number. Without that cap, `Number` turns a long enough text into Infinity.

Adds up: for every estimate with the inputs the schema accepts, the base price is material plus production plus others,
or missing when the material cost is. A break shows and saves a sale price that is not what its rows add up to.
Decision by Jaime Resano (GitHub Jaime02), 2026-12-13: this law. The meaning of each term is that of
src/tests/e2e/part-price-estimator-lib.test.ts: the material cost is the typed one, else the weight times the price per
kilo divided by the usable share; production is the setup spread over the quantity plus the machining, divided by the
complement of the contingency and raised by the transport; a shape is told by its name, ignoring accents and case.

Finite: for every estimate with a long text of any length and sign the schema accepts, a typed cost or percentage, a
part length, or two costs, every amount is finite. The two finite properties below judge these cases apart.

No price without contingency left: from 100 % of contingency on, there is no production cost or base price, while the
material and other costs stay. The form shows the estimate while it is typed, before the schema refuses the value.

The model computes the three terms from the history's numbers; the shape of each name is written beside it. The driver
also asks the form's schema, so that no history leaves its domain.

Limits: values the schema refuses are not run, such as a missing part length or quantity while the form is being typed,
or a percentage above 99, but for a contingency of 100 % or more. Negative percentages, lengths and costs are accepted by the schema and by this law. The
saved, rounded price (`roundPrice`) is not owned, and `getEstimation` called directly with a longer text can still return
Infinity.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Verdict } from "@tanstack/oracles";
import fc from "fast-check";

import { getEstimation, getEstimatorCalculatedMaterialCost } from "@/lib/part-price-estimator";
import type { EstimatorMaterial, EstimatorValues } from "@/lib/part-price-estimator";
import { MAX_DECIMAL_LENGTH } from "@/schemas";
import { partPriceEstimationFormSchema } from "@/schemas/part-price-estimator";

const ADDS_UP_LAW = "adds up";
const FINITE_LAW = "finite";
const AUTHORITY = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13.";

const SHAPES = {
  "ID-1 Redondo": "round",
  REDÓNDO: "round",
  Circular: "round",
  "ID-2 Hexagonal": "hexagon",
  Héxágono: "hexagon",
  "ID-4 Cuadrado": "square",
  cuádrado: "square",
  "ID-5 Otro": null,
  Tubo: null,
} as const;
type TShape = keyof typeof SHAPES;

interface TMaterialHistory {
  shape: TShape | null;
  // Tenths, as the width text has one decimal
  width: number;
  // Thousandths; "" and null are the two ways it can be missing
  density: number | "" | null;
  price: number | "" | null;
}

interface THistory {
  quantity: number;
  partsPerHour: number;
  machinePricePerHour: number;
  machineSetupTimeMinutes: number;
  // Hundredths
  partLength: number;
  wastePercentage: number;
  unexpectedPercentage: number | null;
  transportPercentage: number | null;
  // Thousandths, or "" for an emptied field
  materialCost: number | "" | null;
  coatingCost: number | "" | null;
  secondOperationCost: number | "" | null;
  otherCost: number | "" | null;
  material: TMaterialHistory | null;
}

const positive = fc.integer({ min: 1, max: 100_000 });
const thousandths = fc.oneof(fc.constant(null), fc.constant("" as const), fc.integer({ min: -1000, max: 1_000_000 }));
const percentage = fc.integer({ min: -20_000, max: 9900 });

const materialArbitrary: fc.Arbitrary<TMaterialHistory> = fc.record({
  shape: fc.option(fc.constantFrom(...(Object.keys(SHAPES) as Array<TShape>)), { nil: null }),
  width: fc.integer({ min: -100, max: 1000 }),
  density: thousandths,
  price: thousandths,
});

const historyArbitrary: fc.Arbitrary<THistory> = fc.record({
  quantity: positive,
  partsPerHour: positive,
  machinePricePerHour: positive,
  machineSetupTimeMinutes: positive,
  partLength: fc.integer({ min: -100, max: 1_000_000 }),
  wastePercentage: percentage,
  unexpectedPercentage: fc.option(percentage, { nil: null }),
  transportPercentage: fc.option(percentage, { nil: null }),
  materialCost: thousandths,
  coatingCost: thousandths,
  secondOperationCost: thousandths,
  otherCost: thousandths,
  material: fc.option(materialArbitrary, { nil: null }),
});

const toPrice = (value: number | "" | null) => (typeof value === "number" ? (value / 1000).toFixed(3) : value);
const toDecimal = (value: number | null) => (value === null ? null : (value / 100).toFixed(2));
const toAmount = (value: number | "" | null) => (typeof value === "number" ? value / 1000 : null);

const getValues = (history: THistory): EstimatorValues => ({
  coatingCost: toPrice(history.coatingCost),
  machinePricePerHour: history.machinePricePerHour,
  machineSetupTimeMinutes: history.machineSetupTimeMinutes,
  materialCost: toPrice(history.materialCost),
  partLength: toDecimal(history.partLength),
  partsPerHour: history.partsPerHour,
  otherCost: toPrice(history.otherCost),
  secondOperationCost: toPrice(history.secondOperationCost),
  transportPercentage: toDecimal(history.transportPercentage),
  unexpectedPercentage: toDecimal(history.unexpectedPercentage),
  wastePercentage: toDecimal(history.wastePercentage),
});

const getMaterial = ({ material }: THistory): EstimatorMaterial | undefined =>
  material === null
    ? undefined
    : {
        width: String(material.width / 10),
        shape: material.shape === null ? null : { name: material.shape },
        rawMaterial: { density: toPrice(material.density), price: toPrice(material.price) },
      };

const AREA = {
  round: (width: number) => (Math.PI * width * width) / 4,
  hexagon: (width: number) => (Math.sqrt(3) / 2) * width * width,
  square: (width: number) => width * width,
};

// The weight of the part, plus what is wasted, at the price per kilo; mm³ times g/cm³ is a millionth of a kilo
function getCalculatedMaterialCost({ material, partLength, wastePercentage }: THistory): number | null {
  const shape = material === null || material.shape === null ? null : SHAPES[material.shape];
  const density = toAmount(material?.density ?? null);
  const price = toAmount(material?.price ?? null);
  if (material === null || shape === null || density === null || price === null) return null;
  const kilos = (AREA[shape](material.width / 10) * (partLength / 100) * density) / 1_000_000;
  return (kilos / (1 - wastePercentage / 10_000)) * price;
}

function model(history: THistory) {
  const calculatedMaterialCost = getCalculatedMaterialCost(history);
  const materialCost = toAmount(history.materialCost) ?? calculatedMaterialCost;
  const setupPerPart = ((history.machineSetupTimeMinutes / 60) * history.machinePricePerHour) / history.quantity;
  const machiningPerPart = history.machinePricePerHour / history.partsPerHour;
  const productionCost =
    ((setupPerPart + machiningPerPart) / (1 - (history.unexpectedPercentage ?? 0) / 10_000)) *
    (1 + (history.transportPercentage ?? 0) / 10_000);
  const othersCost =
    (toAmount(history.coatingCost) ?? 0) +
    (toAmount(history.secondOperationCost) ?? 0) +
    (toAmount(history.otherCost) ?? 0);
  return {
    calculatedMaterialCost,
    materialCost,
    productionCost,
    othersCost,
    basePrice: materialCost === null ? null : materialCost + productionCost + othersCost,
  };
}

interface TObservedEstimate {
  isAccepted: boolean;
  calculatedMaterialCost: number | null;
  materialCost: number | null;
  productionCost: number | null;
  othersCost: number;
  basePrice: number | null;
}

// The same amount but for the rounding of floating point sums and products
const isSameAmount = (actual: number | null, expected: number | null) =>
  actual === null || expected === null
    ? actual === expected
    : Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));

// What production throws is an observation, which every check rejects
function attempt<T>(run: () => T): T | string {
  try {
    return run();
  } catch (error) {
    return `error: ${String(error)}`;
  }
}

const observeEstimate = (
  values: EstimatorValues,
  material: EstimatorMaterial | undefined,
  quantity: number,
): TObservedEstimate => ({
  isAccepted: partPriceEstimationFormSchema.safeParse({
    ...values,
    clientId: null,
    materialId: null,
    partId: 1,
    partPriceId: null,
    quantity,
  }).success,
  calculatedMaterialCost: getEstimatorCalculatedMaterialCost(values, material),
  ...getEstimation(values, material, quantity),
});

const BASE: THistory = {
  quantity: 10,
  partsPerHour: 60,
  machinePricePerHour: 60,
  machineSetupTimeMinutes: 60,
  partLength: 1000,
  wastePercentage: 2000,
  unexpectedPercentage: 5000,
  transportPercentage: 1000,
  materialCost: null,
  coatingCost: 100,
  secondOperationCost: 200,
  otherCost: 300,
  material: { shape: "ID-1 Redondo", width: 100, density: 8000, price: 2000 },
};

const based = (overrides: Partial<THistory>) => (): THistory => ({ ...BASE, ...overrides });
const onShape = (shape: TShape) => based({ material: { ...BASE.material!, shape } });

const ROUND = "a round bar, its cost calculated";

oracleProperty({
  id: "estimator-adds-up",
  law: {
    statement:
      "For every estimate with the inputs the schema accepts, the base price is material plus production plus others, " +
      "each with its documented meaning, and is missing exactly when there is no material cost.",
    authority:
      'src/tests/e2e/part-price-estimator-lib.test.ts: "getMaterialCostPerPart is weight times price per kilo, ' +
      'divided by the usable share", "It divides by the complement of the unexpected percentage and multiplies by the ' +
      'transport percentage", "The manual material cost is preferred over the calculated one", "There is no base ' +
      `price without a material cost". ${AUTHORITY}`,
    limits:
      "Amounts of ordinary size, widths from -10 to 100 with one decimal. An empty width is not generated: it reads as " +
      "0, so it gives a material cost of 0 instead of none. Values the schema refuses are not run.",
  },
  owns: [
    "src/lib/part-price-estimator.ts#getEstimation",
    "src/lib/part-price-estimator.ts#getEstimatorCalculatedMaterialCost",
  ],
  histories: {
    arbitrary: historyArbitrary,
    states: [
      "a calculated material cost",
      "a typed material cost",
      "no material cost",
      "an emptied cost field",
      "no percentages",
    ],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      { name: ROUND, enters: ["a calculated material cost"], build: based({}) },
      { name: "an accented round shape", enters: ["a calculated material cost"], build: onShape("REDÓNDO") },
      { name: "a circular bar", enters: ["a calculated material cost"], build: onShape("Circular") },
      { name: "a hexagonal bar", enters: ["a calculated material cost"], build: onShape("ID-2 Hexagonal") },
      { name: "an accented hexagonal shape", enters: ["a calculated material cost"], build: onShape("Héxágono") },
      { name: "a square bar", enters: ["a calculated material cost"], build: onShape("ID-4 Cuadrado") },
      { name: "an accented square shape", enters: ["a calculated material cost"], build: onShape("cuádrado") },
      { name: "a shape without a formula", enters: ["no material cost"], build: onShape("ID-5 Otro") },
      { name: "a typed material cost", enters: ["a typed material cost"], build: based({ materialCost: 1000 }) },
      {
        name: "emptied cost fields",
        enters: ["an emptied cost field"],
        build: based({ materialCost: "", coatingCost: "", secondOperationCost: null, otherCost: "" }),
      },
      {
        name: "no percentages",
        enters: ["no percentages"],
        build: based({ unexpectedPercentage: null, transportPercentage: null }),
      },
      { name: "no material", enters: ["no material cost"], build: based({ material: null }) },
      {
        name: "no shape",
        enters: ["no material cost"],
        build: based({ material: { ...BASE.material!, shape: null } }),
      },
      {
        name: "no density",
        enters: ["no material cost"],
        build: based({ material: { ...BASE.material!, density: null } }),
      },
      {
        name: "an empty density",
        enters: ["no material cost"],
        build: based({ material: { ...BASE.material!, density: "" } }),
      },
      {
        name: "no price per kilo",
        enters: ["no material cost"],
        build: based({ material: { ...BASE.material!, price: null } }),
      },
    ],
  },
  model,
  reached: (history, _trace, expected) => {
    const states: Array<string> = [];
    if (expected.materialCost === null) states.push("no material cost");
    else states.push(typeof history.materialCost === "number" ? "a typed material cost" : "a calculated material cost");
    if ([history.materialCost, history.coatingCost, history.secondOperationCost, history.otherCost].includes("")) {
      states.push("an emptied cost field");
    }
    if (history.unexpectedPercentage === null && history.transportPercentage === null) states.push("no percentages");
    return states;
  },
  driver: (history, observe) =>
    observe(
      "estimate",
      attempt(() => observeEstimate(getValues(history), getMaterial(history), history.quantity)),
    ),
  check: (_history, [{ value }], expected): Verdict => {
    if (typeof value === "string") return violation("estimate", value, ADDS_UP_LAW);
    const { isAccepted, ...estimate } = value as TObservedEstimate;
    const accepted = differs("estimate", ADDS_UP_LAW, isAccepted, true, "the history is outside the schema");
    if (accepted) return accepted;
    const wrong = (Object.keys(expected) as Array<keyof typeof expected>).find(
      (amount) => !isSameAmount(estimate[amount], expected[amount]),
    );
    return wrong === undefined
      ? pass
      : violation("estimate", `${wrong} is not what the terms give`, ADDS_UP_LAW, {
          actual: estimate,
          expected,
        });
  },
  calibrations: [
    {
      name: "others left out of the base price",
      law: ADDS_UP_LAW,
      history: { constructed: ROUND },
      corrupt: (trace) =>
        trace.map((observation) => {
          const estimate = observation.value as TObservedEstimate;
          return { ...observation, value: { ...estimate, basePrice: estimate.basePrice! - estimate.othersCost } };
        }),
    },
  ],
});

// ---- No price without contingency left

interface TOverHistory {
  base: THistory;
  // Hundredths
  unexpected: number;
}

const OVER_LAW = "estimator-no-price-without-contingency-left";
const withContingency = ({ base, unexpected }: TOverHistory): THistory => ({
  ...base,
  unexpectedPercentage: unexpected,
});

oracleProperty({
  id: OVER_LAW,
  law: {
    statement:
      "For every estimate whose contingency is 100 % or more, there is no production cost or base price, and the " +
      "material and other costs stay.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-15: the price stays empty.",
    limits: "Contingencies up to 10000 %, with two decimals.",
  },
  owns: ["src/lib/part-price-estimator.ts#getEstimation"],
  histories: {
    arbitrary: fc.record({ base: historyArbitrary, unexpected: fc.integer({ min: 10_000, max: 1_000_000 }) }),
    states: ["all of it", "more than all of it"],
    runs: 50,
    fixedSeeds: [20261212],
    constructed: [
      { name: "100 %", enters: ["all of it"], build: (): TOverHistory => ({ base: BASE, unexpected: 10_000 }) },
      {
        name: "150 %",
        enters: ["more than all of it"],
        build: (): TOverHistory => ({ base: BASE, unexpected: 15_000 }),
      },
    ],
  },
  model: (history: TOverHistory) => ({ ...model(withContingency(history)), productionCost: null, basePrice: null }),
  reached: ({ unexpected }) => [unexpected === 10_000 ? "all of it" : "more than all of it"],
  driver: (history: TOverHistory, observe: (checkpoint: string, value: unknown) => void) =>
    observe(
      "estimate",
      attempt(() =>
        observeEstimate(getValues(withContingency(history)), getMaterial(history.base), history.base.quantity),
      ),
    ),
  check: (_history, [{ value }], expected): Verdict => {
    if (typeof value === "string") return violation("estimate", value, OVER_LAW);
    const { isAccepted: _isAccepted, ...estimate } = value as TObservedEstimate;
    const wrong = (Object.keys(expected) as Array<keyof typeof expected>).find(
      (amount) => !isSameAmount(estimate[amount], expected[amount]),
    );
    return wrong === undefined
      ? pass
      : violation("estimate", `${wrong} is not what is left without contingency`, OVER_LAW, {
          actual: estimate,
          expected,
        });
  },
  calibrations: [
    {
      name: "a price shown",
      law: OVER_LAW,
      history: { constructed: "100 %" },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: { ...(observation.value as TObservedEstimate), basePrice: 1 },
        })),
    },
  ],
});

// ---- Finite

// The fields that take a decimal text of any length
const COST_FIELDS = ["materialCost", "coatingCost", "secondOperationCost", "otherCost"] as const;
const PERCENTAGE_FIELDS = ["wastePercentage", "unexpectedPercentage", "transportPercentage"] as const;

type TLongField = (typeof COST_FIELDS)[number] | (typeof PERCENTAGE_FIELDS)[number] | "partLength";

interface TLongHistory {
  field: TLongField;
  // The cost that is as long as the field, when two costs are long
  secondField?: (typeof COST_FIELDS)[number];
  // The digits of the text, most significant first
  digits: ReadonlyArray<number>;
  isNegative: boolean;
}

// A percentage is negative: a positive one above 99 is refused, and a shorter one is ordinary
const getLongText = (field: TLongField, { digits, isNegative }: TLongHistory) =>
  `${isNegative || (PERCENTAGE_FIELDS as ReadonlyArray<string>).includes(field) ? "-" : ""}${digits.join("")}`;

const getLongValues = (history: TLongHistory): EstimatorValues => ({
  ...getValues(BASE),
  [history.field]: getLongText(history.field, history),
  ...(history.secondField === undefined ? {} : { [history.secondField]: getLongText(history.secondField, history) }),
});

const driveLong = (history: TLongHistory, observe: (checkpoint: string, value: unknown) => void) =>
  observe(
    "estimate",
    attempt(() => observeEstimate(getLongValues(history), getMaterial(BASE), BASE.quantity)),
  );

const checkFinite = (_history: TLongHistory, [{ value }]: ReadonlyArray<{ value: unknown }>): Verdict => {
  if (typeof value === "string") return violation("estimate", value, FINITE_LAW);
  const { isAccepted, ...amounts } = value as TObservedEstimate;
  const accepted = differs("estimate", FINITE_LAW, isAccepted, true, "the history is outside the schema");
  if (accepted) return accepted;
  return Object.values(amounts).every((amount) => amount === null || Number.isFinite(amount))
    ? pass
    : violation("estimate", "an amount of the estimate is not a finite number", FINITE_LAW, {
        actual: amounts,
        expected: "finite amounts",
      });
};

const toInfinity = (trace: ReadonlyArray<{ checkpoint: string; value: unknown }>) =>
  trace.map((observation) => ({
    ...observation,
    value: { ...(observation.value as TObservedEstimate), basePrice: Infinity },
  }));

const MAX_DIGITS = MAX_DECIMAL_LENGTH - 1;

const digitsOf = (maxLength: number) => fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 1, maxLength });

const nines = (count: number) => Array<number>(count).fill(9);

const typedLongArbitrary: fc.Arbitrary<TLongHistory> = fc.oneof(
  fc.record({
    field: fc.constantFrom(...COST_FIELDS),
    digits: digitsOf(MAX_DECIMAL_LENGTH),
    isNegative: fc.constant(false),
  }),
  fc.record({
    field: fc.constantFrom(...COST_FIELDS, ...PERCENTAGE_FIELDS),
    digits: digitsOf(MAX_DIGITS),
    isNegative: fc.boolean(),
  }),
);

const partsAndCostsArbitrary: fc.Arbitrary<TLongHistory> = fc.oneof(
  fc.record({
    field: fc.constant("partLength" as const),
    digits: digitsOf(MAX_DECIMAL_LENGTH),
    isNegative: fc.constant(false),
  }),
  fc.record({
    field: fc.constant("partLength" as const),
    digits: digitsOf(MAX_DIGITS),
    isNegative: fc.constant(true),
  }),
  fc.record({
    field: fc.constantFrom(...COST_FIELDS),
    secondField: fc.constantFrom(...COST_FIELDS),
    digits: digitsOf(MAX_DECIMAL_LENGTH),
    isNegative: fc.constant(false),
  }),
  fc.record({
    field: fc.constantFrom(...COST_FIELDS),
    secondField: fc.constantFrom(...COST_FIELDS),
    digits: digitsOf(MAX_DIGITS),
    isNegative: fc.constant(true),
  }),
);

oracleProperty({
  id: "estimator-finite-typed",
  law: {
    statement:
      "For every estimate whose typed cost or percentage is a number text of any length and sign the schema accepts, " +
      "with its other fields of ordinary length, every amount is finite.",
    authority: AUTHORITY,
    limits:
      "One long field at a time; a part length and two costs are the next property's. The only long percentages the " +
      "schema accepts are negative, and they are generated so.",
  },
  owns: [
    "src/lib/part-price-estimator.ts#getEstimation",
    "src/lib/part-price-estimator.ts#getEstimatorCalculatedMaterialCost",
  ],
  histories: {
    arbitrary: typedLongArbitrary,
    states: ["at the length cap"],
    runs: 50,
    fixedSeeds: [20261212],
    constructed: [
      ...COST_FIELDS.map((field) => ({
        name: `${field} of ${MAX_DECIMAL_LENGTH} digits`,
        enters: ["at the length cap"],
        build: (): TLongHistory => ({ field, digits: nines(MAX_DECIMAL_LENGTH), isNegative: false }),
      })),
      ...PERCENTAGE_FIELDS.map((field) => ({
        name: `${field} of ${MAX_DIGITS} digits`,
        enters: ["at the length cap"],
        build: (): TLongHistory => ({ field, digits: nines(MAX_DIGITS), isNegative: false }),
      })),
      {
        name: `coatingCost of -${MAX_DIGITS} digits`,
        enters: ["at the length cap"],
        build: (): TLongHistory => ({ field: "coatingCost", digits: nines(MAX_DIGITS), isNegative: true }),
      },
    ],
  },
  model: () => null,
  reached: (history) => (getLongText(history.field, history).length >= MAX_DECIMAL_LENGTH ? ["at the length cap"] : []),
  driver: driveLong,
  check: checkFinite,
  calibrations: [
    {
      name: "an infinite base price",
      law: FINITE_LAW,
      history: { constructed: `coatingCost of ${MAX_DECIMAL_LENGTH} digits` },
      corrupt: toInfinity,
    },
  ],
});

oracleProperty({
  id: "estimator-finite-combined",
  law: {
    statement:
      "For every estimate whose part length, or whose two costs, are number texts of any length and sign the schema " +
      "accepts, with its other fields of ordinary length, every amount is finite.",
    authority: AUTHORITY,
    limits:
      "Each estimate has a long part length, or two long costs, and no other long field. Two costs of one field count " +
      "as one long cost.",
  },
  owns: [
    "src/lib/part-price-estimator.ts#getEstimation",
    "src/lib/part-price-estimator.ts#getEstimatorCalculatedMaterialCost",
  ],
  histories: {
    arbitrary: partsAndCostsArbitrary,
    states: ["a long part length", "two long costs"],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: `a part length of ${MAX_DECIMAL_LENGTH} digits`,
        enters: ["a long part length"],
        build: (): TLongHistory => ({ field: "partLength", digits: nines(MAX_DECIMAL_LENGTH), isNegative: false }),
      },
      {
        name: `a part length of -${MAX_DIGITS} digits`,
        enters: ["a long part length"],
        build: (): TLongHistory => ({ field: "partLength", digits: nines(MAX_DIGITS), isNegative: true }),
      },
      {
        name: `two costs of ${MAX_DECIMAL_LENGTH} digits`,
        enters: ["two long costs"],
        build: (): TLongHistory => ({
          field: "coatingCost",
          secondField: "otherCost",
          digits: nines(MAX_DECIMAL_LENGTH),
          isNegative: false,
        }),
      },
    ],
  },
  model: () => null,
  reached: ({ field, secondField }) =>
    field === "partLength" ? ["a long part length"] : secondField === field ? [] : ["two long costs"],
  driver: driveLong,
  check: checkFinite,
  calibrations: [
    {
      name: "an infinite base price",
      law: FINITE_LAW,
      history: { constructed: `a part length of ${MAX_DECIMAL_LENGTH} digits` },
      corrupt: toInfinity,
    },
  ],
});
