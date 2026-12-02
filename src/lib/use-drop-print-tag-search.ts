import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

export const NO_PRINT_TAG_SEARCH = { printTagDeliveryNoteLineId: undefined, printTagSellOrderLineId: undefined };

// Or a reload would open the tag dialog again. Replaced, so going back does not either
export function useDropPrintTagSearchOnLoad() {
  const navigate = useNavigate();
  const router = useRouter();

  useEffect(() => {
    // Read from the router, as subscribing to the search would drop the params of a dialog opened later
    const search = router.state.location.search as Record<string, unknown>;
    if (Object.keys(NO_PRINT_TAG_SEARCH).every((param) => search[param] === undefined)) return;
    void navigate({ replace: true, search: (prev) => ({ ...prev, ...NO_PRINT_TAG_SEARCH }), to: "." });
  }, [navigate, router]);
}
