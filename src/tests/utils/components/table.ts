import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";

import {
  BUTTON_RESIZE_TEST_ID_PREFIX,
  DIV_DISABLED_MESSAGE_TEST_ID,
  EDITABLE_CELL_INPUT_TEST_ID,
  INPUT_PART_PRICE_TEST_ID,
  TR_NO_DATA_TEST_ID,
  TR_SKELETON_TEST_ID,
  getInputFilterTestId,
} from "@/lib/test-ids";
import type { FIRST_PAGE_LABEL, LAST_PAGE_LABEL, PREVIOUS_PAGE_LABEL } from "@/messages/common";
import { NEXT_PAGE_LABEL } from "@/messages/common";

type TTablePagerButtonName =
  | typeof FIRST_PAGE_LABEL
  | typeof PREVIOUS_PAGE_LABEL
  | typeof NEXT_PAGE_LABEL
  | typeof LAST_PAGE_LABEL;

export function getTablePagerButton(table: Locator, name: TTablePagerButtonName): Locator {
  return table.locator("xpath=preceding-sibling::div[1]").getByRole("button", { exact: true, name });
}

// hasText matches substrings, so looking up "Cromado" would also find the row of "CROMADOS"
export function filterByExactText(elements: Locator, text: string): Locator {
  return elements.filter({ has: elements.page().getByText(text, { exact: true }) });
}

// Real data spreads the rows over pages of 10, so the row is looked for from the current page onwards
export async function findTableRow(table: Locator, row: Locator): Promise<Locator> {
  const buttonNextPage = getTablePagerButton(table, NEXT_PAGE_LABEL);
  const pageLabel = table.locator("xpath=preceding-sibling::div[1]").getByText(/^Página \d+ de \d+$/);
  await expect(getTableRows(table).or(getTableNoDataRow(table)).first()).toBeVisible();
  while (!(await row.isVisible()) && (await buttonNextPage.isVisible()) && (await buttonNextPage.isEnabled())) {
    const currentPageLabel = await pageLabel.innerText();
    await buttonNextPage.click();
    await expect(pageLabel).not.toHaveText(currentPageLabel);
    await expect(getTableSkeletonRows(table)).toHaveCount(0);
  }
  await expect(row).toBeVisible();
  return row;
}

export async function findTableRowByText(table: Locator, text: string): Promise<Locator> {
  return findTableRow(table, filterByExactText(getTableRows(table), text));
}

export function getTableRows(table: Locator): Locator {
  return table.locator(
    `:scope > table > tbody > tr[data-row-type='row']:not([data-testid='${TR_NO_DATA_TEST_ID}'], [data-testid='${TR_SKELETON_TEST_ID}'])`,
  );
}

export function getTableRowByTestId(table: Locator, id: number): Locator {
  return table.locator(`:scope > table > tbody > tr[data-testid='${id}'][data-row-type='row']`);
}

export function getTableSubrowById(table: Locator, id: number): Locator {
  return table.locator(`:scope > table > tbody > tr[data-testid='${id}'][data-row-type='subrow']`);
}

export function getTableSkeletonRows(table: Locator): Locator {
  return table.locator(`:scope > table > tbody > tr[data-testid='${TR_SKELETON_TEST_ID}']`);
}

export function getTableNoDataRow(table: Locator): Locator {
  return table.locator(`:scope > table > tbody > tr[data-testid='${TR_NO_DATA_TEST_ID}']`);
}

export function getTableHeaderCells(table: Locator): Locator {
  return table.locator(":scope > table > thead > tr > th");
}

export function getTableResizeHandles(table: Locator): Locator {
  return getTableHeaderCells(table).locator(`[data-testid^='${BUTTON_RESIZE_TEST_ID_PREFIX}']`);
}

export function getEditableCellById(row: Locator, testId: string): Locator {
  return row.getByTestId(testId).getByTestId(EDITABLE_CELL_INPUT_TEST_ID);
}

export function getPartPriceInput(row: Locator, testId: string): Locator {
  return row.getByTestId(testId).getByTestId(INPUT_PART_PRICE_TEST_ID);
}

export function getDivDisabledMessage(table: Locator): Locator {
  return table.locator(`:scope > div[data-testid='${DIV_DISABLED_MESSAGE_TEST_ID}']`);
}

export function getTableRowByPosition(table: Locator, position: number): Locator {
  return getTableRows(table).nth(position);
}

// Counts every row of the table, not only the ones of the current page
export async function assertTableRowCount(table: Locator, count: number, options?: { timeout?: number }) {
  await expect(table.locator(":scope > table")).toHaveAttribute("data-row-count", String(count), options);
  if (count === 0) await expect(getTableNoDataRow(table)).toBeVisible();
}

/** Another text empties the table first, so that it is this text which finds the row */
export async function expectFilterFindsRow(table: Locator, columnId: string, text: string, rowId: number) {
  const input = table.getByTestId(getInputFilterTestId(columnId));
  await input.fill(text.repeat(2));
  await assertTableRowCount(table, 0);
  await input.fill(text);
  await expect(getTableRowByTestId(table, rowId)).toBeVisible();
}

export async function getElementCenter(element: Locator): Promise<{ x: number; y: number }> {
  const box = await element.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

// Rows fade into their hover colour, so the colour is read again until two reads in a row agree
export async function getSettledBackgroundColor(element: Locator): Promise<string> {
  let previous: string | undefined;
  let current: string | undefined;
  await expect
    .poll(
      async () => {
        previous = current;
        current = await element.evaluate((node) => getComputedStyle(node).backgroundColor);
        return current === previous;
      },
      { intervals: [200] },
    )
    .toBe(true);
  return current!;
}
