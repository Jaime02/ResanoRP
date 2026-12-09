// Memory of the app with 1..N tabs of one browser profile:
// bun --env-file=./envs/.env.<env> benchmark/tools/memory-tabs.ts [tabs] [path]
import { execFileSync } from "node:child_process";

import { chromium } from "@playwright/test";
import type { Page } from "@playwright/test";

import { AppContextStorage, UserMode } from "@/contexts/app-context";
import { ADMIN_SESSION_COOKIE_NAME, getAdminSessionToken } from "@/lib/admin-session";

const [tabsArgument = "3", path = "/part"] = process.argv.slice(2);
const baseURL = `https://${process.env.VITE_HOST}:${process.env.VITE_CADDY_HTTPS_PORT}`;
const browser = await chromium.launch();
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

const chromiumMB = () =>
  Number(
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*playwright*' -and $_.Name -match 'chrome|headless_shell' } | Measure-Object WorkingSetSize -Sum).Sum / 1MB",
      ],
      { encoding: "utf8" },
    ),
  ).toFixed(0);

async function heapMB(page: Page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  await cdp.detach();
  return Math.round(usedSize / 2 ** 20);
}

const pages: Array<Page> = [];
for (let tab = 1; tab <= Number(tabsArgument); tab++) {
  const page = await context.newPage();
  await page.goto(path, { waitUntil: "commit" });
  console.log("committed", tab);
  await page.waitForSelector("table[data-row-count]", { timeout: 120_000 });
  console.log("table", tab);
  await page.waitForTimeout(8_000);
  pages.push(page);
  console.log({ tabs: tab, heapMB: await Promise.all(pages.map(heapMB)), chromiumWorkingSetMB: chromiumMB() });
}
await browser.close();
