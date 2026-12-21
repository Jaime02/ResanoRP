import { BoltIcon } from "lucide-react";

import LinkedRecords from "@/components/linked-records";
import { TableCellStatus } from "@/components/table/table-status";
import ButtonLink from "@/components/ui/button-link";
import { getProductionOrderStatusDisplay } from "@/lib/production-order";
import { BUTTON_PRODUCTION_ORDER_TEST_ID, getButtonLinkProductionOrderTestId } from "@/lib/test-ids";
import { PRODUCTION_ORDERS_COUNT_LABEL, PRODUCTION_ORDER_LINK_LABEL } from "@/messages/production-order";
import type { useQueryProductionOrderStatusesBySellOrderLineIds } from "@/queries/production-order";

export type TLineProductionOrder = ReturnType<typeof useQueryProductionOrderStatusesBySellOrderLineIds>["data"][number];

export default function CellProductionOrders({ productionOrders }: { productionOrders: Array<TLineProductionOrder> }) {
  return (
    <LinkedRecords
      countLabel={PRODUCTION_ORDERS_COUNT_LABEL}
      records={productionOrders.map((productionOrder) => ({
        id: productionOrder.id,
        link: (
          <ButtonLink
            testId={
              productionOrders.length === 1
                ? BUTTON_PRODUCTION_ORDER_TEST_ID
                : getButtonLinkProductionOrderTestId(productionOrder.id)
            }
            to="/production-order/$id"
            params={{ id: productionOrder.id }}
            showExternalLinkIcon={false}
          >
            <BoltIcon /> {PRODUCTION_ORDER_LINK_LABEL(productionOrder.id)}
          </ButtonLink>
        ),
        detail: (
          <>
            <TableCellStatus {...getProductionOrderStatusDisplay(productionOrder.status)} />
            <span>
              {productionOrder.totalProducedQuantity}
              {productionOrder.quantity !== null && `/${productionOrder.quantity}`}
            </span>
          </>
        ),
      }))}
    />
  );
}
