import type { Page, Route } from "@playwright/test";
import type { AnyTRPCProcedure, TRPCRouterRecord } from "@trpc/server";

import { ADMIN_SESSION_COOKIE_NAME, isAdminSession } from "@/lib/admin-session";
import type { AppRouter } from "@/routes/api/trpc/$";
import { setReleasedSession } from "@/tests/utils/audit-log";

export type TProcedurePath<TRecord extends TRPCRouterRecord, TPrefix extends string = ""> = {
  [TKey in keyof TRecord & string]: TRecord[TKey] extends AnyTRPCProcedure
    ? `${TPrefix}${TKey}`
    : TRecord[TKey] extends TRPCRouterRecord
      ? TProcedurePath<TRecord[TKey], `${TPrefix}${TKey}.`>
      : never;
}[keyof TRecord & string];

type TAppRouterRecord = AppRouter["_def"]["record"];
type TAppProcedurePath = TProcedurePath<TAppRouterRecord>;

export type TDeletableRouter = {
  [TKey in keyof TAppRouterRecord]: `${TKey}.delete` | `${TKey}.restore` extends TAppProcedurePath ? TKey : never;
}[keyof TAppRouterRecord];

export interface HoldRequestWhileParams {
  page: Page;
  procedurePath: TAppProcedurePath;
  send: () => Promise<void>;
  meanwhile: () => Promise<void>;
}

function getProcedureUrl(procedurePath: TAppProcedurePath) {
  return `**/api/trpc/${procedurePath}*`;
}

// Counts the requests of the procedure the page sends from now on, until the returned function is called
export async function countProcedureRequests(page: Page, procedurePath: TAppProcedurePath) {
  const url = getProcedureUrl(procedurePath);
  let count = 0;
  const countRequest = async (route: Route) => {
    count++;
    await route.fallback();
  };
  await page.route(url, countRequest);
  return async () => {
    await page.unroute(url, countRequest);
    return count;
  };
}

// The page sends the request of the procedure from its UI, but the server only gets it once `meanwhile` is done, as if
// it were slower than a change made at the same time, like one from another tab. `send` can wait for the response, as
// it is only awaited once the request is released
export async function holdRequestWhile({ page, procedurePath, send, meanwhile }: HoldRequestWhileParams) {
  const url = getProcedureUrl(procedurePath);
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    url,
    async (route) => {
      await released;
      await route.fallback();
    },
    { times: 1 },
  );
  const request = page.waitForRequest(url);
  const sent = send();
  await request;
  await meanwhile();
  const adminSessionCookie = (await page.context().cookies()).find(
    (cookie) => cookie.name === ADMIN_SESSION_COOKIE_NAME,
  );
  setReleasedSession(procedurePath, isAdminSession(adminSessionCookie?.value));
  release();
  await sent;
}

interface SendRequestsTogetherParams {
  procedurePath: TAppProcedurePath;
  requests: Array<{ page: Page; send: () => Promise<void> }>;
}

// Each page sends the request of the procedure from its UI, and the server gets them all at the same time, as if they
// came from different computers at once. Every `send` can wait for its response, as they are awaited once released
export async function sendRequestsTogether({ procedurePath, requests }: SendRequestsTogetherParams) {
  const url = getProcedureUrl(procedurePath);
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: Array<Promise<void>> = [];
  for (const { page, send } of requests) {
    await page.route(
      url,
      async (route) => {
        await released;
        await route.fallback();
      },
      { times: 1 },
    );
    const request = page.waitForRequest(url);
    sent.push(send());
    await request;
  }
  release();
  await Promise.all(sent);
}
