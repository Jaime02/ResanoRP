// Deletes the first delivery note as soon as the page hydrates and times how long its row stays in the table. A page
// that shows its server-rendered rows must not hide the write until PowerSync has synced (docs/powersync-migration.md §13).
// It deletes notes of the stack, so run it on a benchmark stack:
// bun --env-file=<stack .env> benchmark/tools/edit-visibility.ts <baseURL> <runs>
import { chromium } from "@playwright/test";

import { AppContextStorage, UserMode } from "@/contexts/app-context";
import { ADMIN_SESSION_COOKIE_NAME, getAdminSessionToken } from "@/lib/admin-session";

const [baseURL, runs = "3"] = process.argv.slice(2);
const browser = await chromium.launch();
for (let run = 0; run < Number(runs); run++) {
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await context.addCookies([
    AppContextStorage.testCookie(baseURL, UserMode.Admin),
    {
      httpOnly: true,
      name: ADMIN_SESSION_COOKIE_NAME,
      sameSite: "Lax",
      secure: true,
      url: baseURL,
      value: getAdminSessionToken(process.env.ADMIN_PASSWORD!)!,
    },
  ]);
  const page = await context.newPage();
  const start = performance.now();
  await page.goto("/delivery-note");
  const row = page.locator("[data-testid='table-delivery-note'] > table > tbody > tr[data-row-type='row']").first();
  await row.waitFor();
  await page.waitForSelector("body[data-hydrated]");
  const id = await row.getAttribute("data-testid");
  const hydrated = Math.round(performance.now() - start);
  await row.getByTestId("button-delete").click();
  const dialog = page.getByTestId("dialog-delete-model-content");
  await dialog.getByTestId("button-action").click();
  const clicked = performance.now();
  const gone = page
    .locator(`[data-testid='table-delivery-note'] > table > tbody > tr[data-testid='${id}'][data-row-type='row']`)
    .waitFor({ state: "detached", timeout: 30_000 })
    .then(() => `${Math.round(performance.now() - clicked)} ms`)
    .catch(() => "still shown after 30000 ms");
  console.log(`run ${run + 1}: note ${id}, hydrated at ${hydrated} ms, row gone after ${await gone}`);
  await context.close();
}
await browser.close();
