import { expect, test } from "@playwright/test";

import { ADMIN_SESSION_MAX_AGE_SECONDS, getAdminSessionToken, isAdminSession } from "@/lib/admin-session";

const NOW = 1_000_000;
const SESSION_MS = ADMIN_SESSION_MAX_AGE_SECONDS * 1000;

test("the admin session expires", () => {
  const token = getAdminSessionToken(process.env.ADMIN_PASSWORD!, NOW)!;

  expect(isAdminSession(token, NOW)).toBe(true);
  expect(isAdminSession(token, NOW + SESSION_MS - 1)).toBe(true);
  expect(isAdminSession(token, NOW + SESSION_MS)).toBe(false);

  const [, signature] = token.split(".");
  expect(isAdminSession(`${NOW + 2 * SESSION_MS}.${signature}`, NOW)).toBe(false);
  expect(isAdminSession(undefined, NOW)).toBe(false);
  expect(isAdminSession("garbage", NOW)).toBe(false);
});
