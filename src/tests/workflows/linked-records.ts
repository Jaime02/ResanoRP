import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { getProductionOrderStatusDisplay } from "@/lib/production-order";
import {
  BUTTON_DELIVERY_NOTE_TEST_ID,
  BUTTON_PRODUCTION_ORDER_TEST_ID,
  POPOVER_TRIGGER_TEST_ID,
  getButtonLinkDeliveryNoteTestId,
  getButtonLinkProductionOrderTestId,
} from "@/lib/test-ids";
import { DELIVERY_NOTES_COUNT_LABEL } from "@/messages/delivery-note";
import { PRODUCTION_ORDERS_COUNT_LABEL } from "@/messages/production-order";
import { ProductionOrderStatus } from "@/schemas/production-order";
import { getPopoverContent, openPopover } from "@/tests/utils/components/popover";

interface LinkedRecordsExpectation {
  singleTestId: string;
  getLinkTestId: (id: number) => string;
  countLabel: (count: number) => string;
  ids: Array<number>;
}

export const getProductionOrderLinks = (ids: Array<number>): LinkedRecordsExpectation => ({
  singleTestId: BUTTON_PRODUCTION_ORDER_TEST_ID,
  getLinkTestId: getButtonLinkProductionOrderTestId,
  countLabel: PRODUCTION_ORDERS_COUNT_LABEL,
  ids,
});

export const getDeliveryNoteLinks = (ids: Array<number>): LinkedRecordsExpectation => ({
  singleTestId: BUTTON_DELIVERY_NOTE_TEST_ID,
  getLinkTestId: getButtonLinkDeliveryNoteTestId,
  countLabel: DELIVERY_NOTES_COUNT_LABEL,
  ids,
});

// With several records the popover is left open, for the test to look into it and close it
export async function workflowExpectLinkedRecords(
  page: Page,
  cell: Locator,
  { singleTestId, getLinkTestId, countLabel, ids }: LinkedRecordsExpectation,
) {
  const trigger = cell.getByTestId(POPOVER_TRIGGER_TEST_ID);
  if (ids.length < 2) {
    await expect(cell.getByTestId(singleTestId)).toHaveCount(ids.length);
    await expect(trigger).toHaveCount(0);
    return null;
  }
  await expect(trigger).toHaveText(countLabel(ids.length));
  await expect(cell.getByTestId(singleTestId)).toHaveCount(0);
  await openPopover(trigger);
  const popover = getPopoverContent(page);
  for (const id of ids) {
    await expect(popover.getByTestId(getLinkTestId(id)).first()).toBeVisible();
  }
  return { trigger, popover };
}

export async function expectPendingProductionOrderDetails(popover: Locator, quantity: number | null) {
  await expect(popover).toContainText(getProductionOrderStatusDisplay(ProductionOrderStatus.Pending).statusText);
  await expect(popover).toContainText(quantity === null ? "0" : `0/${quantity}`);
  await expect(popover).not.toContainText("0/null");
}
