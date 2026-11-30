import { setCookie } from "@tanstack/react-start/server";

import { ADMIN_SESSION_COOKIE_NAME, ADMIN_SESSION_MAX_AGE_SECONDS } from "@/lib/admin-session";

export function setAdminSessionCookie(token: string) {
  setCookie(ADMIN_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    maxAge: ADMIN_SESSION_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax",
    secure: true,
  });
}
