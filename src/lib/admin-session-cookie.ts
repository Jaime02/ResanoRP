import { getCookie, setCookie } from "@tanstack/react-start/server";

import {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_MAX_AGE_SECONDS,
  getAdminSessionToken,
  isAdminSession,
} from "@/lib/admin-session";

export function setAdminSessionCookie(token: string) {
  setCookie(ADMIN_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    maxAge: ADMIN_SESSION_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax",
    secure: true,
  });
}

// Renewed on every use, so the session only ends after a whole ADMIN_SESSION_MAX_AGE_SECONDS without one
export function renewAdminSession(): boolean {
  if (!isAdminSession(getCookie(ADMIN_SESSION_COOKIE_NAME))) {
    return false;
  }
  setAdminSessionCookie(getAdminSessionToken(process.env.ADMIN_PASSWORD!)!);
  return true;
}
