import LoadingSpinner from "@/components/ui/loading-spinner";
import { Overlay, type OverlayProps } from "@/components/ui/overlay";
import { LOADING_OVERLAY_TEST_ID } from "@/lib/test-ids";

export function LoadingOverlay({ testId = LOADING_OVERLAY_TEST_ID }: OverlayProps) {
  return (
    <Overlay testId={testId}>
      <LoadingSpinner />
    </Overlay>
  );
}
