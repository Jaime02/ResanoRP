import fs from "node:fs";

import { test as base, expect } from "@playwright/test";
import type { BrowserContext, Page, PlaywrightTestArgs, TestAnnotation, TestInfo } from "@playwright/test";

import { AppContextStorage, UserMode } from "@/contexts/app-context";
import { cleanDatabase, type TDatabase } from "@/db";
import { ADMIN_SESSION_COOKIE_NAME, getAdminSessionToken } from "@/lib/admin-session";
import { POWERSYNC_PATH } from "@/lib/powersync";
import { FORM_MACHINE_SELECTION_TEST_ID } from "@/lib/test-ids";
import { errorsLogFilePath } from "@/logging/logger";
import { resetBlueprints, resetMaterialCertificates, resetSellOrders, resetTags } from "@/scripts/reset-env";
import { MOCK_INITIAL_DATE } from "@/tests/mock-data";
import {
  LOG_TIMESTAMP_PATTERN,
  assertAuditLog,
  resetAuditLog,
  settleTrackedMutations,
  trackAuditedMutations,
} from "@/tests/utils/audit-log";
import { getToasts } from "@/tests/utils/components/toast";
import { seedDatabase } from "@/tests/utils/db";
import { getRowsWithWrongTotals } from "@/tests/utils/db-readers";
import { savePowerSyncState } from "@/tests/utils/powersync-state";
import type { BaseMachine } from "@/types/machine";

export const TestAnnotations: Record<string, TestAnnotation> = {
  // Initiallize the page with the given user mode
  UserModeAdmin: { description: UserMode.Admin, type: "user_mode" as const },
  UserModeUser: { description: UserMode.User, type: "user_mode" as const },
  UserModeMachine: { description: UserMode.Machine, type: "user_mode" as const },
  UserModeNull: { type: "user_mode_null" as const },

  // Start the test with an empty database
  EmptyDatabase: { type: "empty_database" as const },

  // Reset the blueprints to the initial state after the test
  ResetBlueprints: { type: "reset_blueprints" as const },

  // Reset the sell orders to the initial state after the test
  ResetSellOrders: { type: "reset_sell_orders" as const },

  // Empty the generated tags before and after the test
  ResetTags: { type: "reset_tags" as const },

  // Empty the uploaded certificates of the Lotes before and after the test
  ResetMaterialCertificates: { type: "reset_material_certificates" as const },
} as const;

// Each worker runs a single test at a time, so the events expected by the current test can live in the module
let expectedErrorsLogEvents: Array<Record<string, unknown>> = [];
let areFailedRequestsExpected = false;

// The events, in any order, that the current test must log in the errors log file, and nothing else
export function expectErrorsLog(...events: Array<Record<string, unknown>>) {
  expectedErrorsLogEvents.push(
    ...events.map((event) => ({ timestamp: expect.stringMatching(LOG_TIMESTAMP_PATTERN), ...event })),
  );
}

// For requests whose failure the server never hears about, so there is no errors log event to expect
export function expectFailedRequests() {
  areFailedRequestsExpected = true;
}

