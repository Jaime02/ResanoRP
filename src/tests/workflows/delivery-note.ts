import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import { getDeliveryNote } from "@/db/functions/delivery-note";
import {
  getDeliveryNoteLinesByDeliveryNoteId,
  getSellOrderLineDeliveredQuantity,
} from "@/db/functions/delivery-note-line";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import { getPendingQuantity } from "@/lib/sell-order-line";
import {
  BUTTON_ADD_DELIVERY_NOTE_LINE_TEST_ID,
  BUTTON_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_SUBMIT_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID,
  BUTTON_SUBMIT_FORM_DELIVERY_NOTE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  CHECKBOX_CUSTOM_LINE_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  COMBOBOX_DELIVERY_NOTE_TEST_ID,
  DIALOG_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_CONTENT_TEST_ID,
  DIALOG_CREATE_DELIVERY_NOTE_LINE_TEST_ID,
  DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  TABLE_DELIVERY_NOTE_LINE_TEST_ID,
  TABLE_DELIVERY_NOTE_TEST_ID,
  TABLE_PENDING_SELL_ORDERS_TEST_ID,
  TABLE_STAGED_SELL_ORDER_LINES_TEST_ID,
} from "@/lib/test-ids";
import { CLIENT_LABEL, DATE_LABEL, DESCRIPTION_LABEL, PRICE_LABEL, QUANTITY_LABEL } from "@/messages/common";
import {
  DELIVERY_NOTE_DELETED_DESCRIPTION,
  DELIVERY_NOTE_DELETED_MESSAGE,
  LINES_ADDED_TO_DELIVERY_NOTE_MESSAGE,
} from "@/messages/delivery-note";
import { getTestId } from "@/tests/utils/components";
import { openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { assertComboboxValue, selectComboboxOption } from "@/tests/utils/components/combobox";
import { selectDateInputDate } from "@/tests/utils/components/date-input";
import { InputElementType, assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import { getEditableCellById, getTableRowByTestId, getTableRows } from "@/tests/utils/components/table";
import { expectSingleSuccessOrErrorToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { getProductionOrders, getSellOrderLinesByDeliveryNoteId } from "@/tests/utils/db-readers";
import type { BaseClient } from "@/types/client";

export async function workflowDeleteDeliveryNote(page: Page, deliveryNoteId: number, { isPageOpen = false } = {}) {
  if (!isPageOpen) await page.goto("/delivery-note");
  const rowDeliveryNote = getTableRowByTestId(page.getByTestId(TABLE_DELIVERY_NOTE_TEST_ID), deliveryNoteId);
  await expect(rowDeliveryNote).toBeVisible();

  const affectedSellOrderLines = await getSellOrderLinesByDeliveryNoteId(deliveryNoteId);

  await openAndConfirmAlertDialog(
    page,
    rowDeliveryNote.getByTestId(BUTTON_DELETE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );

  await expect(rowDeliveryNote).not.toBeVisible();
  await expectSingleSuccessToast(
    page,
    DELIVERY_NOTE_DELETED_MESSAGE,
    DELIVERY_NOTE_DELETED_DESCRIPTION(deliveryNoteId),
  );
  const dbDeletedDeliveryNote = await getDeliveryNote({ id: deliveryNoteId });
  expect(dbDeletedDeliveryNote).toBeUndefined();

  expect((await getDeliveryNoteLinesByDeliveryNoteId(deliveryNoteId)).length).toBe(0);

  // The sell order lines are pending again for what the other delivery notes did not deliver of them
  for (const sellOrderLine of affectedSellOrderLines) {
    const dbSellOrderLine = await getSellOrderLineById(sellOrderLine.id);
    expect(dbSellOrderLine?.pendingQuantity).toBe(
      getPendingQuantity(sellOrderLine.quantity, await getSellOrderLineDeliveredQuantity(sellOrderLine.id)),
    );
  }
}

export async function workflowOpenEditDeliveryNote(page: Page, deliveryNoteId: number) {
  const dialogCreateEditDeliveryNote = page.getByTestId(DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID);
  await page.goto(`/delivery-note?editDeliveryNoteId=${deliveryNoteId}`);
  await expect(dialogCreateEditDeliveryNote).toBeVisible();
  await assertFormLoaded(dialogCreateEditDeliveryNote);
  // The dialog grows when the production orders of its lines arrive, which would move its fields away from the mouse
  const tableLines = dialogCreateEditDeliveryNote.getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID);
  const productionOrders = await getProductionOrders({ filters: [{ id: "deliveryNoteId", value: deliveryNoteId }] });
  for (const line of await getDeliveryNoteLinesByDeliveryNoteId(deliveryNoteId)) {
    if (!productionOrders.some((order) => order.deletedAt === null && order.sellOrderLineId === line.sellOrderLineId)) {
      continue;
    }
    await expect(getTableRowByTestId(tableLines, line.id).getByTestId("productionOrders")).not.toBeEmpty();
  }
  return dialogCreateEditDeliveryNote;
}

// Leaves the toast to the test, as the change may be rejected
export async function workflowEditDeliveryNoteLineQuantity(page: Page, deliveryNoteLineId: number, quantity: number) {
  const inputQuantity = getEditableCellById(
    getTableRowByTestId(
      page.getByTestId(DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID).getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID),
      deliveryNoteLineId,
    ),
    "quantity",
  );
  await inputQuantity.clear();
  await inputQuantity.pressSequentially(String(quantity));
  await inputQuantity.blur();
  return inputQuantity;
}

export async function workflowOpenCreateDeliveryNoteLine(page: Page) {
  const dialogCreateDeliveryNoteLine = page.getByTestId(DIALOG_CREATE_DELIVERY_NOTE_LINE_TEST_ID);
  await page.getByTestId(BUTTON_ADD_DELIVERY_NOTE_LINE_TEST_ID).click();
  await expect(dialogCreateDeliveryNoteLine).toBeVisible();
  await assertFormLoaded(dialogCreateDeliveryNoteLine);
  return dialogCreateDeliveryNoteLine;
}

export async function workflowOpenCreateDeliveryNoteForClient(page: Page, client: BaseClient) {
  await page.goto("/create-delivery-note");
  await selectComboboxOption(page, page.getByTestId(COMBOBOX_CLIENT_TEST_ID), client.name, String(client.id));
  await expect(page.getByTestId(TABLE_PENDING_SELL_ORDERS_TEST_ID)).toBeVisible();
}

export function getButtonSubmitFormDeliveryNote(page: Page) {
  return page.getByTestId(BUTTON_SUBMIT_FORM_DELIVERY_NOTE_TEST_ID);
}

export async function workflowStageSingleSellOrderLine(page: Page, sellOrderLineId: number) {
  await getTableRowByTestId(page.getByTestId(TABLE_PENDING_SELL_ORDERS_TEST_ID), sellOrderLineId)
    .getByTestId(BUTTON_SUCCESS_TEST_ID)
    .click();

  const tableStagedSellOrderLines = page.getByTestId(TABLE_STAGED_SELL_ORDER_LINES_TEST_ID);
  await expect(tableStagedSellOrderLines).toBeVisible();
  const stagedSellOrderLinesRows = getTableRows(tableStagedSellOrderLines);
  await expect(stagedSellOrderLinesRows).toHaveCount(1);
  const stagedSellOrderLineRow = stagedSellOrderLinesRows.first();
  expect(await getTestId(stagedSellOrderLineRow)).toBe(sellOrderLineId);
  return stagedSellOrderLineRow;
}

// Leaves the Línea ready to be submitted, so the test decides how it is sent
export async function workflowFillCustomDeliveryNoteLine(
  page: Page,
  line: { description: string; quantity: number; unitPrice?: string },
) {
  const dialogCreateDeliveryNoteLine = await workflowOpenCreateDeliveryNoteLine(page);

  const checkboxCustomLine = dialogCreateDeliveryNoteLine.getByTestId(CHECKBOX_CUSTOM_LINE_TEST_ID);
  await checkboxCustomLine.click();
  await expect(checkboxCustomLine).toBeChecked();
  await getFormInputByLabel(dialogCreateDeliveryNoteLine, DESCRIPTION_LABEL).fill(line.description);
  await getFormInputByLabel(dialogCreateDeliveryNoteLine, QUANTITY_LABEL, InputElementType.Number).pressSequentially(
    String(line.quantity),
  );
  if (line.unitPrice !== undefined) {
    await getFormInputByLabel(dialogCreateDeliveryNoteLine, PRICE_LABEL, InputElementType.Number).pressSequentially(
      line.unitPrice,
    );
  }
  return dialogCreateDeliveryNoteLine.getByTestId(BUTTON_SUBMIT_TEST_ID);
}

// The Líneas de pedido de venta have to be staged already
// Leaves the dialog ready to be submitted, so the test decides when it is sent
export async function workflowPrepareAppendStagedLinesToDeliveryNote(page: Page, deliveryNoteId: number) {
  const dialog = page.getByTestId(DIALOG_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_CONTENT_TEST_ID);
  const comboboxDeliveryNote = dialog.getByTestId(COMBOBOX_DELIVERY_NOTE_TEST_ID);
  await page.getByTestId(BUTTON_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID).click();
  await expect(dialog).toBeVisible();
  await selectComboboxOption(page, comboboxDeliveryNote, `Albarán ${deliveryNoteId} `);
  await assertComboboxValue(comboboxDeliveryNote, String(deliveryNoteId));
  return dialog.getByTestId(BUTTON_SUBMIT_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID);
}

export async function workflowAppendStagedLinesToDeliveryNote(
  page: Page,
  deliveryNoteId: number,
  expectedErrorMessage?: string,
) {
  await (await workflowPrepareAppendStagedLinesToDeliveryNote(page, deliveryNoteId)).click();
  await expectSingleSuccessOrErrorToast(page, LINES_ADDED_TO_DELIVERY_NOTE_MESSAGE, expectedErrorMessage);
}

// Fills the open dialog of an Albarán, created or edited, and submits it. Leaves the toast to the test, as the Albarán
// may be rejected
export async function workflowSubmitDeliveryNoteDialog(
  page: Page,
  { client, deliveryDate }: { client?: BaseClient; deliveryDate?: Date },
) {
  const dialog = page.getByTestId(DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID);
  await expect(dialog).toBeVisible();
  await assertFormLoaded(dialog);
  if (client !== undefined) {
    await selectComboboxOption(
      page,
      getFormInputByLabel(dialog, CLIENT_LABEL, InputElementType.Combobox),
      client.name,
      String(client.id),
    );
  }
  if (deliveryDate !== undefined) {
    await selectDateInputDate(page, getFormInputByLabel(dialog, DATE_LABEL, InputElementType.Date), deliveryDate);
  }
  await dialog.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
}
