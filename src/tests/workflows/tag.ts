import fs from "node:fs";

import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { getPartTagFileUrl, getPartTagName, getTagSellOrderQuantityText } from "@/lib/part-tag";
import type { PartTagSource } from "@/lib/part-tag";
import {
  BUTTON_ADD_TAG_GROUP_TEST_ID,
  BUTTON_PRINT_TAG_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_TAG_QUANTITY_WARNING_TEST_ID,
  DIALOG_TAG_PRINT_CONTENT_TEST_ID,
  INPUT_TAG_PART_QUANTITY_TEST_ID,
  SPAN_TAG_LINES_QUANTITY_TEST_ID,
} from "@/lib/test-ids";
import { SELL_ORDER_LABEL } from "@/messages/sell-order";
import { readPdfPagesTexts } from "@/tests/utils/pdf";
import { expectPrintedByBrowser } from "@/tests/workflows/printer";

// The labels of a tag are uppercased by its style, so they are compared ignoring the case. Without a value, the field
// is not on the tag
export function expectTagField(tag: string, label: string, value: string | number | null | undefined) {
  if (value === null || value === undefined) {
    expect(tag.toLowerCase()).not.toContain(label.toLowerCase());
  } else {
    expect(tag.toLowerCase()).toContain(`${label} ${value}`.toLowerCase());
  }
}

// A tag of a single Pedido names it, while a tag shared by several Pedidos lists them in rows
export function getTagSellOrderText(reference: string, quantity: number, sellOrderCount: number) {
  return `${sellOrderCount === 1 ? `${SELL_ORDER_LABEL}: ` : ""}${reference} ${getTagSellOrderQuantityText(quantity, sellOrderCount)}`;
}

// Every print names its tag file after what it is printed for and a random id, so a print is found by the start of its
// name
export function getTagNamePrefix(source: PartTagSource, id: number) {
  return getPartTagName(source, id, "");
}

export function expectNoTagFile(tagNamePrefix: string) {
  expect(fs.readdirSync(process.env.TAGS_ROOT_PATH!).filter((file) => file.startsWith(tagNamePrefix))).toEqual([]);
}

// The server deletes a tag once it is served, so its text is read from the response of the browser print and the file
// on disk has to be gone
export async function expectTagPrintedByBrowser(page: Page, buttonPrint: Locator, tagNamePrefix: string) {
  const tagUrl = getPartTagFileUrl(tagNamePrefix);
  // The iframe is removed right after printing, which discards the body of its response, so it is read on its way
  const routeUrl = (url: URL) => url.pathname.startsWith(tagUrl);
  let resolveTagPdf: (tagPdf: Buffer) => void = () => {};
  const tagPdf = new Promise<Buffer>((resolve) => (resolveTagPdf = resolve));
  await page.route(routeUrl, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response });
    resolveTagPdf(await response.body());
  });
  await expectPrintedByBrowser(page, buttonPrint);
  // Unrouting while the handler is still fetching lets the browser request the tag again, which the server has
  // already deleted
  const tagsTexts = await readPdfPagesTexts(await tagPdf);
  await page.unroute(routeUrl);
  expectNoTagFile(tagNamePrefix);
  return tagsTexts;
}

// The dialog fills in by default a single group of one tag holding the whole quantity of the row. Given the units of
// each tag, one per input (an input per Pedido of staged lines), it prints one tag per group instead. Without
// Impresoras for tags, the browser prints it
export async function workflowPrintTag(
  page: Page,
  row: Locator,
  tagNamePrefix: string,
  {
    tagsPartQuantities,
    expectDialog,
  }: { tagsPartQuantities?: Array<Array<number>>; expectDialog?: (dialog: Locator) => Promise<void> } = {},
) {
  await row.getByTestId(BUTTON_PRINT_TAG_TEST_ID).click();

  const dialogPrintTag = page.getByTestId(DIALOG_TAG_PRINT_CONTENT_TEST_ID);
  const buttonSubmit = dialogPrintTag.getByTestId(BUTTON_SUBMIT_TEST_ID);
  await expect(dialogPrintTag).toBeVisible();
  const linesQuantity = dialogPrintTag.getByTestId(SPAN_TAG_LINES_QUANTITY_TEST_ID);
  await expect(linesQuantity).toHaveAttribute("data-matches", "true");
  await expectDialog?.(dialogPrintTag);
  const inputs = dialogPrintTag.getByTestId(INPUT_TAG_PART_QUANTITY_TEST_ID);
  for (const [index, partQuantities] of (tagsPartQuantities ?? []).entries()) {
    if (index > 0) {
      await dialogPrintTag.getByTestId(BUTTON_ADD_TAG_GROUP_TEST_ID).click();
    }
    for (const [sellOrder, partQuantity] of partQuantities.entries()) {
      const inputPartQuantity = inputs.nth(index * partQuantities.length + sellOrder);
      await inputPartQuantity.fill(String(partQuantity));
      await expect(inputPartQuantity).toHaveValue(String(partQuantity));
    }
  }
  if (tagsPartQuantities !== undefined) {
    const total = tagsPartQuantities.flat().reduce((sum, partQuantity) => sum + partQuantity, 0);
    const matches = total === Number(await linesQuantity.getAttribute("data-quantity"));
    await expect(linesQuantity).toHaveAttribute("data-matches", String(matches));
    await expect(dialogPrintTag.getByTestId(BUTTON_TAG_QUANTITY_WARNING_TEST_ID)).toBeVisible({ visible: !matches });
  }
  const tagsTexts = await expectTagPrintedByBrowser(page, buttonSubmit, tagNamePrefix);

  await expect(dialogPrintTag).not.toBeVisible();
  return tagsTexts;
}