function readErrorsLog(): Array<unknown> {
  return fs
    .readFileSync(errorsLogFilePath, "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown);
}

export interface TUserConfig {
  userMode: UserMode;
  machineId?: number;
}

// The default base of the server functions of TanStack Start, which the app keeps
export const SERVER_FUNCTIONS_URL = "**/_serverFn/**";

const FAILED_REQUEST_CONSOLE_MESSAGE = "Failed to load resource";
// The PowerSync client restarts its sync stream whenever a page changes the tables it needs. Caddy aborts the response it
// was reading from the cancelled one, and Chrome now and then reports that reset before its own cancel. PowerSync cancels
// the query of the old stream, which can hit the new one and answer it with a 500. The client
// retries a dropped stream, so a stream that stays broken fails the tests that wait for data instead
const SYNC_STREAM_URL_SUFFIX = `${POWERSYNC_PATH}/sync/stream`;
const SYNC_STREAM_DROPPED_CONSOLE_MESSAGES = [
  `${FAILED_REQUEST_CONSOLE_MESSAGE}: net::ERR_HTTP2_PROTOCOL_ERROR`,
  `${FAILED_REQUEST_CONSOLE_MESSAGE}: the server responded with a status of 500 ()`,
];
// Only a performance hint, emitted when a render crosses a time threshold, so it depends on the machine speed
const LIVE_QUERY_WARNING_CONSOLE_MESSAGE = "[useLiveQuery] Deriving live query identity";

interface TestFixture {
  page: Page;
  db: TDatabase;
  toasts: ReturnType<typeof getToasts>;
  openPage: (userConfig: TUserConfig) => Promise<Page>;
  forEachTest: void;
  afterEachTest: void;
}

export type TestContext = PlaywrightTestArgs & TestFixture;

function hasAnnotation(testInfo: TestInfo, annotation: TestAnnotation) {
  return testInfo.annotations.some(({ type }) => type === annotation.type);
}

function getAnnotatedUserConfig(testInfo: TestInfo): TUserConfig | null {
  if (hasAnnotation(testInfo, TestAnnotations.UserModeNull)) return null;
  const userMode = testInfo.annotations.find(({ type }) => type === TestAnnotations.UserModeAdmin.type)?.description;
  return { userMode: (userMode as UserMode | undefined) ?? UserMode.Admin };
}

export const test = base.extend<TestFixture>({
  afterEachTest: [
    async ({ db }, use, testInfo) => {
      await use();
      if (hasAnnotation(testInfo, TestAnnotations.ResetBlueprints)) {
        await resetBlueprints();
      }
      if (hasAnnotation(testInfo, TestAnnotations.ResetSellOrders)) {
        await resetSellOrders();
      }
      if (hasAnnotation(testInfo, TestAnnotations.ResetTags)) {
        await resetTags();
      }
      if (hasAnnotation(testInfo, TestAnnotations.ResetMaterialCertificates)) {
        await resetMaterialCertificates();
      }

      if (expectedErrorsLogEvents.length === 0) {
        expect(readErrorsLog(), `Errors log file (${errorsLogFilePath}) should be empty`).toEqual([]);
      }
      if (testInfo.errors.length === 0) {
        await assertAuditLog();
        expect(await getRowsWithWrongTotals(db), "The stored totals should match the rows they add up").toEqual({
          productionOrderIds: [],
          treatmentShipmentIds: [],
        });
      }
    },
    { auto: true },
  ],
  db: [
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const db = (await import("@/db")).default;
      await cleanDatabase(db);
      await use(db);
    },
    { auto: true },
  ],
  forEachTest: [
    async ({ db }, use, testInfo) => {
      if (!hasAnnotation(testInfo, TestAnnotations.EmptyDatabase)) {
        await seedDatabase(db);
      }

      if (hasAnnotation(testInfo, TestAnnotations.ResetTags)) {
        await resetTags();
      }
      if (hasAnnotation(testInfo, TestAnnotations.ResetMaterialCertificates)) {
        await resetMaterialCertificates();
      }

      fs.truncateSync(errorsLogFilePath);
      expectedErrorsLogEvents = [];
      areFailedRequestsExpected = false;
      await resetAuditLog();
      await use();
    },
    { auto: true },
  ],
  page: async ({ page, baseURL }, use, testInfo) => {
    await prepareContext(page.context(), baseURL!, getAnnotatedUserConfig(testInfo));
    const assertNoUnexpectedErrors = await preparePage(page);

    await use(page);

    // Before the waits below, and while the page is open, as any later write moves the position of PowerSync on
    if (testInfo.errors.length > 0) {
      await savePowerSyncState(testInfo);
    }

    if (expectedErrorsLogEvents.length > 0) {
      // Errors reported by the client are logged by a request sent after the UI has already reacted. Polling here,
      // while the page is still open, lets that request finish; closing the page first would abort it.
      // The order is not checked, as the requests of the server and the client race
      const message = `Errors log file (${errorsLogFilePath}) should have the expected events`;
      await expect.poll(readErrorsLog, { message }).toEqual(expect.arrayContaining(expectedErrorsLogEvents));
      expect(readErrorsLog(), message).toHaveLength(expectedErrorsLogEvents.length);
    }
    assertNoUnexpectedErrors();
    // While the page is open, as closing it aborts the requests still going
    if (testInfo.errors.length === 0) {
      await assertAuditLog();
    }
  },
  toasts: async ({ page }, use) => {
    const toasts = getToasts(page);
    await use(toasts);
  },
  // Pages of other browsers, each one with its own cookies, so they work in another user mode at the same time
  openPage: async ({ browser, baseURL }, use, testInfo) => {
    const contexts: Array<BrowserContext> = [];
    const assertions: Array<() => void> = [];
    await use(async (userConfig) => {
      const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
      contexts.push(context);
      await prepareContext(context, baseURL!, userConfig);
      const anotherPage = await context.newPage();
      assertions.push(await preparePage(anotherPage));
      return anotherPage;
    });
    for (const assertNoUnexpectedErrors of assertions) {
      assertNoUnexpectedErrors();
    }
    if (testInfo.errors.length === 0) {
      await assertAuditLog();
    }
    await Promise.all(contexts.map(async (context) => context.close()));
  },
});

// A browser has its own clock and its own cookies, which hold its user mode. Without a user mode it is asked for one
async function prepareContext(context: BrowserContext, baseURL: string, userConfig: TUserConfig | null) {
  await context.clock.install({ time: MOCK_INITIAL_DATE });
  if (userConfig !== null) {
    await addUserModeCookies(context, baseURL, userConfig);
  }
}

