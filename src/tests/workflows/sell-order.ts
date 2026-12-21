import fs from "node:fs";

import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import { getSellOrderPath } from "@/files/sell-order";
import {
  BUTTON_ADD_SELL_ORDER_LINE_TEST_ID,
  BUTTON_DELETE_SELL_ORDER_FILE_TEST_ID,
  BUTTON_DELETE_SELL_ORDER_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_DOWNLOAD_SELL_ORDER_FILE_TEST_ID,
  BUTTON_RESTORE_SELL_ORDER_TEST_ID,
  BUTTON_SELL_ORDER_FILE_TEST_ID,
  BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID,
  DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_SELL_ORDER_FILE_CONTENT_TEST_ID,
  FORM_SELL_ORDER_TEST_ID,
  PICKER_PART_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
} from "@/lib/test-ids";
import { FILE_LABEL } from "@/messages/common";
import {
  SELL_ORDER_DELETED_MESSAGE,
  SELL_ORDER_EDITED_MESSAGE,
  SELL_ORDER_FILE_DELETED_MESSAGE,
  SELL_ORDER_LINE_DELETED_MESSAGE,
  SELL_ORDER_LINE_EDITED_MESSAGE,
} from "@/messages/sell-order";
import { openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { setInputFiles } from "@/tests/utils/components/file-input";
import { InputElementType, assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import { openPartPicker } from "@/tests/utils/components/picker";
import { getTableRowByTestId } from "@/tests/utils/components/table";
import { expectSingleSuccessToast, expectSingleToast } from "@/tests/utils/components/toast";
import { countProcedureRequests, holdRequestWhile } from "@/tests/utils/trpc";

export async function workflowDeleteSellOrder(page: Page, sellOrderId: number) {
  await page.goto(`/sell-order/${sellOrderId}`);

  let dbSellOrder = await getSellOrderById(sellOrderId);
  expect(dbSellOrder).toBeDefined();
  expect(dbSellOrder!.deletedAt).toBeNull();

  const buttonDeleteSellOrder = page.getByTestId(BUTTON_DELETE_SELL_ORDER_TEST_ID);
  const buttonRestoreSellOrder = page.getByTestId(BUTTON_RESTORE_SELL_ORDER_TEST_ID);

  await expect(buttonDeleteSellOrder).toBeVisible();
  await expect(buttonDeleteSellOrder).toBeEnabled();

  await openAndConfirmAlertDialog(page, buttonDeleteSellOrder, DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
  await expectSingleSuccessToast(page, SELL_ORDER_DELETED_MESSAGE);

  await expect(buttonDeleteSellOrder).toBeHidden();
  await expect(buttonRestoreSellOrder).toBeVisible();
  await expect(buttonRestoreSellOrder).toBeEnabled();

  dbSellOrder = await getSellOrderById(sellOrderId);
  expect(dbSellOrder?.deletedAt).toBeInstanceOf(Date);
}

export async function workflowOpenSellOrder(page: Page, sellOrderId: number) {
  await page.goto(`/sell-order/${sellOrderId}`);
  const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
  await assertFormLoaded(formSellOrder);
  return formSellOrder;
}

export async function workflowSubmitSellOrder(page: Page, toastTitle: string) {
  await page.getByTestId(BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID).click();
  await expectSingleSuccessToast(page, toastTitle);
}

export async function workflowUploadSellOrderFile(page: Page, filePath: string) {
  await setInputFiles(page, getFormInputByLabel(page, FILE_LABEL, InputElementType.File), filePath);
  await workflowSubmitSellOrder(page, SELL_ORDER_EDITED_MESSAGE);
}

export const getSellOrderFilePath = async (sellOrderId: number) =>
  getSellOrderPath({ checkIfFileExists: true, logErrors: false, sellOrderId });

export async function workflowOpenSellOrderFile(page: Page, buttonFile: Locator) {
  await expect(buttonFile).toBeEnabled();
  await buttonFile.click();
  const dialogFile = page.getByTestId(DIALOG_SELL_ORDER_FILE_CONTENT_TEST_ID);
  await expect(dialogFile).toBeVisible();
  return dialogFile;
}

// A file that is not saved can only be viewed, the server has nothing to download, print or delete
export async function workflowPreviewPickedSellOrderFile(page: Page, fileName: string) {
  const dialogFile = await workflowOpenSellOrderFile(
    page,
    page.getByTestId(FORM_SELL_ORDER_TEST_ID).getByTestId(BUTTON_SELL_ORDER_FILE_TEST_ID),
  );
  await expect(dialogFile).toContainText(fileName);
  await expect(dialogFile.getByTestId(BUTTON_DOWNLOAD_SELL_ORDER_FILE_TEST_ID)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialogFile).not.toBeVisible();
}

// The download goes through the same URL the PDF viewer loads, so it checks what the user sees
export async function workflowDownloadSellOrderFile(page: Page, dialogFile: Locator, sellOrderId: number) {
  const downloadPromise = page.waitForEvent("download");
  await dialogFile.getByTestId(BUTTON_DOWNLOAD_SELL_ORDER_FILE_TEST_ID).click();
  const download = await downloadPromise;

  const { fileUploadedAt } = (await getSellOrderById(sellOrderId))!;
  const url = new URL(download.url());
  expect(download.suggestedFilename()).toBe(`Pedido de venta ${sellOrderId}.pdf`);
  expect(url.pathname).toBe(`/api/files/sell-order/${sellOrderId}`);
  expect(url.searchParams.get("uploadedAt")).toBe(String(fileUploadedAt!.getTime()));
  expect(
    fs.readFileSync(await download.path()).equals(fs.readFileSync((await getSellOrderFilePath(sellOrderId))!)),
  ).toBe(true);
  return url.href;
}

export async function workflowDeleteSellOrderFile(
  page: Page,
  dialogFile: Locator,
  expectedErrorMessage?: string | RegExp,
) {
  await openAndConfirmAlertDialog(
    page,
    dialogFile.getByTestId(BUTTON_DELETE_SELL_ORDER_FILE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );
  await (expectedErrorMessage === undefined
    ? expectSingleSuccessToast(page, SELL_ORDER_FILE_DELETED_MESSAGE)
    : expectSingleToast(page, expectedErrorMessage));
}

export async function workflowOpenCreateSellOrderLine(page: Page, sellOrderId: number) {
  await workflowOpenSellOrder(page, sellOrderId);

  const buttonAddLine = page.getByTestId(BUTTON_ADD_SELL_ORDER_LINE_TEST_ID);
  await expect(buttonAddLine).toBeVisible();
  await expect(buttonAddLine).toBeEnabled();
  await buttonAddLine.click();

  const dialogCreateSellOrderLine = page.getByTestId(DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID);
  await assertFormLoaded(dialogCreateSellOrderLine);
  return dialogCreateSellOrderLine;
}

// The Pedido de venta has to be opened already, so the test can assert it before the Línea is deleted
export async function workflowDeleteSellOrderLine(page: Page, sellOrderLineId: number) {
  const rowSellOrderLine = getTableRowByTestId(page.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), sellOrderLineId);
  await expect(rowSellOrderLine).toBeVisible();

  await openAndConfirmAlertDialog(
    page,
    rowSellOrderLine.getByTestId(BUTTON_DELETE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );
  await expectSingleSuccessToast(page, SELL_ORDER_LINE_DELETED_MESSAGE);

  expect((await getSellOrderLineById(sellOrderLineId))?.deletedAt).toBeInstanceOf(Date);
  return rowSellOrderLine;
}

export async function workflowOpenSellOrderLinePartPicker(page: Page, sellOrderId: number) {
  const dialogCreateSellOrderLine = await workflowOpenCreateSellOrderLine(page, sellOrderId);
  const { tablePickerPart } = await openPartPicker(page, dialogCreateSellOrderLine.getByTestId(PICKER_PART_TEST_ID));
  return tablePickerPart;
}

export async function workflowEditSellOrderLineCell(page: Page, input: Locator, value: string) {
  await input.clear();
  await input.pressSequentially(value);
  const countUpdates = await countProcedureRequests(page, "sellOrderLine.update");
  await holdRequestWhile({
    page,
    procedurePath: "sellOrderLine.update",
    send: async () => input.press("Enter"),
    // A second edit of the cell could reach the server before this one and be overwritten by it, and leaving the cell
    // again must not send the same edit twice
    meanwhile: async () => {
      await expect(input).not.toBeEditable();
      await input.click();
      await input.press("Tab");
    },
  });
  await expectSingleSuccessToast(page, SELL_ORDER_LINE_EDITED_MESSAGE);
  await expect(input).toBeEditable();
  expect(await countUpdates()).toBe(1);
}

export async function workflowOpenSellOrderLineRow(page: Page, sellOrderLine: { id: number; sellOrderId: number }) {
  const formSellOrder = await workflowOpenSellOrder(page, sellOrderLine.sellOrderId);
  const row = getTableRowByTestId(formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), sellOrderLine.id);
  await expect(row).toBeVisible();
  return row;
}
