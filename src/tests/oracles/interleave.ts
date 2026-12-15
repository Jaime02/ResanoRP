import { AsyncLocalStorage } from "node:async_hooks";

import { Client } from "pg";

const { db } = await import("./database");

// Holds each statement of the call that carries a gate until the gate lets it through
const gates = new AsyncLocalStorage<() => Promise<void>>();
const query = Reflect.get(Client.prototype, "query") as (...args: Array<unknown>) => unknown;
Client.prototype.query = function (this: Client, ...args: Array<unknown>) {
  const gate = gates.getStore();
  return gate ? gate().then(() => query.apply(this, args)) : query.apply(this, args);
} as typeof Client.prototype.query;

const isWaitingForLock = async () =>
  (
    await db.$client.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    )
  ).rows.length > 0;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => (resolve = settle));
  return { promise, resolve };
}

// Runs `first` up to its statement `pause`, then `second` until it ends or waits for a lock, then lets `first` go on
export async function interleave<T>(first: () => Promise<T>, second: () => Promise<T>, pause: number) {
  let statements = 0;
  const paused = deferred();
  const released = deferred();
  const gated = gates.run(async () => {
    if (statements++ === pause) {
      paused.resolve();
      await released.promise;
    }
  }, first);
  await Promise.race([paused.promise, gated]);
  const progress = { isDone: false };
  const other = second().finally(() => (progress.isDone = true));
  for (let poll = 0; !progress.isDone && !(await isWaitingForLock()); poll++) {
    if (poll === 20_000) throw new Error("The second request neither ended nor waited for a lock");
  }
  released.resolve();
  return { outcomes: [await gated, await other], statements };
}
