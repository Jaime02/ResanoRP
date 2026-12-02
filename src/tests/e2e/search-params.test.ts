import { expect } from "@playwright/test";

import {
  BUTTON_CREATE_PART_TEST_ID,
  BUTTON_PRINT_TAG_TEST_ID,
  DIALOG_TAG_PRINT_CONTENT_TEST_ID,
  TABLE_DELIVERY_NOTE_LINE_TEST_ID,
} from "@/lib/test-ids";
import { mockDeliveryNoteLines, mockParts } from "@/tests/mock-data";
import { getTableRowByTestId } from "@/tests/utils/components/table";
import { test } from "@/tests/utils/fixtures";
import { PartTab } from "@/types";

test("the url keeps no params that its page does not use", async ({ page }) => {
  const partPath = `/part/${mockParts[0].id}`;
  const priceCalculatorPath = `/price-calculator/${mockParts[0].id}?tab=${PartTab.Prices}`;

  await test.step("the params of a dialog in a hidden tab are dropped", async () => {
    for (const [url, cleanUrl] of [
      ["/maintenance?createCoating=true", "/maintenance"],
      ["/backoffice?createUser=true", "/backoffice"],
      [`${partPath}?createBlueprint=true`, partPath],
      [`${priceCalculatorPath}&createPartComponent=true`, priceCalculatorPath],
    ]) {
      await page.goto(url);
      await expect(page).toHaveURL(cleanUrl);
    }
  });

  await test.step("creating an Artículo from another one does not copy its params", async () => {
    await page.goto(`${partPath}?tab=${PartTab.Prices}`);
    await page.getByTestId(BUTTON_CREATE_PART_TEST_ID).click();
    await expect(page).toHaveURL("/part?createPart=true");
  });

  await test.step("reloading an Albarán does not open the tag dialog again", async () => {
    const line = mockDeliveryNoteLines.find((deliveryNoteLine) => deliveryNoteLine.quantity > 0)!;
    const deliveryNotePath = `/delivery-note/${line.deliveryNoteId}`;
    const buttonPrintTag = getTableRowByTestId(page.getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID), line.id).getByTestId(
      BUTTON_PRINT_TAG_TEST_ID,
    );
    const dialogPrintTag = page.getByTestId(DIALOG_TAG_PRINT_CONTENT_TEST_ID);
    await page.goto(deliveryNotePath);
    await buttonPrintTag.click();
    await expect(dialogPrintTag).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(deliveryNotePath);
    await expect(buttonPrintTag).toBeVisible();
    await expect(dialogPrintTag).not.toBeVisible();
  });
});
