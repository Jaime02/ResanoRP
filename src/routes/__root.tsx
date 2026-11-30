import type { DbClient } from "@tanstack/react-db";
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
  redirect,
  useHydrated,
} from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import type { ReactNode } from "react";

import Login from "@/components/home/Login";
import LoadingSpinner from "@/components/ui/loading-spinner";
import Navbar from "@/components/ui/navbar";
import { ToastList } from "@/components/ui/toast";
import { AppContextProvider } from "@/contexts/app-context-provider";
import { AppContextStorage, UserMode } from "@/contexts/app-context-storage";
import { ADMIN_SESSION_COOKIE_NAME, getAdminSessionToken, isAdminSession } from "@/lib/admin-session";
import { setAdminSessionCookie } from "@/lib/admin-session-cookie";
import { preloadLiveQueries } from "@/lib/preload-live-queries";
import { getRequestIpFn } from "@/lib/request-ip-fns";
import { machineByIdQuery } from "@/queries/machine";

import appCss from "./styles.css?url";

interface RouteContext {
  dbClient: DbClient;
  title?: string;
}

const getUserStateCookie = createIsomorphicFn()
  .server(() => {
    let userStateCookie = getCookie(AppContextStorage.COOKIE_NAME);
    // The user mode cookie is written by the browser, so only the admin session cookie proves the password was given
    const userState = AppContextStorage.parse(userStateCookie);
    const adminSession = isAdminSession(getCookie(ADMIN_SESSION_COOKIE_NAME));
    if (userState.userMode === UserMode.Admin && !adminSession) {
      userStateCookie = new AppContextStorage(undefined, userState.userModeMachineId).toJSON();
    }
    // Renewed on every page load, so the session only ends after a whole ADMIN_SESSION_MAX_AGE_SECONDS without use
    if (adminSession) {
      setAdminSessionCookie(getAdminSessionToken(process.env.ADMIN_PASSWORD!)!);
    }
    if (userStateCookie !== undefined) {
      // Renewed on every page load, so a Máquina that never changes its user mode does not lose it when it expires
      setCookie(AppContextStorage.COOKIE_NAME, userStateCookie, {
        maxAge: AppContextStorage.COOKIE_MAX_AGE_SECONDS,
        path: "/",
        sameSite: "lax",
      });
    }
    return userStateCookie;
  })
  .client(() => AppContextStorage.readCookie());

export const Route = createRootRouteWithContext<RouteContext>()({
  beforeLoad: ({ matches }) => {
    const userStateCookie = getUserStateCookie();
    const { userMode } = AppContextStorage.parse(userStateCookie);
    // Only keeps the pages out of sight, every admin change is checked again by the server
    if (
      matches.some(
        ({ staticData }) =>
          staticData.userModes !== undefined && (userMode === undefined || !staticData.userModes.includes(userMode)),
      )
    ) {
      throw redirect({ to: "/" });
    }
    return { userStateCookie };
  },
  // The IP of a browser does not change while it is open, so it is only asked once
  loader: async ({ context }) => {
    const { userModeMachineId } = AppContextStorage.parse(context.userStateCookie);
    const [ip] = await Promise.all([
      getRequestIpFn(),
      userModeMachineId === undefined
        ? undefined
        : preloadLiveQueries(context.dbClient, [machineByIdQuery(userModeMachineId)]),
    ]);
    return { ip };
  },
  staleTime: Infinity,
  component: RootComponent,
  shellComponent: RootDocument,
  head: () => ({
    links: [
      {
        href: appCss,
        rel: "stylesheet",
      },
      { color: "#fffff", href: "/site.webmanifest", rel: "manifest" },
      { href: "/favicon/favicon.ico", rel: "icon" },
    ],
    meta: [
      {
        charSet: "utf-8",
      },
      {
        content: "width=device-width, initial-scale=1",
        name: "viewport",
      },
      {
        title: "ResanoRP",
      },
    ],
  }),
});

function RootComponent() {
  return (
    <AppContextProvider>
      <Navbar />
      <div id="main" className="mx-auto flex w-full max-w-full grow flex-col gap-3 overflow-auto px-4 py-3">
        <Login>
          <Outlet />
        </Login>
      </div>
      <ToastList />
    </AppContextProvider>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  const isHydrated = useHydrated();

  return (
    <html>
      <head>
        <HeadContent />
      </head>
      <body className="h-screen bg-background text-foreground" data-hydrated={isHydrated ? "" : undefined}>
        <div className="isolate flex h-dvh flex-col" inert={!isHydrated} aria-busy={!isHydrated}>
          {children}
        </div>
        {!isHydrated && (
          // Fades in late, so a quick hydration never flashes it
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 transition-opacity delay-300 duration-200 starting:opacity-0">
            <LoadingSpinner />
          </div>
        )}
        <Scripts />
      </body>
    </html>
  );
}
