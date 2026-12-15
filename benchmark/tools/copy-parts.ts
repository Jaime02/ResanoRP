// Measures a real click on the parts table's copy button against the benchmark database.
// The benchmark includes query, formatting, HTML/TSV generation and the browser clipboard write.
//
// bun --env-file=benchmark/stacks/<name>/.env benchmark/tools/copy-parts.ts [samples] https://host:port
// PROFILE_OUT=benchmark/copy-parts.cpuprofile records a CPU profile of the first (cold) copy.
import { writeFileSync } from "node:fs";

import { chromium } from "@playwright/test";

import { AppContextStorage, UserMode } from "@/contexts/app-context";
import { ADMIN_SESSION_COOKIE_NAME, getAdminSessionToken } from "@/lib/admin-session";
import { BUTTON_COPY_PARTS_TEST_ID, TABLE_PART_TEST_ID } from "@/lib/test-ids";

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) throw new Error("ADMIN_PASSWORD is not set");
const [samplesArgument = "5", baseURL] = process.argv.slice(2);
if (baseURL === undefined) throw new Error("Usage: copy-parts.ts [samples] https://host:port");
const samples = Number(samplesArgument);
const browser = await chromium.launch();
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
await context.grantPermissions(["clipboard-read", "clipboard-write"]);
await context.addCookies([
  AppContextStorage.testCookie(baseURL, UserMode.Admin),
  {
    httpOnly: true,
    name: ADMIN_SESSION_COOKIE_NAME,
    sameSite: "Lax",
    secure: true,
    url: baseURL,
    value: getAdminSessionToken(ADMIN_PASSWORD)!,
  },
]);

const page = await context.newPage();
page.on("pageerror", (error) => console.error(`page error: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") console.error(`page console error: ${message.text()}`);
});
const cdp = await context.newCDPSession(page);
await cdp.send("Performance.enable");
console.error(`opening /part at ${baseURL}`);
await page.goto("/part", { waitUntil: "domcontentloaded", timeout: 60_000 });
console.error("parts route opened; waiting for its data");
const button = page.getByTestId(BUTTON_COPY_PARTS_TEST_ID);
await button.waitFor();
await page.waitForFunction(
  ({ tableTestId, buttonTestId }) => {
    const table = document.querySelector(`[data-testid='${tableTestId}'] table[data-row-count]`);
    const button = document.querySelector(`[data-testid='${buttonTestId}']`) as HTMLButtonElement | null;
    return table !== null && button !== null && !button.disabled;
  },
  { buttonTestId: BUTTON_COPY_PARTS_TEST_ID, tableTestId: TABLE_PART_TEST_ID },
  { timeout: 120_000 },
);

const rowCount = Number(
  await page.locator(`[data-testid='${TABLE_PART_TEST_ID}'] table[data-row-count]`).getAttribute("data-row-count"),
);
console.error(`parts table ready with ${rowCount} rows`);

async function clickCopy(profile = false) {
  // The Check icon appears once the clipboard write succeeds. Waiting for the Copy icon also
  // lets ButtonCopy's two-second success state clear before the next sample.
  await page.waitForFunction(
    (testId) => document.querySelector(`[data-testid='${testId}'] svg.lucide-copy`) !== null,
    BUTTON_COPY_PARTS_TEST_ID,
    { timeout: 10_000 },
  );
  await page.evaluate((testId) => {
    const button = document.querySelector(`[data-testid='${testId}']`)!;
    const state = window as typeof window & { __copyPartsMeasurement?: Promise<number> };
    state.__copyPartsMeasurement = new Promise<number>((resolve) => {
      let startedAt: number | undefined;
      const observer = new MutationObserver(() => {
        if (startedAt !== undefined && button.querySelector("svg.lucide-check")) {
          observer.disconnect();
          resolve(performance.now() - startedAt);
        }
      });
      observer.observe(button, { childList: true, subtree: true });
      button.addEventListener(
        "click",
        () => {
          startedAt = performance.now();
        },
        { once: true },
      );
    });
  }, BUTTON_COPY_PARTS_TEST_ID);

  const before = await cdp.send("Performance.getMetrics");
  if (profile) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
    await cdp.send("Profiler.start");
  }
  const clickAt = Date.now();
  await button.click();
  console.error("copy started");
  const durationMs = await page.evaluate(
    () => (window as typeof window & { __copyPartsMeasurement: Promise<number> }).__copyPartsMeasurement,
  );
  console.error(`copy finished in ${durationMs.toFixed(0)} ms (${Date.now() - clickAt} ms wall clock)`);
  const after = await cdp.send("Performance.getMetrics");
  if (profile) {
    const { profile: cpuProfile } = await cdp.send("Profiler.stop");
    if (process.env.PROFILE_OUT) writeFileSync(process.env.PROFILE_OUT, JSON.stringify(cpuProfile));
  }

  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  const copiedRows = clipboard ? clipboard.split("\n").length - 1 : 0;
  const taskDuration = (after.metrics.find(({ name }) => name === "TaskDuration")?.value ?? 0) -
    (before.metrics.find(({ name }) => name === "TaskDuration")?.value ?? 0);
  return { copiedRows, durationMs, taskMs: taskDuration * 1000, characters: clipboard.length };
}

try {
  const firstCopy = await clickCopy(process.env.PROFILE_OUT !== undefined);
  console.error(`first copy: ${firstCopy.durationMs.toFixed(0)} ms`);
  if (firstCopy.copiedRows !== rowCount) {
    throw new Error(`First copy row count did not match the table: expected ${rowCount}`);
  }
  const results = [];
  for (let index = 0; index < samples; index++) {
    const result = await clickCopy();
    results.push(result);
    console.error(`sample ${index + 1}/${samples}: ${JSON.stringify(result)}`);
  }
  const median = (values: Array<number>) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log(`rows=${rowCount}, samples=${samples}, ${baseURL}`);
  console.log(
    `first click-to-clipboard ${firstCopy.durationMs.toFixed(0)} ms; ` +
      `median warmed click-to-clipboard ${median(results.map(({ durationMs }) => durationMs)).toFixed(0)} ms; ` +
      `median main-thread task ${median(results.map(({ taskMs }) => taskMs)).toFixed(0)} ms; ` +
      `clipboard ${median(results.map(({ characters }) => characters)).toFixed(0)} chars; ` +
      `copied rows ${[...new Set(results.map(({ copiedRows }) => copiedRows))].join("/")}`,
  );
  if (results.some(({ copiedRows }) => copiedRows !== rowCount)) {
    throw new Error(`Copy row count did not match the table: expected ${rowCount}`);
  }
} finally {
  await context.close();
  await browser.close();
}
