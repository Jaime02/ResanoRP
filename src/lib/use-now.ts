import { useHydrated } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { isSameAppDay } from "@/lib/dates";

export const TODAY_CHECK_INTERVAL_MS = 60_000;

// The server's clock can be on another day than the browser's, so the current time is left out until hydrated
export function useNow(): Date | null {
  const isHydrated = useHydrated();
  const [now] = useState(() => new Date());
  return isHydrated ? now : null;
}

// For what depends on the day on a page left open. useNow stays fixed, as the defaults of a form must not change under the user
export function useToday(): Date | null {
  const isHydrated = useHydrated();
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      setToday((previous) => (isSameAppDay(previous, now) ? previous : now));
    }, TODAY_CHECK_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);
  return isHydrated ? today : null;
}
