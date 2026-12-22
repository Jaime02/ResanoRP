import type { CollectionConfig } from "@tanstack/react-db";
import { useDbClient } from "@tanstack/react-db";
import { useHydrated } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { isPowerSynced, untilPowerSynced } from "@/collections/base";
import type { powerSyncCollection } from "@/collections/base";

/**
 * Whether a query that reads these tables nearly whole can run: once PowerSync has brought them. From Postgres it loads
 * every row of the first one and then waits for PowerSync anyway, as joins over that many keys are not answered there
 * (MAX_LOOKUP_KEYS), so that download only slowed PowerSync's down. False on the server, which renders the loading state
 */
export function usePowerSynced(
  descriptors: ReadonlyArray<
    ReturnType<typeof powerSyncCollection<CollectionConfig<any, any, any, any> & { schema: any }>>
  >,
): boolean {
  const dbClient = useDbClient();
  const isHydrated = useHydrated();
  const [synced, setSynced] = useState(
    () => isHydrated && isPowerSynced(descriptors.map((descriptor) => dbClient.collection(descriptor))),
  );

  useEffect(() => {
    if (synced) return;
    let active = true;
    void untilPowerSynced(descriptors.map((descriptor) => dbClient.collection(descriptor))).then(() => {
      if (active) setSynced(true);
    });
    return () => {
      active = false;
    };
  }, [dbClient, descriptors, synced]);

  return synced;
}
