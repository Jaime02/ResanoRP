import { expect, test } from "@playwright/test";
import { z } from "zod";

import { isFieldRequired } from "@/form/utils";
import { REQUIRED_FIELD_MESSAGE } from "@/messages/common";
import { requiredFileSchema, stringSchema, zodConfig } from "@/schemas";
import { createSellOrderFormDataSchema, updateSellOrderFormDataSchema } from "@/schemas/sell-order";

test("the string schema", () => {
  const requiredSchema = stringSchema();
  const nullableSchema = stringSchema({ nullable: true });

  expect(requiredSchema.parse("  value  ")).toBe("value");
  expect(requiredSchema.safeParse("   ")).toMatchObject({
    error: { issues: [{ message: REQUIRED_FIELD_MESSAGE }] },
    success: false,
  });
  expect(requiredSchema.safeParse("").success).toBe(false);
  expect(requiredSchema.safeParse(null).success).toBe(false);

  expect(nullableSchema.parse("  value  ")).toBe("value");
  expect(nullableSchema.parse("   ")).toBeNull();
  expect(nullableSchema.parse("")).toBeNull();
  expect(nullableSchema.parse(null)).toBeNull();
});

test("the required field detection", () => {
  for (const schema of [createSellOrderFormDataSchema, updateSellOrderFormDataSchema]) {
    expect(isFieldRequired("receptionDate", schema)).toBe(true);
    expect(isFieldRequired("notes", schema)).toBe(false);
    expect(isFieldRequired("clientReference", schema)).toBe(false);
    expect(isFieldRequired("paymentMethodId", schema)).toBe(false);
  }
});

test("a missing value is reported as a required field", () => {
  z.config(zodConfig);
  const requiredMessage = { error: { issues: [{ message: REQUIRED_FIELD_MESSAGE }] }, success: false };

  for (const value of [null, undefined]) {
    expect(z.instanceof(File).safeParse(value)).toMatchObject(requiredMessage);
    expect(requiredFileSchema.safeParse(value)).toMatchObject(requiredMessage);
    expect(z.object({ name: z.string() }).safeParse({ name: value })).toMatchObject(requiredMessage);
  }
  expect(z.string().safeParse(1).error?.issues[0]?.message).not.toBe(REQUIRED_FIELD_MESSAGE);
});
