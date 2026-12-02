import { translatedEnums } from "@/lib/translations";
import { STATUS_COMPLETED_LABEL, STATUS_DELETED_LABEL, STATUS_PENDING_LABEL, UNKNOWN_LABEL } from "@/messages/common";
import {
  SELL_ORDER_STATUS_CLIENT_DELETED_LABEL,
  SELL_ORDER_STATUS_CLIENT_DELETED_TOOLTIP_MESSAGE,
  SELL_ORDER_STATUS_COMPLETED_TOOLTIP_MESSAGE,
  SELL_ORDER_STATUS_DELETED_TOOLTIP_MESSAGE,
  SELL_ORDER_STATUS_PENDING_TOOLTIP_MESSAGE,
} from "@/messages/sell-order";
import { SellOrderStatus } from "@/schemas/sell-order";
import type { TStatusDisplay } from "@/types";

const SELL_ORDER_STATUS_DISPLAYS: Record<SellOrderStatus, TStatusDisplay> = {
  [SellOrderStatus.Pending]: {
    statusText: STATUS_PENDING_LABEL,
    statusClassName: "text-status-warning",
    tooltipDescription: SELL_ORDER_STATUS_PENDING_TOOLTIP_MESSAGE,
  },
  [SellOrderStatus.Completed]: {
    statusText: STATUS_COMPLETED_LABEL,
    statusClassName: "text-success",
    tooltipDescription: SELL_ORDER_STATUS_COMPLETED_TOOLTIP_MESSAGE,
  },
  [SellOrderStatus.Deleted]: {
    statusText: STATUS_DELETED_LABEL,
    statusClassName: "text-status-error",
    tooltipDescription: SELL_ORDER_STATUS_DELETED_TOOLTIP_MESSAGE,
  },
  [SellOrderStatus.ClientDeleted]: {
    statusText: SELL_ORDER_STATUS_CLIENT_DELETED_LABEL,
    statusClassName: "text-status-error",
    tooltipDescription: SELL_ORDER_STATUS_CLIENT_DELETED_TOOLTIP_MESSAGE,
  },
};

const UNKNOWN_SELL_ORDER_STATUS_DISPLAY: TStatusDisplay = {
  statusText: UNKNOWN_LABEL,
  statusClassName: "text-status-neutral",
  tooltipDescription: null,
};

export const SELL_ORDER_STATUSES = Object.keys(translatedEnums.SellOrderStatus) as Array<SellOrderStatus>;

export function getSellOrderStatusDisplay(status?: SellOrderStatus): TStatusDisplay {
  return status === undefined ? UNKNOWN_SELL_ORDER_STATUS_DISPLAY : SELL_ORDER_STATUS_DISPLAYS[status];
}
