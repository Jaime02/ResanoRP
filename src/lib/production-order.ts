import { translatedEnums } from "@/lib/translations";
import {
  PRODUCTION_STATUS_PENDING_TOOLTIP_MESSAGE,
  PRODUCTION_STATUS_IN_PRODUCTION_TOOLTIP_MESSAGE,
  PRODUCTION_STATUS_PENDING_TREATMENT_TOOLTIP_MESSAGE,
  PRODUCTION_STATUS_IN_TREATMENT_TOOLTIP_MESSAGE,
  PRODUCTION_STATUS_COMPLETED_TOOLTIP_MESSAGE,
  PRODUCTION_STATUS_SELL_ORDER_LINE_DELETED_TOOLTIP_MESSAGE,
  PRODUCTION_STATUS_SELL_ORDER_DELETED_TOOLTIP_MESSAGE,
  PRODUCTION_STATUS_DELETED_TOOLTIP_MESSAGE,
} from "@/messages/production-order";
import { ProductionOrderStatus } from "@/schemas/production-order";
import type { TStatusDisplay } from "@/types";

const PRODUCTION_ORDER_STATUS_STYLES: Record<ProductionOrderStatus, Omit<TStatusDisplay, "statusText">> = {
  [ProductionOrderStatus.Pending]: {
    statusClassName: "text-status-warning",
    tooltipDescription: PRODUCTION_STATUS_PENDING_TOOLTIP_MESSAGE,
  },
  [ProductionOrderStatus.InProduction]: {
    statusClassName: "text-primary",
    tooltipDescription: PRODUCTION_STATUS_IN_PRODUCTION_TOOLTIP_MESSAGE,
  },
  [ProductionOrderStatus.PendingTreatment]: {
    statusClassName: "text-status-warning",
    tooltipDescription: PRODUCTION_STATUS_PENDING_TREATMENT_TOOLTIP_MESSAGE,
  },
  [ProductionOrderStatus.InTreatment]: {
    statusClassName: "text-primary",
    tooltipDescription: PRODUCTION_STATUS_IN_TREATMENT_TOOLTIP_MESSAGE,
  },
  [ProductionOrderStatus.Completed]: {
    statusClassName: "text-success",
    tooltipDescription: PRODUCTION_STATUS_COMPLETED_TOOLTIP_MESSAGE,
  },
  [ProductionOrderStatus.SellOrderLineDeleted]: {
    statusClassName: "text-status-error",
    tooltipDescription: PRODUCTION_STATUS_SELL_ORDER_LINE_DELETED_TOOLTIP_MESSAGE,
  },
  [ProductionOrderStatus.SellOrderDeleted]: {
    statusClassName: "text-status-error",
    tooltipDescription: PRODUCTION_STATUS_SELL_ORDER_DELETED_TOOLTIP_MESSAGE,
  },
  [ProductionOrderStatus.Deleted]: {
    statusClassName: "text-status-error",
    tooltipDescription: PRODUCTION_STATUS_DELETED_TOOLTIP_MESSAGE,
  },
};

export function getLiveProductionOrders<T extends { status: ProductionOrderStatus }>(productionOrders: Array<T>) {
  return productionOrders.filter(({ status }) => status !== ProductionOrderStatus.Deleted);
}

export const PRODUCTION_ORDER_STATUSES = Object.keys(
  translatedEnums.ProductionOrderStatus,
) as Array<ProductionOrderStatus>;

export function getProductionOrderStatusDisplay(status: ProductionOrderStatus): TStatusDisplay {
  return { statusText: translatedEnums.ProductionOrderStatus[status], ...PRODUCTION_ORDER_STATUS_STYLES[status] };
}

export interface TProductionOrderStatusInput {
  deletedAt: Date | null;
  quantity: number | null;
  sellOrderLine?: { deletedAt: Date | null; sellOrder?: { deletedAt: Date | null } | null } | null;
  producedQuantity: number;
  isActiveOnMachine: boolean;
  needsTreatment: boolean;
  sentQuantity: number;
  receivedQuantity: number;
}

const PRODUCTION_FINISHED_STATUSES = [
  ProductionOrderStatus.PendingTreatment,
  ProductionOrderStatus.InTreatment,
  ProductionOrderStatus.Completed,
];

export function isProductionFinished(status: ProductionOrderStatus): boolean {
  return PRODUCTION_FINISHED_STATUSES.includes(status);
}

export function computeProductionOrderStatus(productionOrder: TProductionOrderStatusInput): ProductionOrderStatus {
  if (productionOrder.deletedAt !== null) {
    return ProductionOrderStatus.Deleted;
  }
  if (productionOrder.sellOrderLine?.deletedAt != null) {
    return ProductionOrderStatus.SellOrderLineDeleted;
  }
  if (productionOrder.sellOrderLine?.sellOrder?.deletedAt != null) {
    return ProductionOrderStatus.SellOrderDeleted;
  }

  const { producedQuantity, quantity, isActiveOnMachine } = productionOrder;
  // Without a quantity there is no target to reach, so it is done once a machine finishes it having produced something
  const isProduced = quantity !== null ? producedQuantity >= quantity : producedQuantity > 0 && !isActiveOnMachine;
  if (!isProduced) {
    return isActiveOnMachine ? ProductionOrderStatus.InProduction : ProductionOrderStatus.Pending;
  }

  if (productionOrder.needsTreatment) {
    if (productionOrder.sentQuantity > productionOrder.receivedQuantity) {
      return ProductionOrderStatus.InTreatment;
    }
    if (producedQuantity > productionOrder.sentQuantity) {
      return ProductionOrderStatus.PendingTreatment;
    }
  }
  return ProductionOrderStatus.Completed;
}

// Producing more than asked leaves nothing pending, and without a quantity there is nothing to count down
export function getProductionOrderPendingQuantity(quantity: number | null, producedQuantity: number | undefined) {
  return quantity === null ? null : Math.max(quantity - (producedQuantity ?? 0), 0);
}

export const DEFAULT_QUALITY_CONTROL_MIN_QUANTITY = 500;

export const hasDefaultQualityControl = (quantity: unknown) =>
  typeof quantity === "number" && quantity >= DEFAULT_QUALITY_CONTROL_MIN_QUANTITY;