// Returns the check that fails the test on the warnings, errors and uncaught exceptions the page logged
async function preparePage(page: Page) {
  await trackAuditedMutations(page.context());
  const consoleMessages: Array<{ type: string; text: string }> = [];
  const pageErrors: Array<Error> = [];

  page.on("console", (msg) => {
    if (
      process.env.IGNORE_LIVEQUERY_WARNINGS === "true" &&
      msg.type() === "warning" &&
      msg.text().startsWith(LIVE_QUERY_WARNING_CONSOLE_MESSAGE)
    ) {
      return;
    }
    if (
      SYNC_STREAM_DROPPED_CONSOLE_MESSAGES.includes(msg.text()) &&
      msg.location().url.endsWith(SYNC_STREAM_URL_SUFFIX)
    ) {
      return;
    }
    if (msg.type() === "warning" || msg.type() === "error") {
      consoleMessages.push({ text: msg.text(), type: msg.type() });
    }
  });

  page.on("pageerror", (err) => {
    pageErrors.push(err);
  });

  // Override page.goto and page.reload to wait for hydration in every test
  const originalGoto = page.goto.bind(page);
  page.goto = async (url, options) => {
    const response = await originalGoto(url, options);
    // Only the pages of the app hydrate, not the plain responses of the file routes
    if (!response || (await response.headerValue("content-type"))?.startsWith("text/html") === true) {
      await page.waitForSelector("body[data-hydrated]");
    }
    return response;
  };
  const originalReload = page.reload.bind(page);
  page.reload = async (options) => {
    const response = await originalReload(options);
    await page.waitForSelector("body[data-hydrated]");
    return response;
  };

  // Disable all animations and transitions to make tests more stable and faster. A duration of 0s would also finish the
  // animations driven by a scroll at once, whatever the scroll position
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const disableAnimationsStyleTag = document.createElement("style");
      disableAnimationsStyleTag.innerHTML = `
          *, *::before, *::after {
            animation-duration: 1ms !important;
            animation-delay: 0s !important;
            transition-duration: 0s !important;
            transition-delay: 0s !important;
          }
        `;
      document.head.appendChild(disableAnimationsStyleTag);
    });
  });

  return () => {
    // The browser logs every failed request on its own, and it cannot be silenced from the page, so
    // a test that expects a request to be rejected also expects those messages
    const unexpectedConsoleMessages =
      expectedErrorsLogEvents.length > 0 || areFailedRequestsExpected
        ? consoleMessages.filter((consoleMessage) => !consoleMessage.text.startsWith(FAILED_REQUEST_CONSOLE_MESSAGE))
        : consoleMessages;
    expect.soft(unexpectedConsoleMessages, "Console should not have warnings or errors").toEqual([]);
    expect
      .soft(
        pageErrors.map((error) => error.stack ?? error.message),
        "Page should not have any uncaught errors",
      )
      .toEqual([]);
  };
}

// Another tab of the same browser, so it shares the cookies, and the user mode, of the page
export async function inAnotherTab(page: Page, run: (anotherPage: Page) => Promise<void>) {
  const anotherPage = await page.context().newPage();
  const assertNoUnexpectedErrors = await preparePage(anotherPage);
  await run(anotherPage);
  assertNoUnexpectedErrors();
  await settleTrackedMutations();
  await anotherPage.close();
}

// The server only takes the Administrador from the session cookie it sets once the password is checked
async function addUserModeCookies(context: BrowserContext, baseURL: string, { userMode, machineId }: TUserConfig) {
  await context.addCookies([AppContextStorage.testCookie(baseURL, userMode, machineId)]);
  if (userMode === UserMode.Admin) {
    await context.addCookies([
      {
        httpOnly: true,
        name: ADMIN_SESSION_COOKIE_NAME,
        sameSite: "Lax",
        secure: true,
        url: baseURL,
        value: getAdminSessionToken(process.env.ADMIN_PASSWORD!)!,
      },
    ]);
  } else {
    await context.clearCookies({ name: ADMIN_SESSION_COOKIE_NAME });
  }
}

// Overrides the user mode cookies set by the fixture, so they apply from the next request on
export async function setUserMode(page: Page, userMode: UserMode, machineId?: number) {
  await addUserModeCookies(page.context(), test.info().project.use.baseURL!, { machineId, userMode });
}

export async function pickActiveMachine(page: Page, machine: BaseMachine) {
  const dialogPickMachine = page.getByTestId(FORM_MACHINE_SELECTION_TEST_ID);
  await expect(dialogPickMachine).toBeVisible();

  await dialogPickMachine.getByRole("button", { name: machine.name, exact: true }).click();

  await expect(dialogPickMachine).not.toBeVisible();
}
