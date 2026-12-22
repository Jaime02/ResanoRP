import { expect, test } from "@playwright/test";

import { addAppDays, endOfAppDay, startOfAppDay } from "@/lib/dates";
import { getDeliveryNoteGaps } from "@/lib/delivery-note";
import { REQUIRED_FIELD_MESSAGE } from "@/messages/common";
import { DELIVERY_DATE_IN_FUTURE_MESSAGE } from "@/messages/delivery-note";
import {
  createDeliveryNoteSchema,
  createDeliveryNoteWithLinesSchema,
  deliveryNoteSchema,
  updateDeliveryNoteSchema,
} from "@/schemas/delivery-note";

test("the gaps of the numbering are the numbers missing after the lowest or the last imported Albarán", () => {
  const firstDate = new Date("2026-01-05T10:00:00Z");
  const secondDate = new Date("2026-01-09T10:00:00Z");
  const deliveryNotes = [
    { deliveryDate: secondDate, id: 9 },
    { deliveryDate: firstDate, id: 0 },
    { deliveryDate: secondDate, id: 6 },
    { deliveryDate: firstDate, id: 2 },
    { deliveryDate: firstDate, id: 3 },
  ];

  const gapsAfterThree = [
    { id: 4, nextDeliveryDate: secondDate },
    { id: 5, nextDeliveryDate: secondDate },
    { id: 7, nextDeliveryDate: secondDate },
    { id: 8, nextDeliveryDate: secondDate },
  ];
  expect(getDeliveryNoteGaps(deliveryNotes, null)).toEqual([{ id: 1, nextDeliveryDate: firstDate }, ...gapsAfterThree]);
  expect(
    deliveryNotes.map((deliveryNote) => deliveryNote.id),
    "The Albaranes are left as they are",
  ).toEqual([9, 0, 6, 2, 3]);

  // The last imported Albarán may itself be gone
  const afterThree = deliveryNotes.filter((deliveryNote) => deliveryNote.id > 3);
  expect(getDeliveryNoteGaps(afterThree, 3)).toEqual(gapsAfterThree);
  expect(getDeliveryNoteGaps(deliveryNotes, 3)).toEqual(gapsAfterThree);

  const reversedDays = [
    { deliveryDate: secondDate, id: 1 },
    { deliveryDate: firstDate, id: 3 },
  ];
  expect(getDeliveryNoteGaps(reversedDays, null), "No day fits between reversed days").toEqual([]);

  const today = addAppDays(firstDate, 1);
  expect(
    getDeliveryNoteGaps(deliveryNotes, 3, today),
    "A gap after an Albarán dated in the future waits for that day",
  ).toEqual(gapsAfterThree.slice(0, 2).map(({ id }) => ({ id, nextDeliveryDate: today })));

  const casesWithoutGaps: Array<[typeof deliveryNotes, number | null]> = [
    [[], null],
    [[{ deliveryDate: firstDate, id: 5 }], null],
    [deliveryNotes.slice(3), null],
    [[], 9],
    [deliveryNotes, 9],
  ];
  for (const [withoutGaps, lastImportedDeliveryNoteId] of casesWithoutGaps) {
    expect(getDeliveryNoteGaps(withoutGaps, lastImportedDeliveryNoteId)).toEqual([]);
  }
});

test("an Albarán is dated today at the latest, and only a new one may ask for its number", () => {
  const now = new Date();
  const deliveryNote = { clientId: 1, deliveryMethodId: null };
  const parseDate = (deliveryDate: Date | null) =>
    createDeliveryNoteSchema.safeParse({ ...deliveryNote, deliveryDate }).error?.issues.map((issue) => issue.message);

  expect(parseDate(addAppDays(now, -400))).toBeUndefined();
  expect(parseDate(endOfAppDay(now))).toBeUndefined();
  const today = startOfAppDay(now);
  const futureDate = addAppDays(today, 1);
  expect(parseDate(futureDate)).toEqual([DELIVERY_DATE_IN_FUTURE_MESSAGE]);
  expect(parseDate(null)).toEqual([REQUIRED_FIELD_MESSAGE]);
  const gapDefaultDate = getDeliveryNoteGaps(
    [
      { deliveryDate: addAppDays(today, -1), id: 1 },
      { deliveryDate: futureDate, id: 3 },
    ],
    1,
    today,
  ).at(0)?.nextDeliveryDate;
  expect(parseDate(gapDefaultDate ?? null), "A gap's default date is valid for a new Albarán").toBeUndefined();
  // An edit may keep a future day of a migrated Albarán, so the server checks the new ones
  expect(updateDeliveryNoteSchema.safeParse({ ...deliveryNote, deliveryDate: addAppDays(now, 1), id: 1 }).success).toBe(
    true,
  );

  for (const schema of [createDeliveryNoteSchema, createDeliveryNoteWithLinesSchema]) {
    const values = { ...deliveryNote, deliveryDate: now, stagedSellOrderLines: [{ id: 1, quantity: 1 }] };
    expect(schema.parse(values).id).toBeUndefined();
    expect(schema.parse({ ...values, id: 7 }).id).toBe(7);
    expect(schema.safeParse({ ...values, id: 0 }).success).toBe(false);
  }

  // The rows of the collection keep the dates they already have, and always have their date and number
  const row = { ...deliveryNote, createdAt: now, deliveryDate: addAppDays(now, 30), id: 1, invoiceId: null };
  expect(deliveryNoteSchema.safeParse(row).success).toBe(true);
  expect(deliveryNoteSchema.safeParse({ ...row, deliveryDate: null }).success).toBe(false);
  expect(deliveryNoteSchema.safeParse({ ...row, id: undefined }).success).toBe(false);
});
