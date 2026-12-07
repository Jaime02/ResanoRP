import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  BUTTON_CLEAR_TEST_ID,
  BUTTON_TRIGGER_TEST_ID,
  COMBOBOX_INPUT_FILTER_TEST_ID,
  COMBOBOX_LIST_TEST_ID,
} from "@/lib/test-ids";

export function getComboboxOptions(page: Page) {
  return page.getByTestId(COMBOBOX_LIST_TEST_ID).locator("[role='option']");
}

export async function openCombobox(combobox: Locator) {
  const list = combobox.page().getByTestId(COMBOBOX_LIST_TEST_ID);
  // A popup that is still closing would be taken for this one
  await expect(list).toHaveCount(0);
  await combobox.getByTestId(BUTTON_TRIGGER_TEST_ID).click();
  await expect(list).toBeAttached();
  await expect(combobox).not.toHaveAttribute("data-loading");
}

export async function closeCombobox(page: Page) {
  const inputFilter = page.getByTestId(COMBOBOX_INPUT_FILTER_TEST_ID);
  // A quick click can leave the trigger focused, and Escape from it closes the surrounding dialog along with the list
  if ((await inputFilter.count()) > 0) {
    await inputFilter.press("Escape");
  } else {
    await page.keyboard.press("Escape");
  }
  await expect(page.getByTestId(COMBOBOX_LIST_TEST_ID)).toHaveCount(0);
}

// The filter is missing from an empty list and read-only on a short one. Wait for the options before calling it
async function filterComboboxOptions(page: Page, value: string) {
  const inputFilter = page.getByTestId(COMBOBOX_INPUT_FILTER_TEST_ID);
  const isFilterable = (await inputFilter.count()) > 0 && (await inputFilter.isEditable());
  if (isFilterable) {
    await inputFilter.fill(value);
  }
  return isFilterable;
}

export async function assertComboboxOptionsCount(page: Page, expectedCount: number) {
  await expect(getComboboxOptions(page)).toHaveCount(expectedCount);
}

export async function assertComboboxOptionTexts(page: Page, expectedTexts: Array<string>) {
  await expect(getComboboxOptions(page)).toHaveText(expectedTexts);
}

export async function clickInComboboxOption(page: Page, optionText: string) {
  await getComboboxOptions(page).filter({ hasText: optionText }).click();
  await expect(page.getByTestId(COMBOBOX_LIST_TEST_ID)).toHaveCount(0);
}

export async function assertComboboxOptionNotOffered(page: Page, optionText: string) {
  const options = getComboboxOptions(page);
  await expect(options.first()).toBeVisible();
  const isFiltered = await filterComboboxOptions(page, optionText);
  await expect(isFiltered ? options : options.filter({ hasText: optionText })).toHaveCount(0);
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
  await expect(getComboboxOptions(page).first()).toBeVisible();
  if (await filterComboboxOptions(page, optionText)) {
    await assertComboboxOptionsCount(page, 1);
  }
  await clickInComboboxOption(page, optionText);
  if (expectedValue !== undefined) {
    await assertComboboxValue(combobox, expectedValue);
  }
}
