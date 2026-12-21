/*
This oracle owns the gaps that `getDeliveryNoteGaps(albaranes, lastImported, today)` in src/lib/delivery-note.ts offers
once the page knows today: which missing numbers it offers and which date each one is offered with.

```ts
// Albaranes 1 (yesterday) and 3 (dated tomorrow, by mistake), today given
getDeliveryNoteGaps(albaranes, null, today) // → number 2, offered with today and not with tomorrow
```

An imported Albarán can be dated after today, and the server refuses a date after today. So a gap before such an Albarán
is offered with today, the latest day that can be taken, and not with the Albarán's date.

The law. For every list of Albaranes, last imported number and given today, no gap offers a date after today, and a
missing number after the last imported one (or after the lowest Albarán when none was imported) and before the highest
one is offered exactly when a day fits it, that is when the day of the Albarán before it is not after the day of the
earlier of the Albarán after it and today, and it is offered with that earlier date. Days are Madrid days. A break
offers a number that no date can take, or a date the server refuses. Decision by Jaime Resano (GitHub Jaime02),
2026-12-21: this law, on the pure function with constructed future dates ("Today is left out until the page knows it",
src/lib/delivery-note.ts).

The model takes, for each missing number, its neighbours by number and compares days read from Intl in Madrid. It does
not loop over the numbers in order as the code does.

Limits: the server's own check of the gaps is judged by delivery-note-numbering-oracle, whose histories date no Albarán
after today. Without a given today the function is not judged here. Up to six Albaranes with numbers up to eight, dated
within three days of today.
*/
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";

import { getDeliveryNoteGaps } from "@/lib/delivery-note";

const LAW = "gaps offered by today";
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const MAX_NUMBER = 8;
const TODAYS = [
  Date.parse("2026-06-15T10:00:00.000Z"),
  Date.parse("2026-03-28T22:30:00.000Z"),
  Date.parse("2026-03-29T22:30:00.000Z"),
  Date.parse("2026-12-31T23:30:00.000Z"),
];

interface THistory {
  notes: Array<{ id: number; offsetMinutes: number }>;
  lastImported: number | null;
  today: number;
}

const historyArbitrary: fc.Arbitrary<THistory> = fc.record({
  notes: fc.uniqueArray(
    fc.record({
      id: fc.integer({ min: 1, max: MAX_NUMBER }),
      offsetMinutes: fc.integer({ min: -3 * 24 * 60, max: 3 * 24 * 60 }),
    }),
    { selector: ({ id }) => id, maxLength: 6 },
  ),
  lastImported: fc.option(fc.integer({ min: 0, max: MAX_NUMBER }), { nil: null }),
  today: fc.constantFrom(...TODAYS),
});

const madridCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const getMadridDay = (time: number) => Math.floor(Date.parse(madridCalendar.format(time)) / DAY_MS);

const dateOf = ({ today }: THistory, { offsetMinutes }: THistory["notes"][number]) => today + offsetMinutes * MINUTE_MS;

function missingNumbers({ notes, lastImported }: THistory): Array<number> {
  const lowest = Math.min(...notes.map(({ id }) => id));
  const highest = Math.max(...notes.map(({ id }) => id));
  const base = lastImported ?? (notes.length > 0 ? lowest : 0);
  const numbers: Array<number> = [];
  for (let number = base + 1; number < highest; number++) {
    if (!notes.some(({ id }) => id === number)) numbers.push(number);
  }
  return numbers;
}

function model(history: THistory): Array<[number, number]> {
  const { notes, today } = history;
  const gaps: Array<[number, number]> = [];
  for (const number of missingNumbers(history)) {
    const before = notes
      .filter(({ id }) => id < number)
      .sort((a, b) => b.id - a.id)
      .at(0);
    const after = notes.filter(({ id }) => id > number).sort((a, b) => a.id - b.id)[0];
    const latest = Math.min(dateOf(history, after), today);
    if (before === undefined || getMadridDay(dateOf(history, before)) <= getMadridDay(latest)) {
      gaps.push([number, latest]);
    }
  }
  return gaps;
}

const AFTER_TODAY = "a gap before an Albarán dated after today";
const NO_DAY = "a gap no day fits";
const OFFERED = "a gap offered";

const historyOf =
  (notes: THistory["notes"], lastImported: number | null = null): (() => THistory) =>
  () => ({ notes, lastImported, today: TODAYS[0] });

oracleProperty({
  id: "delivery-note-gaps-by-today",
  law: {
    statement:
      "For every list of Albaranes, last imported number and given today, no gap offers a date after today, and a " +
      "missing number is offered exactly when a day fits it, with the earlier of the next Albarán's date and today.",
    authority:
      'src/lib/delivery-note.ts: "A number is no gap when no day fits it ... or up to today. Today is left out until ' +
      'the page knows it". Decision by Jaime Resano (GitHub Jaime02), 2026-12-21: the law above, pure.',
    limits: "Up to six Albaranes numbered up to eight, dated within three days of today, under four todays.",
  },
  owns: ["src/lib/delivery-note.ts#getDeliveryNoteGaps"],
  histories: {
    arbitrary: historyArbitrary,
    states: [AFTER_TODAY, NO_DAY, OFFERED],
    runs: 200,
    fixedSeeds: [20261221],
    constructed: [
      {
        name: AFTER_TODAY,
        enters: [AFTER_TODAY, OFFERED],
        build: historyOf([
          { id: 1, offsetMinutes: -DAY_MS / MINUTE_MS },
          { id: 3, offsetMinutes: DAY_MS / MINUTE_MS },
        ]),
      },
      {
        name: NO_DAY,
        enters: [NO_DAY],
        build: historyOf([
          { id: 1, offsetMinutes: DAY_MS / MINUTE_MS },
          { id: 3, offsetMinutes: -DAY_MS / MINUTE_MS },
        ]),
      },
      {
        name: "a gap between days of the past",
        enters: [OFFERED],
        build: historyOf(
          [
            { id: 1, offsetMinutes: -2 * (DAY_MS / MINUTE_MS) },
            { id: 3, offsetMinutes: -(DAY_MS / MINUTE_MS) },
          ],
          1,
        ),
      },
    ],
  },
  model,
  reached: (history, _trace, expected) => {
    const states: Array<string> = [];
    if (expected.length > 0) states.push(OFFERED);
    if (
      expected.some(([, date]) => date === history.today) &&
      history.notes.some((note) => dateOf(history, note) > history.today)
    ) {
      states.push(AFTER_TODAY);
    }
    if (missingNumbers(history).length > expected.length) states.push(NO_DAY);
    return states;
  },
  driver: (history, observe) => {
    const albaranes = history.notes.map((note) => ({ id: note.id, deliveryDate: new Date(dateOf(history, note)) }));
    const gaps = getDeliveryNoteGaps(albaranes, history.lastImported, new Date(history.today));
    observe(
      "gaps",
      gaps.map(({ id, nextDeliveryDate }) => [id, nextDeliveryDate.getTime()]),
    );
  },
  check: (_history, [{ value }], expected) => differs("gaps", LAW, value, expected) ?? pass,
  calibrations: [
    {
      name: "a gap offered with the date after today",
      law: LAW,
      history: { constructed: AFTER_TODAY },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: (observation.value as Array<[number, number]>).map(([id, date]) => [id, date + DAY_MS]),
        })),
    },
    {
      name: "a gap no day fits offered",
      law: LAW,
      history: { constructed: NO_DAY },
      corrupt: (trace) => trace.map((observation) => ({ ...observation, value: [[2, TODAYS[0]]] })),
    },
  ],
});
