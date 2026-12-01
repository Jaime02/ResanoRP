import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { BUTTON_ACTION_TEST_ID, BUTTON_CLOSE_TEST_ID } from "@/lib/test-ids";

export async function closeDialog(dialog: Locator) {
  await dialog.getByTestId(BUTTON_CLOSE_TEST_ID).click();
  await expect(dialog).not.toBeVisible();
}

export async function openAndConfirmAlertDialog(page: Page, trigger: Locator, dialogContentId: string) {
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeEnabled();
  await trigger.click();

  const dialog = page.getByTestId(dialogContentId);
  await expect(dialog).toBeVisible();

  const buttonAction = dialog.getByTestId(BUTTON_ACTION_TEST_ID);
  await expect(buttonAction).toBeVisible();
  await buttonAction.click();

  await expect(dialog).not.toBeVisible();
}
