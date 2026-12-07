import { createContext, use, useState } from "react";

interface PendingScopeContextValue {
  isPending: boolean;
  watch: (promise: Promise<unknown>) => void;
}

export const PendingScopeContext = createContext<PendingScopeContextValue | null>(null);

// A control is pending while a promise returned by its handler settles, and so is every PendingScope around it, which
// keeps all the controls of the scope pending too
export function usePendingTracker() {
  const parentScope = use(PendingScopeContext);
  const [pendingCount, setPendingCount] = useState(0);

  const start = (promise: Promise<unknown>) => {
    setPendingCount((count) => count + 1);
    parentScope?.watch(promise);
  };
  const settle = () => setPendingCount((count) => count - 1);

  return {
    isPending: pendingCount > 0 || parentScope?.isPending === true,
    watch: (promise: Promise<unknown>) => {
      start(promise);
      promise.then(settle, settle);
    },
    // Only the control tracks with `finally`, so a rejection still reaches the page once as unhandled, as it would
    // without tracking
    track: (result: unknown) => {
      if (!(result instanceof Promise)) return;
      start(result);
      void result.finally(settle);
    },
  };
}
