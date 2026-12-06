import type { LinkProps } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon, ChevronsLeftIcon, ChevronsRightIcon } from "lucide-react";

import ButtonLink from "@/components/ui/button-link";
import {
  BUTTON_LINK_GO_TO_INITIAL_TEST_ID,
  BUTTON_LINK_GO_TO_LAST_TEST_ID,
  BUTTON_LINK_GO_TO_NEXT_TEST_ID,
  BUTTON_LINK_GO_TO_PREVIOUS_TEST_ID,
} from "@/lib/test-ids";
import { FIRST_LABEL, LAST_LABEL, NEXT_LABEL, PREVIOUS_LABEL } from "@/messages/common";

interface SiblingControlsProps {
  url: LinkProps["to"];
  currentId: number;
  siblings?: {
    minId: number | null;
    previousId: number | null;
    nextId: number | null;
    maxId: number | null;
  };
  children?: React.ReactNode;
}

export default function SiblingControls({ url, currentId, siblings, children }: SiblingControlsProps) {
  return (
    <div className="flex gap-1">
      <ButtonLink
        testId={BUTTON_LINK_GO_TO_INITIAL_TEST_ID}
        title={FIRST_LABEL}
        to={url}
        size="icon"
        params={{ id: siblings?.minId ?? undefined }}
        disabled={siblings?.minId == null || siblings.minId === currentId}
      >
        <ChevronsLeftIcon />
      </ButtonLink>
      <ButtonLink
        testId={BUTTON_LINK_GO_TO_PREVIOUS_TEST_ID}
        title={PREVIOUS_LABEL}
        to={url}
        size="icon"
        params={{ id: siblings?.previousId ?? undefined }}
        disabled={siblings?.previousId == null || siblings.previousId === currentId}
      >
        <ChevronLeftIcon />
      </ButtonLink>
      {children}
      <ButtonLink
        testId={BUTTON_LINK_GO_TO_NEXT_TEST_ID}
        title={NEXT_LABEL}
        to={url}
        size="icon"
        params={{ id: siblings?.nextId ?? undefined }}
        disabled={siblings?.nextId == null || siblings.nextId === currentId}
      >
        <ChevronRightIcon />
      </ButtonLink>
      <ButtonLink
        testId={BUTTON_LINK_GO_TO_LAST_TEST_ID}
        title={LAST_LABEL}
        to={url}
        size="icon"
        params={{ id: siblings?.maxId ?? undefined }}
        disabled={siblings?.maxId == null || siblings.maxId === currentId}
      >
        <ChevronsRightIcon />
      </ButtonLink>
    </div>
  );
}
