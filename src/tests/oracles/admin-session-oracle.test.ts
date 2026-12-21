/*
This oracle owns which session cookie makes its user an Administrador: what isAdminSession says about the cookie a login
leaves, in src/lib/admin-session.ts. The login is modelled as the server runs it: a cookie is set only when the typed
password is the current one, and a wrong one leaves the cookie there was.

```ts
getAdminSessionToken("alpha", now) // → a token while ADMIN_PASSWORD is "alpha", else undefined
isAdminSession(token, now) // → true until its expiry, and only under the password that signed it
```

Laws. For every session cookie, it makes the user an Administrador exactly when it is unexpired and signed with the current
admin password; a token from a password that has changed, or one past its expiry, makes no one an Administrador.

Limits: the cookie's name, its path and the login's throttle are not run here. A tampered cookie is changed in its expiry,
not in every way a token can be altered.
*/
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import * as fc from "fast-check";
import { vi } from "vitest";

import { ADMIN_SESSION_MAX_AGE_SECONDS, getAdminSessionToken, isAdminSession } from "@/lib/admin-session";

const LAW = "admin session";
const APPROVAL = "Decision by Jaime Resano (GitHub Jaime02), 2026-12-16: the law as stated.";
const MAX_AGE_MS = ADMIN_SESSION_MAX_AGE_SECONDS * 1000;
const HOUR_MS = 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 16);

const VALID = "an unexpired session under the password";
const PASSWORD_CHANGED = "a session from a password that has changed";
const EXPIRED = "a session at or past its expiry";
const TAMPERED = "a tampered session";
const NO_PASSWORD = "no admin password set";

type TPassword = "alpha" | "beta" | "";

interface TStep {
  kind: "login" | "check" | "tamper";
  // The admin password the server has now
  env: TPassword;
  // The password typed at a login
  typed: TPassword;
  // Milliseconds since the step before
  wait: number;
}

interface TCookie {
  password: TPassword;
  expiresAt: number;
  tampered: boolean;
}

const categoryOf = (cookie: TCookie | null, env: TPassword, now: number): string | null => {
  if (cookie === null) return null;
  if (env === "") return NO_PASSWORD;
  if (cookie.tampered) return TAMPERED;
  if (cookie.password !== env) return PASSWORD_CHANGED;
  if (now >= cookie.expiresAt) return EXPIRED;
  return VALID;
};

// Walks the steps as the rule reads them: a login with the current password sets the cookie, a wrong one keeps it
function walk(history: Array<TStep>, visit: (index: number, cookie: TCookie | null, now: number) => void) {
  let cookie: TCookie | null = null;
  let now = START;
  for (const [index, step] of history.entries()) {
    now += step.wait;
    if (step.kind === "login" && step.env !== "" && step.typed === step.env) {
      cookie = { password: step.typed, expiresAt: now + MAX_AGE_MS, tampered: false };
    }
    if (step.kind === "tamper" && cookie !== null) cookie = { ...cookie, tampered: true };
    visit(index, cookie, now);
  }
}

const model = (history: Array<TStep>) => {
  const expected: Array<readonly [string, boolean]> = [];
  walk(history, (index, cookie, now) => {
    const step = history[index];
    if (step.kind === "login") expected.push([`step ${index}`, step.env !== "" && step.typed === step.env]);
    if (step.kind === "check") expected.push([`step ${index}`, categoryOf(cookie, step.env, now) === VALID]);
  });
  return expected;
};

const reached = (history: Array<TStep>) => {
  const states = new Set<string>();
  walk(history, (index, cookie, now) => {
    const category = categoryOf(cookie, history[index].env, now);
    if (history[index].kind === "check" && category !== null) states.add(category);
  });
  return [...states];
};

// The first digit of the expiry becomes 9, which no real expiry starts with, so the signature no longer matches and a
// second tamper leaves the token as tampered as the first
const tamper = (token: string) => "9" + token.slice(1);

// A throw is an observation like any other, which no law owes
function attempt<T>(call: () => T): T | string {
  try {
    return call();
  } catch (error) {
    return `threw ${String(error)}`;
  }
}

