import { ClientOnly, useCanGoBack, useLocation, useMatches, useRouter } from "@tanstack/react-router";
import { ArrowLeftIcon, HomeIcon, LogOutIcon, Maximize2Icon, Minimize2Icon } from "lucide-react";
import { useSyncExternalStore } from "react";

import ResanoLogo from "@/components/icons/resano";
import { Button } from "@/components/ui/button";
import ButtonLink from "@/components/ui/button-link";
import Header from "@/components/ui/header";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { BUTTON_FULL_SCREEN_TEST_ID, BUTTON_LOGOUT_TEST_ID, SPAN_CURRENT_USER_MODE_TEST_ID } from "@/lib/test-ids";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";
import { BACK_LABEL, EXIT_FULL_SCREEN_LABEL, FULL_SCREEN_LABEL, UNKNOWN_MACHINE_LABEL } from "@/messages/common";
import { LOGOUT_LABEL } from "@/messages/home";

const DEFAULT_TITLE = "ResanoRP";

const subscribeToFullscreen = (onChange: () => void) => {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
};

function FullScreenButton() {
  const isFullScreen = useSyncExternalStore(
    subscribeToFullscreen,
    () => document.fullscreenElement === document.documentElement,
    () => false,
  );
  return (
    <Button
      testId={BUTTON_FULL_SCREEN_TEST_ID}
      variant="secondary"
      size="icon"
      title={isFullScreen ? EXIT_FULL_SCREEN_LABEL : FULL_SCREEN_LABEL}
      onClick={async () => {
        try {
          await (isFullScreen ? document.exitFullscreen() : document.documentElement.requestFullscreen());
        } catch (error) {
          await log(
            LoggerLevels.error,
            isFullScreen ? LogMessages.fullscreenExitFailed : LogMessages.fullscreenEnableFailed,
            { error },
          );
        }
      }}
    >
      {isFullScreen ? <Minimize2Icon color="white" /> : <Maximize2Icon color="white" />}
    </Button>
  );
}

export default function Navbar() {
  const { userMode, userModeMachine, resetUserState } = useAppContext();
  const router = useRouter();
  const canGoBack = useCanGoBack();

  const matches = useMatches();
  const title = [...matches].reverse().find((m) => m.context.title !== undefined)?.context.title ?? DEFAULT_TITLE;
  const location = useLocation();
  const renderBackButton = (disabled: boolean) => (
    <ButtonLink
      onClick={() => {
        router.history.back();
      }}
      variant="secondary"
      size="icon"
      title={BACK_LABEL}
      showExternalLinkIcon={false}
      disabled={disabled}
    >
      <ArrowLeftIcon color="white" className="size-8" />
    </ButtonLink>
  );
  return (
    <div className="flex items-center gap-4 bg-black px-3 py-2">
      <ButtonLink
        to="/"
        variant="secondary"
        size="icon"
        showExternalLinkIcon={false}
        disabled={location.pathname === "/"}
      >
        <HomeIcon color="white" className="size-8" />
      </ButtonLink>
      <ClientOnly fallback={renderBackButton(false)}>{renderBackButton(!canGoBack)}</ClientOnly>
      <div className="max-w-24 md:max-w-34">
        <ResanoLogo className="h-full w-full" />
      </div>
      <Header className="text-2xl text-white lg:text-3xl">{title}</Header>
      <div className="ml-auto flex flex-row items-center gap-3">
        {userMode !== undefined && <FullScreenButton />}
        <span data-testid={SPAN_CURRENT_USER_MODE_TEST_ID} className="text-white">
          {userMode !== UserMode.Machine
            ? userMode
            : userModeMachine
              ? ` ${userModeMachine.name}`
              : UNKNOWN_MACHINE_LABEL}
        </span>
        {userMode !== undefined && (
          <Button
            testId={BUTTON_LOGOUT_TEST_ID}
            variant="destructive"
            size="icon"
            title={LOGOUT_LABEL}
            onClick={async () => resetUserState()}
          >
            <LogOutIcon />
          </Button>
        )}
      </div>
    </div>
  );
}
