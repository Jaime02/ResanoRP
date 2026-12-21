/*
This oracle owns how urgent a requested delivery date is: what `getDeliveryDateUrgency(deliveryDate, now)` in
src/lib/sell-order-line.ts returns, with the calendar of src/lib/dates.ts, wherever the code runs.

```ts
// now: Sunday 2026-03-29 23:30 in Madrid
getDeliveryDateUrgency(new Date("2026-03-29T21:59:59.999Z"), now) // → DUE: the last instant of today in Madrid
getDeliveryDateUrgency(new Date("2026-03-29T22:00:00.000Z"), now) // → NEXT_WEEK: Monday in Madrid, Sunday in UTC
```

Two instants are compared by the days they fall on in Spain, not by the time between them: the server runs in UTC, the
clocks change in March and October, and a week starts on Monday, so one millisecond can move a date two steps.

By Madrid days: for every date and now, a date of today or before is due, a later one in the same Monday week is this
week, one in the following week is next week, and any other is later. "The business works in Spain, so a day is a day
there wherever the code runs" and "Weeks start on Monday in Spain" (src/lib/dates.ts). A break marks a late delivery
as still to come. Decision by Jaime Resano (GitHub Jaime02), 2026-12-13: this law.

The model reads each instant's Madrid calendar date from Intl and counts days and Monday weeks on those dates. The
driver runs under several machine time zones.

Limits: dates from 2024 to 2030. The other functions of src/lib/dates.ts are not owned: no law here speaks of them.
*/
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";

import { getDeliveryDateUrgency } from "@/lib/sell-order-line";

const LAW = "by Madrid days";

const ZONES = ["UTC", "Europe/Madrid", "America/Los_Angeles", "Pacific/Auckland"] as const;

interface THistory {
  // The time zone of the machine that runs the code
  zone: (typeof ZONES)[number];
  now: number;
  deliveryDate: number;
}

const instant = fc.integer({ min: Date.UTC(2024, 0, 1), max: Date.UTC(2030, 0, 1) });
const DAY_MS = 86_400_000;

const historyArbitrary: fc.Arbitrary<THistory> = fc
  .record({
    zone: fc.constantFrom(...ZONES),
    now: instant,
    // Mostly near now, where the four answers are
    ahead: fc.integer({ min: -40 * DAY_MS, max: 40 * DAY_MS }),
  })
  .map(
    ({ zone, now, ahead }) => ({ zone, now, deliveryDate: now + ahead }),
    (value) => {
      const { zone, now, deliveryDate } = value as THistory;
      return { zone, now, ahead: deliveryDate - now };
    },
  );

const madridCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// The number of the calendar day in Madrid: 0 is Thursday 1970-01-01
const getMadridDay = (time: number) => Date.parse(madridCalendar.format(time)) / DAY_MS;
// Weeks from Monday: day -3 was a Monday
const getWeek = (day: number) => Math.floor((day + 3) / 7);

function model({ now, deliveryDate }: THistory) {
  const today = getMadridDay(now);
  const day = getMadridDay(deliveryDate);
  if (day <= today) return "DUE";
  const weeksAhead = getWeek(day) - getWeek(today);
  if (weeksAhead === 0) return "THIS_WEEK";
  return weeksAhead === 1 ? "NEXT_WEEK" : "LATER";
}

const between = (zone: THistory["zone"], now: string, deliveryDate: string) => (): THistory => ({
  zone,
  now: Date.parse(now),
  deliveryDate: Date.parse(deliveryDate),
});

const LAST_INSTANT = "the last instant of today";

oracleProperty({
  id: "delivery-urgency-by-madrid-days",
  law: {
    statement:
      "For every date and now, the urgency is due for a date of today or before, this week for a later one in the " +
      "same Monday week, next week for one in the following week and later otherwise, by the days of Madrid.",
    authority:
      'src/lib/dates.ts: "The business works in Spain, so a day is a day there wherever the code runs: the server runs ' +
      'in UTC" and "Weeks start on Monday in Spain". Decision by Jaime Resano (GitHub Jaime02), 2026-12-13.',
    limits: "Dates from 2024 to 2030, under four machine time zones.",
  },
  owns: ["src/lib/sell-order-line.ts#getDeliveryDateUrgency"],
  histories: {
    arbitrary: historyArbitrary,
    states: ["DUE", "THIS_WEEK", "NEXT_WEEK", "LATER", "Madrid and UTC days differ", "across a year end"],
    runs: 100,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: LAST_INSTANT,
        enters: ["DUE"],
        build: between("UTC", "2026-03-29T21:30:00.000Z", "2026-03-29T21:59:59.999Z"),
      },
      {
        name: "Monday's first instant, seen from Sunday",
        enters: ["NEXT_WEEK", "Madrid and UTC days differ"],
        build: between("UTC", "2026-03-29T21:30:00.000Z", "2026-03-29T22:00:00.000Z"),
      },
      {
        name: "the day the clocks go back",
        enters: ["DUE"],
        build: between("America/Los_Angeles", "2026-10-24T22:00:00.000Z", "2026-10-25T22:59:59.999Z"),
      },
      {
        name: "after the clocks go back",
        enters: ["THIS_WEEK"],
        build: between("Pacific/Auckland", "2026-10-23T10:00:00.000Z", "2026-10-25T22:59:59.999Z"),
      },
      {
        name: "Sunday of this week",
        enters: ["THIS_WEEK", "across a year end"],
        build: between("Pacific/Auckland", "2026-12-28T10:00:00.000Z", "2027-01-03T22:59:59.999Z"),
      },
      {
        name: "Sunday of next week, in the new year",
        enters: ["NEXT_WEEK"],
        build: between("UTC", "2026-12-23T10:00:00.000Z", "2027-01-03T22:59:59.999Z"),
      },
      {
        name: "Monday in two weeks",
        enters: ["LATER"],
        build: between("UTC", "2026-12-23T10:00:00.000Z", "2027-01-03T23:00:00.000Z"),
      },
      {
        name: "a month ago",
        enters: ["DUE"],
        build: between("Europe/Madrid", "2026-03-15T10:00:00.000Z", "2026-02-15T10:00:00.000Z"),
      },
    ],
  },
  model,
  reached: ({ now, deliveryDate }, _trace, expected) => {
    const states: Array<string> = [expected];
    const utcDay = (time: number) => Math.floor(time / DAY_MS);
    if (getMadridDay(now) !== utcDay(now) || getMadridDay(deliveryDate) !== utcDay(deliveryDate)) {
      states.push("Madrid and UTC days differ");
    }
    if (new Date(now).getUTCFullYear() !== new Date(deliveryDate).getUTCFullYear()) states.push("across a year end");
    return states;
  },
  driver: ({ zone, now, deliveryDate }, observe) => {
    const machineZone = process.env.TZ;
    process.env.TZ = zone;
    try {
      observe("urgency", getDeliveryDateUrgency(new Date(deliveryDate), new Date(now)));
    } finally {
      if (machineZone === undefined) delete process.env.TZ;
      else process.env.TZ = machineZone;
    }
  },
  check: (_history, [{ value }], expected) => differs("urgency", LAW, value, expected) ?? pass,
  calibrations: [
    {
      name: "the last instant of today counted as this week",
      law: LAW,
      history: { constructed: LAST_INSTANT },
      corrupt: (trace) => trace.map((observation) => ({ ...observation, value: "THIS_WEEK" })),
    },
  ],
});
