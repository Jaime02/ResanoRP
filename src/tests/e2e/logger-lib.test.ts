import { expect, test } from "@playwright/test";

import { keepNewestLogLines } from "@/logging/logger";

test("a log over its limit keeps its newest whole lines", () => {
  const lines = ["first", "second", "ñandú"].map((line) => `${line}\n`);
  const log = Buffer.from(lines.join(""));
  const keep = (maxBytes: number) => keepNewestLogLines(log, maxBytes).toString();

  expect(keep(log.length)).toBe(lines.join(""));
  expect(keep(log.length - 1)).toBe(lines.slice(1).join(""));
  expect(keep(Buffer.byteLength(lines.slice(1).join("")))).toBe(lines.slice(1).join(""));
  expect(keep(Buffer.byteLength(lines[2]))).toBe(lines[2]);
  expect(keep(Buffer.byteLength(lines[2]) - 1)).toBe("");
});
