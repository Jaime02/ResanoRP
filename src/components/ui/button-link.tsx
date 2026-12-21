import { Link } from "@tanstack/react-router";
import type { LinkProps } from "@tanstack/react-router";
import { ExternalLinkIcon } from "lucide-react";

import type { ButtonProps } from "@/components/ui/button";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { OPEN_CLIENT_LABEL } from "@/messages/client";
import { GO_HOME_LABEL } from "@/messages/common";
import { OPEN_DELIVERY_NOTE_LABEL } from "@/messages/delivery-note";
import { OPEN_MACHINE_LABEL } from "@/messages/machine";
import { OPEN_PART_LABEL } from "@/messages/part";
import { OPEN_PRODUCTION_ORDER_LABEL, PRODUCTION_ORDER_CREATE_TITLE } from "@/messages/production-order";
import { VIEW_SELL_ORDER_LABEL } from "@/messages/sell-order";

// These links show a record's data (a reference, an id, a name) or only an icon, which does not say where they go
const ROUTE_TITLES: Partial<Record<string, string>> = {
  "/": GO_HOME_LABEL,
  "/client/$id": OPEN_CLIENT_LABEL,
  "/create-production-order": PRODUCTION_ORDER_CREATE_TITLE,
  "/delivery-note/$id": OPEN_DELIVERY_NOTE_LABEL,
  "/machine/$id": OPEN_MACHINE_LABEL,
  "/part/$id": OPEN_PART_LABEL,
  "/production-order/$id": OPEN_PRODUCTION_ORDER_LABEL,
  "/sell-order/$id": VIEW_SELL_ORDER_LABEL,
};

interface ButtonLinkProps extends LinkProps, Pick<ButtonProps, "onClick" | "title"> {
  testId?: string;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
  buttonClassName?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  showExternalLinkIcon?: boolean;
}

export default function ButtonLink({
  testId,
  disabled = false,
  children,
  className,
  buttonClassName,
  variant = "secondary",
  size,
  showExternalLinkIcon,
  onClick,
  title,
  ...props
}: ButtonLinkProps) {
  return (
    <Link {...props} disabled={disabled} tabIndex={-1} className={cn("w-fit min-w-0", className)}>
      <Button
        testId={testId}
        disabled={disabled}
        className={buttonClassName}
        variant={variant}
        size={size}
        onClick={onClick}
        title={title ?? ROUTE_TITLES[String(props.to)]}
      >
        {children}
        {showExternalLinkIcon !== false && props.to !== "." && <ExternalLinkIcon />}
      </Button>
    </Link>
  );
}
