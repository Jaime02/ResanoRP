import { PendingScopeContext, usePendingTracker } from "@/contexts/pending-scope-context";

function PendingScope({ children }: { children: React.ReactNode }) {
  const { isPending, watch } = usePendingTracker();
  return <PendingScopeContext value={{ isPending, watch }}>{children}</PendingScopeContext>;
}

export { PendingScope };