// The session the server runs: a token is set only when the login gives one, and the clock is the one of the steps
const driver = (history: Array<TStep>, observe: (checkpoint: string, value: unknown) => void) => {
  const previous = process.env.ADMIN_PASSWORD;
  let cookie: string | undefined;
  let now = START;
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (const [index, step] of history.entries()) {
      now += step.wait;
      vi.setSystemTime(now);
      process.env.ADMIN_PASSWORD = step.env;
      if (step.kind === "login") {
        observe(
          `step ${index}`,
          attempt(() => {
            const token = getAdminSessionToken(step.typed);
            if (token !== undefined) cookie = token;
            return token !== undefined;
          }),
        );
      }
      if (step.kind === "tamper" && cookie !== undefined) cookie = tamper(cookie);
      if (step.kind === "check")
        observe(
          `step ${index}`,
          attempt(() => isAdminSession(cookie)),
        );
    }
  } finally {
    vi.useRealTimers();
    if (previous === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous;
  }
};

const check = (
  _history: Array<TStep>,
  observations: ReadonlyArray<Observation>,
  expected: ReadonlyArray<readonly [string, boolean]>,
) => {
  for (const [index, [checkpoint, admin]] of expected.entries()) {
    const verdict = differs(checkpoint, LAW, observations[index]?.value, admin);
    if (verdict) return verdict;
  }
  return differs("end of the history", LAW, observations.length, expected.length) ?? pass;
};

const corruptAt = (checkpoint: string, value: unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((observation) => (observation.checkpoint === checkpoint ? { ...observation, value } : observation));

const login = (typed: TPassword, env: TPassword, wait = 0): TStep => ({ kind: "login", env, typed, wait });
const checkWith = (env: TPassword, wait = 0): TStep => ({ kind: "check", env, typed: env, wait });
const tamperWith = (env: TPassword, wait = 0): TStep => ({ kind: "tamper", env, typed: env, wait });

const passwordArbitrary = fc.constantFrom<TPassword>("alpha", "beta", "");
const stepArbitrary: fc.Arbitrary<TStep> = fc.record({
  kind: fc.constantFrom<TStep["kind"]>("login", "login", "check", "check", "tamper"),
  env: passwordArbitrary,
  typed: passwordArbitrary,
  wait: fc.constantFrom(0, HOUR_MS, 3 * 24 * HOUR_MS, MAX_AGE_MS - 1, MAX_AGE_MS),
});

oracleProperty({
  id: "admin-session-cookie",
  law: {
    statement:
      "For every session cookie, it makes the user an Administrador exactly when it is unexpired and signed with the " +
      "current admin password; a token from a password that has changed, or one past its expiry, makes no one an " +
      "Administrador.",
    authority:
      'src/lib/admin-session.ts: "Keyed by the password, so changing it closes every open Administrador session". ' +
      APPROVAL,
    limits: "The cookie's name, its path and the login's throttle are not run here.",
  },
  owns: ["src/lib/admin-session.ts#isAdminSession", "src/lib/admin-session.ts#getAdminSessionToken"],
  histories: {
    arbitrary: fc.array(stepArbitrary, { minLength: 1, maxLength: 8 }),
    states: [VALID, PASSWORD_CHANGED, EXPIRED, TAMPERED, NO_PASSWORD],
    runs: 200,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: "a valid session",
        enters: [VALID],
        build: () => [login("alpha", "alpha"), checkWith("alpha", HOUR_MS)],
      },
      {
        name: "a password changed after the login",
        enters: [PASSWORD_CHANGED],
        build: () => [login("alpha", "alpha"), checkWith("beta", HOUR_MS)],
      },
      {
        name: "checked at its expiry",
        enters: [EXPIRED],
        build: () => [login("alpha", "alpha"), checkWith("alpha", MAX_AGE_MS)],
      },
      {
        name: "a tampered session",
        enters: [TAMPERED],
        build: () => [login("alpha", "alpha"), tamperWith("alpha"), checkWith("alpha", HOUR_MS)],
      },
      {
        name: "no password set",
        enters: [NO_PASSWORD],
        build: () => [login("alpha", "alpha"), checkWith("", HOUR_MS)],
      },
      {
        name: "a wrong password at a login keeps the session",
        enters: [VALID],
        build: () => [login("alpha", "alpha"), login("beta", "alpha", HOUR_MS), checkWith("alpha", HOUR_MS)],
      },
    ],
  },
  model,
  reached,
  driver,
  check,
  calibrations: [
    {
      name: "a changed password still admin",
      law: LAW,
      history: { constructed: "a password changed after the login" },
      corrupt: corruptAt("step 1", true),
    },
    {
      name: "an expired session still admin",
      law: LAW,
      history: { constructed: "checked at its expiry" },
      corrupt: corruptAt("step 1", true),
    },
  ],
});
