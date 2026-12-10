import { useHydrated } from "@tanstack/react-router";

import LoadingSpinner from "@/components/ui/loading-spinner";
import { Overlay, type OverlayProps } from "@/components/ui/overlay";
import { LOADING_OVERLAY_TEST_ID } from "@/lib/test-ids";

export function LoadingOverlay({ testId = LOADING_OVERLAY_TEST_ID }: OverlayProps) {
  // Until hydration the overlay of the root covers the page, a second one would stack its spinner and shade on it
  if (!useHydrated()) return null;

  return (
    <Overlay testId={testId}>
      <LoadingSpinner />
    </Overlay>
  );
}
