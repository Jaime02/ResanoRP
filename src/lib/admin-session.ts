import { createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_SESSION_COOKIE_NAME = "ResanoRP-admin";
export const ADMIN_SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

// Keyed by the password, so changing it closes every open Administrador session
function getSignature(password: string, expiresAt: string): Buffer {
  return createHmac("sha256", password).update(`${ADMIN_SESSION_COOKIE_NAME}.${expiresAt}`).digest();
}

export function isAdminSession(token: string | undefined, now = Date.now()): boolean {
  const password = process.env.ADMIN_PASSWORD;
  if (password === undefined || password === "" || token === undefined) return false;
  const [expiresAt, signature = ""] = token.split(".");
  if (!(Number(expiresAt) > now)) return false;
  const expectedSignature = getSignature(password, expiresAt);
  const receivedSignature = Buffer.from(signature, "base64url");
  return receivedSignature.length === expectedSignature.length && timingSafeEqual(receivedSignature, expectedSignature);
}

export function getAdminSessionToken(password: string, now = Date.now()): string | undefined {
  const expiresAt = String(now + ADMIN_SESSION_MAX_AGE_SECONDS * 1000);
  const token = `${expiresAt}.${getSignature(password, expiresAt).toString("base64url")}`;
  return isAdminSession(token, now) ? token : undefined;
}
