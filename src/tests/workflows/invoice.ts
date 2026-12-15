import fs from "node:fs/promises";

import { expect } from "@playwright/test";
import type { Download, Locator, Page } from "@playwright/test";

import { getDeliveryNote, getDeliveryNoteWithLinesForDocument } from "@/db/functions/delivery-note";
import { startOfAppDay } from "@/lib/dates";
import { formatCents, getDeliveryNoteLineUnitPrice, getLinesTotalInCents, getTotalWithVatInCents } from "@/lib/prices";
import {
  BUTTON_ACCOUNT_INVOICES_TEST_ID,
  BUTTON_ACTION_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_UNACCOUNT_INVOICE_TEST_ID,
  DIALOG_ACCOUNT_INVOICES_CONTENT_TEST_ID,
  DIALOG_CREATE_INVOICE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_UNACCOUNT_INVOICE_CONTENT_TEST_ID,
  SPAN_PENDING_DELIVERY_NOTES_TOTAL_TEST_ID,
  TABLE_INVOICE_TEST_ID,
  TABLE_PENDING_DELIVERY_NOTE_TEST_ID,
} from "@/lib/test-ids";
import { CLIENT_LABEL, FROM_LABEL, TO_LABEL } from "@/messages/common";
import {
  INVOICES_ACCOUNTED_MESSAGE,
  INVOICE_UNACCOUNTED_MESSAGE,
  INVOICE_CREATED_MESSAGE,
  INVOICE_CREATE_TITLE,
  INVOICE_DELETED_DESCRIPTION,
  INVOICE_DELETED_MESSAGE,
} from "@/messages/invoice";
import { openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { selectComboboxOption } from "@/tests/utils/components/combobox";
import { selectDateInputDate } from "@/tests/utils/components/date-input";
import { InputElementType, getFormInputByLabel } from "@/tests/utils/components/form";
import { assertTableRowCount, getTableRowByTestId } from "@/tests/utils/components/table";
import { expectSingleSuccessOrErrorToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { getDeliveryNotes, getInvoiceById, getInvoices } from "@/tests/utils/db-readers";
import type { BaseClient } from "@/types/client";
import type { BaseDeliveryNote } from "@/types/delivery-note";

export function getDeliveryDatesRange(deliveryNotes: Array<BaseDeliveryNote>) {
  const deliveryTimes = deliveryNotes.map((deliveryNote) => deliveryNote.deliveryDate.getTime());
  return { endDate: new Date(Math.max(...deliveryTimes)), startDate: new Date(Math.min(...deliveryTimes)) };
}

async function assertTableDeliveryNotes(table: Locator, deliveryNotes: Array<BaseDeliveryNote>) {
  await assertTableRowCount(table, deliveryNotes.length);
  for (const deliveryNote of deliveryNotes) {
    await expect(getTableRowByTestId(table, deliveryNote.id)).toBeVisible();
  }
}

// The range is filled in from the pending Albaranes displayed, so it is only settled once it spans all of them
export async function assertDateRangeOfDeliveryNotes(dialog: Locator, deliveryNotes: Array<BaseDeliveryNote>) {
  const inputStartDate = getFormInputByLabel(dialog, FROM_LABEL, InputElementType.Date);
  const inputEndDate = getFormInputByLabel(dialog, TO_LABEL, InputElementType.Date);
  if (deliveryNotes.length === 0) {
    await expect(inputStartDate).not.toHaveAttribute("data-value");
    await expect(inputEndDate).not.toHaveAttribute("data-value");
    return;
  }
  const { startDate, endDate } = getDeliveryDatesRange(deliveryNotes);
  await expect(inputStartDate).toHaveAttribute("data-value", startOfAppDay(startDate).toISOString());
  await expect(inputEndDate).toHaveAttribute("data-value", startOfAppDay(endDate).toISOString());
}

// The ones the create invoice dialog lists, as an Albarán without lines is not invoiced
async function getPendingDeliveryNotes(clientId?: number) {
  const pendingDeliveryNotes = (await getDeliveryNotes()).filter(
    (deliveryNote) => deliveryNote.invoiceId === null && (clientId === undefined || deliveryNote.clientId === clientId),
  );
  const documents = await Promise.all(
    pendingDeliveryNotes.map(async ({ id }) => getDeliveryNoteWithLinesForDocument(id)),
  );
  return pendingDeliveryNotes.filter((_deliveryNote, index) => documents[index]!.deliveryNoteLines.length > 0);
}

export async function getDeliveryNoteTotalInCents(deliveryNoteId: number) {
  const deliveryNote = await getDeliveryNoteWithLinesForDocument(deliveryNoteId);
  expect(deliveryNote).toBeDefined();
  return getLinesTotalInCents(
    deliveryNote!.deliveryNoteLines.map((deliveryNoteLine) => ({
      quantity: deliveryNoteLine.quantity,
      unitPrice: getDeliveryNoteLineUnitPrice(deliveryNoteLine),
    })),
  );
}

export async function assertTableInvoiceTotals(table: Locator, invoiceId: number) {
  const invoice = await getInvoiceById(invoiceId);
  expect(invoice).toBeDefined();

  const lines = [];
  for (const { id } of invoice!.deliveryNotes) {
    const deliveryNote = await getDeliveryNoteWithLinesForDocument(id);
    expect(deliveryNote).toBeDefined();
    lines.push(
      ...deliveryNote!.deliveryNoteLines.map((deliveryNoteLine) => ({
        quantity: deliveryNoteLine.quantity,
        unitPrice: getDeliveryNoteLineUnitPrice(deliveryNoteLine),
        vatPercentage: deliveryNoteLine.vatPercentage,
      })),
    );
  }

  const rowInvoice = getTableRowByTestId(table, invoiceId);
  await expect(rowInvoice.getByTestId("taxableBase")).toHaveText(formatCents(getLinesTotalInCents(lines)));
  await expect(rowInvoice.getByTestId("total")).toHaveText(formatCents(getTotalWithVatInCents(lines)));
}

export async function assertTablePendingDeliveryNotes(dialog: Locator, deliveryNotes: Array<BaseDeliveryNote>) {
  const tablePendingDeliveryNotes = dialog.getByTestId(TABLE_PENDING_DELIVERY_NOTE_TEST_ID);
  await assertTableDeliveryNotes(tablePendingDeliveryNotes, deliveryNotes);

  let totalInCents = 0n;
  for (const deliveryNote of deliveryNotes) {
    const deliveryNoteTotalInCents = await getDeliveryNoteTotalInCents(deliveryNote.id);
    totalInCents += deliveryNoteTotalInCents;
    await expect(getTableRowByTestId(tablePendingDeliveryNotes, deliveryNote.id).getByTestId("total")).toHaveText(
      formatCents(deliveryNoteTotalInCents),
    );
  }
  await expect(dialog.getByTestId(SPAN_PENDING_DELIVERY_NOTES_TOTAL_TEST_ID)).toHaveText(
    `Total sin IVA: ${formatCents(totalInCents)}`,
  );
}

export async function selectInvoiceClient(page: Page, dialog: Locator, client: BaseClient) {
  await selectComboboxOption(
    page,
    getFormInputByLabel(dialog, CLIENT_LABEL, InputElementType.Combobox),
    client.name,
    String(client.id),
  );
}

export async function workflowPickInvoiceClient(page: Page, dialog: Locator, client: BaseClient) {
  await selectInvoiceClient(page, dialog, client);

  const clientPendingDeliveryNotes = await getPendingDeliveryNotes(client.id);
  await assertTablePendingDeliveryNotes(dialog, clientPendingDeliveryNotes);
  await assertDateRangeOfDeliveryNotes(dialog, clientPendingDeliveryNotes);
}

export async function workflowCreateInvoice(
  page: Page,
  { client, startDate, endDate }: { client: BaseClient; startDate?: Date; endDate?: Date },
) {
  const previousInvoiceIds = (await getInvoices()).map((invoice) => invoice.id);

  await page.goto("/invoicing");
  const tableInvoices = page.getByTestId(TABLE_INVOICE_TEST_ID);
  await expect(tableInvoices).toBeVisible();

  await page.getByRole("button", { name: INVOICE_CREATE_TITLE }).click();
  const dialogCreateInvoice = page.getByTestId(DIALOG_CREATE_INVOICE_TEST_ID);
  await expect(dialogCreateInvoice).toBeVisible();

  await workflowPickInvoiceClient(page, dialogCreateInvoice, client);
  if (startDate !== undefined) {
    await selectDateInputDate(
      page,
      getFormInputByLabel(dialogCreateInvoice, FROM_LABEL, InputElementType.Date),
      startDate,
    );
  }
  if (endDate !== undefined) {
    await selectDateInputDate(page, getFormInputByLabel(dialogCreateInvoice, TO_LABEL, InputElementType.Date), endDate);
  }
  await dialogCreateInvoice.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

  await expect(dialogCreateInvoice).not.toBeVisible();
  await expectSingleSuccessToast(page, INVOICE_CREATED_MESSAGE);

  // A single Factura is created, holding only the Albaranes of the picked Cliente
  const newInvoices = (await getInvoices()).filter((invoice) => !previousInvoiceIds.includes(invoice.id));
  expect(newInvoices.length).toBe(1);
  const [newInvoice] = newInvoices;
  expect(newInvoice.clientId).toBe(client.id);
  await expect(getTableRowByTestId(tableInvoices, newInvoice.id)).toBeVisible();
  await assertTableInvoiceTotals(tableInvoices, newInvoice.id);

  return newInvoice;
}

export async function workflowDeleteInvoice(page: Page, invoiceId: number) {
  const invoice = await getInvoiceById(invoiceId);
  expect(invoice).toBeDefined();

  await page.goto("/invoicing");
  const rowInvoice = getTableRowByTestId(page.getByTestId(TABLE_INVOICE_TEST_ID), invoiceId);
  await expect(rowInvoice).toBeVisible();

  await openAndConfirmAlertDialog(
    page,
    rowInvoice.getByTestId(BUTTON_DELETE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );

  await expect(rowInvoice).not.toBeVisible();
  await expectSingleSuccessToast(page, INVOICE_DELETED_MESSAGE, INVOICE_DELETED_DESCRIPTION(invoiceId));

  expect(await getInvoiceById(invoiceId)).toBeUndefined();

  // The Albaranes of a deleted Factura are not deleted, they become pending to be invoiced again
  for (const deliveryNote of invoice!.deliveryNotes) {
    const dbDeliveryNote = await getDeliveryNote({ id: deliveryNote.id });
    expect(dbDeliveryNote).toBeDefined();
    expect(dbDeliveryNote!.invoiceId).toBeNull();
  }
}

// The table has to be opened already
export async function workflowUnaccountInvoice(
  page: Page,
  invoiceId: number,
  expectedError?: Parameters<typeof expectSingleSuccessOrErrorToast>[2],
) {
  await openAndConfirmAlertDialog(
    page,
    getTableRowByTestId(page.getByTestId(TABLE_INVOICE_TEST_ID), invoiceId).getByTestId(
      BUTTON_UNACCOUNT_INVOICE_TEST_ID,
    ),
    DIALOG_UNACCOUNT_INVOICE_CONTENT_TEST_ID,
  );
  await expectSingleSuccessOrErrorToast(page, INVOICE_UNACCOUNTED_MESSAGE, expectedError);
}

export async function confirmAccountInvoices(page: Page) {
  await page.getByTestId(BUTTON_ACCOUNT_INVOICES_TEST_ID).click();
  const dialog = page.getByTestId(DIALOG_ACCOUNT_INVOICES_CONTENT_TEST_ID);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(BUTTON_ACTION_TEST_ID).click();
  await expect(dialog).not.toBeVisible();
}

export async function workflowAccountInvoices(page: Page) {
  const downloadPromise = page.waitForEvent("download");
  await confirmAccountInvoices(page);
  const download: Download = await downloadPromise;
  await expectSingleSuccessToast(page, INVOICES_ACCOUNTED_MESSAGE);
  const content = await fs.readFile(await download.path());
  return { content, fileName: download.suggestedFilename() };
}
