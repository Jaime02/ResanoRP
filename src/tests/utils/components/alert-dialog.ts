import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { BUTTON_ACTION_TEST_ID, BUTTON_CANCEL_TEST_ID, BUTTON_CLOSE_TEST_ID } from "@/lib/test-ids";

export async function closeDialog(dialog: Locator) {
  await dialog.getByTestId(BUTTON_CLOSE_TEST_ID).click();
  await expect(dialog).not.toBeVisible();
}

// Closing clears the url a dialog is built from, and the values it shows must not change while it fades out.
// Read on every frame, as the fade out is too short for a retried assertion to tell them apart
export async function closeDialogKeepingItsContents(dialog: Locator) {
  const recording = await dialog.evaluateHandle((element) => {
    const recorded = { contents: new Set<string>(), isClosed: false };
    const record = () => {
      if (!element.isConnected) {
        recorded.isClosed = true;
        return;
      }
      const inputValues = [...element.querySelectorAll("input")].map((input) => input.value);
      recorded.contents.add([(element as HTMLElement).innerText, ...inputValues].join("\n"));
      requestAnimationFrame(record);
    };
    record();
    return recorded;
  });
  await closeDialog(dialog);
  await expect.poll(async () => recording.evaluate((recorded) => recorded.isClosed)).toBe(true);
  expect(await recording.evaluate((recorded) => [...recorded.contents])).toHaveLength(1);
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

export async function openAndCancelAlertDialog(page: Page, trigger: Locator, dialogContentId: string) {
  await trigger.click();
  const dialog = page.getByTestId(dialogContentId);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(BUTTON_CANCEL_TEST_ID).click();
  await expect(dialog).not.toBeVisible();
}
