import {
  ClientOnly,
  rootRouteId,
  useCanGoBack,
  useLoaderData,
  useLocation,
  useMatches,
  useRouter,
} from "@tanstack/react-router";
import { ArrowLeftIcon, HomeIcon, LogOutIcon } from "lucide-react";

import Logo from "@/components/images/ResanoLogo";
import { Button } from "@/components/ui/button";
import ButtonLink from "@/components/ui/button-link";
import Header from "@/components/ui/header";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { BUTTON_LOGOUT_TEST_ID, SPAN_CURRENT_USER_MODE_TEST_ID, SPAN_CURRENT_USER_NAME_TEST_ID } from "@/lib/test-ids";
import { BACK_LABEL, UNKNOWN_MACHINE_LABEL } from "@/messages/common";
import { LOGOUT_LABEL } from "@/messages/home";
import { useQueryUserByIp } from "@/queries/user";

const DEFAULT_TITLE = "ResanoRP";

export default function Navbar() {
  const { userMode, userModeMachine, resetUserState } = useAppContext();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const { ip } = useLoaderData({ from: rootRouteId });
  const { data: user } = useQueryUserByIp(ip ?? undefined);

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
        <Logo className="h-full w-full" />
      </div>
      <Header className="text-2xl text-white lg:text-3xl">{title}</Header>
      <div className="ml-auto flex flex-row items-center gap-3">
        {user !== undefined && (
          <span data-testid={SPAN_CURRENT_USER_NAME_TEST_ID} className="text-white">
            {user.name}
          </span>
        )}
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
