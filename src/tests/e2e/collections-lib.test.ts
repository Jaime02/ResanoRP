import { expect, test } from "@playwright/test";

import { untilPowerSynced } from "@/collections/base";

// No UI test can catch this: the StrictMode of the test build runs the waiting effect twice, and the second run finds
// the sync started
test("a table whose sync has not started yet does not count as synced", async () => {
  let start!: () => void;
  let isSynced = false;
  const synced = untilPowerSynced([
    {
      id: "not-started",
      startSyncImmediate: () => {},
      onFirstReady: (callback) => {
        start = callback;
      },
    },
  ]).then(() => {
    isSynced = true;
  });

  await new Promise((resolve) => setImmediate(resolve));
  expect(isSynced).toBe(false);

  start();
  await synced;
});
