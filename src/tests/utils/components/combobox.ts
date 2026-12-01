import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  BUTTON_CLEAR_TEST_ID,
  BUTTON_TRIGGER_TEST_ID,
  COMBOBOX_INPUT_FILTER_TEST_ID,
  COMBOBOX_LIST_TEST_ID,
} from "@/lib/test-ids";

export async function openCombobox(combobox: Locator) {
  await combobox.getByTestId(BUTTON_TRIGGER_TEST_ID).click();
}

export async function fillComboboxFilter(page: Page, value: string) {
  await page.getByTestId(COMBOBOX_INPUT_FILTER_TEST_ID).fill(value);
}

export async function assertComboboxOptionsCount(page: Page, expectedCount: number) {
  await expect(page.getByTestId(COMBOBOX_LIST_TEST_ID).locator("[role='option']")).toHaveCount(expectedCount);
}

export async function assertComboboxOptionTexts(page: Page, expectedTexts: Array<string>) {
  await expect(page.getByTestId(COMBOBOX_LIST_TEST_ID).locator("[role='option']")).toHaveText(expectedTexts);
}

export async function clickInComboboxOption(page: Page, optionText: string) {
  await page.getByTestId(COMBOBOX_LIST_TEST_ID).locator("[role='option']", { hasText: optionText }).click();
}

export function getClearComboboxButton(combobox: Locator): Locator {
  return combobox.getByTestId(BUTTON_CLEAR_TEST_ID);
}

export async function assertComboboxValue(combobox: Locator, expectedValue: string | null) {
  await expect(combobox).not.toHaveAttribute("data-loading");
  if (expectedValue === null) {
    await expect(combobox).not.toHaveAttribute("data-value");
    return;
  }
  await expect(combobox).toHaveAttribute("data-value", expectedValue);
}

export async function selectComboboxOption(page: Page, combobox: Locator, optionText: string, expectedValue?: string) {
  await openCombobox(combobox);
  await fillComboboxFilter(page, optionText);
  await assertComboboxOptionsCount(page, 1);
  await clickInComboboxOption(page, optionText);
  if (expectedValue !== undefined) {
    await assertComboboxValue(combobox, expectedValue);
  }
}
