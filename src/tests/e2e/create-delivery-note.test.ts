import fs from "node:fs";

import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { addDays, isMonday } from "date-fns";
import { eq, inArray } from "drizzle-orm";

import { UserMode } from "@/contexts/app-context";
import { getClientById } from "@/db/functions/client";
import { getDeliveryNote } from "@/db/functions/delivery-note";
import { getDeliveryNoteLine, getDeliveryNoteLinesByDeliveryNoteId } from "@/db/functions/delivery-note-line";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import {
  dbTableClient,
  dbTableDeliveryNote,
  dbTableDeliveryNoteLine,
  dbTableInvoice,
  dbTablePart,
  dbTablePartReference,
  dbTableSellOrder,
  dbTableSellOrderLine,
} from "@/db/schema";
import { formatDate, formatPrice } from "@/lib/formatters";
import { getTagClientText, PartTagSource, TAG_BARE_QUANTITY_MIN_SELL_ORDERS } from "@/lib/part-tag";
import { formatCents, getLineTotalInCents } from "@/lib/prices";
import { MAX_UNCONFIRMED_TAGS } from "@/lib/print";
import {
  DELIVERY_DATE_URGENCY_DISPLAY,
  PENDING_SELL_ORDER_LINE_STATUSES,
  getSellOrderLineStatusDisplay,
  getSellOrderLineDescription,
  getSellOrderReference,
  DeliveryDateUrgency,
  groupStagedSellOrderLines,
  sortPendingSellOrderLines,
} from "@/lib/sell-order-line";
import {
  ALERT_DIALOG_CONFIRMATION_CANCEL_DELIVERY_NOTE_CONTENT_TEST_ID,
  BUTTON_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID,
  BUTTON_CANCEL_SWITCH_CLIENT_TEST_ID,
  BUTTON_CLOSE_TEST_ID,
  BUTTON_DISCARD_SERVED_LINES_TEST_ID,
  BUTTON_DOWNLOAD_PENDING_SELL_ORDERS_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_EXPANDER_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_WITHOUT_CHECKBOXES_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_WITH_CHECKBOXES_TEST_ID,
  BUTTON_PRINT_TAG_TEST_ID,
  BUTTON_SUBMIT_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  BUTTON_UNSTAGE_TEST_ID,
  CARD_CLIENT_NOTES_TEST_ID,
  CHECKBOX_SHOW_QUANTITY_TEST_ID,
  CHECKBOX_SHOW_STAGED_LINES_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  COMBOBOX_DELIVERY_METHOD_TEST_ID,
  COMBOBOX_DELIVERY_NOTE_TEST_ID,
  COMBOBOX_LIST_TEST_ID,
  DIALOG_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_CONTENT_TEST_ID,
  DIALOG_CREATE_INVOICE_TEST_ID,
  DIALOG_PENDING_SELL_ORDERS_CHECKBOXES_CONTENT_TEST_ID,
  DIALOG_PRINT_PENDING_SELL_ORDERS_CONTENT_TEST_ID,
  FORM_CLIENT_SPLIT_SELL_ORDERS_IN_DELIVERY_NOTES_TEST_ID,
  FORM_CLIENT_TEST_ID,
  INPUT_PART_PRICE_TEST_ID,
  PART_REFERENCE_TEST_ID,
  POPOVER_PENDING_SELL_ORDER_LINES_SETTINGS_TEST_ID,
  POPOVER_TRIGGER_TEST_ID,
  SELL_ORDERS_TEST_ID,
  SPAN_DELIVERY_NOTE_LINES_TOTAL_TEST_ID,
  TABLE_DELIVERY_NOTE_LINE_TEST_ID,
  TABLE_DELIVERY_NOTE_TEST_ID,
  TABLE_PART_DELIVERY_NOTE_CONSUMPTIONS_TEST_ID,
  TABLE_PENDING_DELIVERY_NOTE_LINE_TEST_ID,
  TABLE_PENDING_DELIVERY_NOTE_TEST_ID,
  TABLE_PENDING_SELL_ORDERS_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
  TABLE_STAGED_SELL_ORDER_LINES_TEST_ID,
  TOOLTIP_SELL_ORDER_NOTES_TEST_ID,
  TOOLTIP_SPLIT_SELL_ORDERS_TEST_ID,
  getInputFilterTestId,
  SPAN_TAG_SELL_ORDER_TEST_ID,
  SPAN_TAG_LINE_SELL_ORDER_TEST_ID,
  SPAN_TAG_LINES_QUANTITY_TEST_ID,
  DIALOG_TAG_PRINT_CONTENT_TEST_ID,
  DIALOG_CONFIRM_PRINT_TAGS_TEST_ID,
  INPUT_TAG_PART_QUANTITY_TEST_ID,
  INPUT_TAG_QUANTITY_TEST_ID,
  BUTTON_ADD_TAG_GROUP_TEST_ID,
  BUTTON_CANCEL_TEST_ID,
  BUTTON_ACTION_TEST_ID,
  CHECKBOX_MERGE_TAG_SELL_ORDERS_TEST_ID,
  BUTTON_TAG_QUANTITY_WARNING_TEST_ID,
  BUTTON_TAG_SELL_ORDER_WARNING_TEST_ID,
} from "@/lib/test-ids";
import { TODAY_CHECK_INTERVAL_MS } from "@/lib/use-now";
import { includesIgnoringAccents } from "@/lib/utils";
import { LogMessages } from "@/logging/types";
import { CLIENT_EDITED_MESSAGE } from "@/messages/client";
import { CLOSE_LABEL, NEXT_PAGE_LABEL, QUANTITY_LABEL, STATUS_PENDING_LABEL, TOTAL_LABEL } from "@/messages/common";
import {
  ACCOUNTED_DELIVERY_NOTE_MESSAGE,
  CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
  PENDING_QUANTITY_EXCEEDED_MESSAGE,
  SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE,
  SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE,
  SELL_ORDER_LINE_NOT_OF_CLIENT_MESSAGE,
  DELIVERY_NOTE_CREATED_MESSAGE,
  DELIVERY_NOTE_LINE_EDITED_MESSAGE,
  DELIVERY_NOTE_LINE_PRICE_EDITED_MESSAGE,
  DELIVERY_NOTE_NOT_FOUND_MESSAGE,
  LINES_ADDED_TO_DELIVERY_NOTE_MESSAGE,
  TAGS_QUANTITY_MISMATCH_MESSAGE,
  getPrintTagsConfirmationMessage,
  TAGS_SELL_ORDER_QUANTITY_MISMATCH_MESSAGE,
  SERVED_QUANTITY_LABEL,
  REMOVE_LABEL_GROUP_LABEL,
} from "@/messages/delivery-note";
import { INVOICE_CREATE_TITLE } from "@/messages/invoice";
import { PART_NOTES_LABEL, PART_RETURNED_MESSAGE } from "@/messages/part";
import {
  DELIVERY_LABEL,
  SELL_ORDER_LABEL,
  SELL_ORDER_LINE_EDITED_MESSAGE,
  SHOW_PREPARED_LINES_LABEL,
} from "@/messages/sell-order";
import { SellOrderStatus } from "@/schemas/sell-order";
import { PendingSellOrderLineFilter } from "@/schemas/sell-order-line";
import {
  MOCK_INITIAL_DATE,
  mockClients,
  mockDeliveryMethods,
  mockDeliveryNotes,
  mockInvoices,
  mockParts,
  mockSellOrderLines,
} from "@/tests/mock-data";
import { getTestId } from "@/tests/utils/components";
import { closeDialog } from "@/tests/utils/components/alert-dialog";
import {
  assertComboboxValue,
  clickInComboboxOption,
  getClearComboboxButton,
  openCombobox,
  selectComboboxOption,
} from "@/tests/utils/components/combobox";
import { InputElementType, assertFormLoaded, getFormInputByLabel, retypeInput } from "@/tests/utils/components/form";
import { closePopover, getPopoverContent, openPopover } from "@/tests/utils/components/popover";
import {
  assertTableRowCount,
  getDivDisabledMessage,
  getEditableCellById,
  getPartPriceInput,
  getTableNoDataRow,
  getTableHeaderCells,
  getTablePagerButton,
  getTableRowByTestId,
  getTableRows,
  getTableSubrowById,
  getSettledBackgroundColor,
} from "@/tests/utils/components/table";
import { expectSingleToast, getToasts, getToastType, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { countBlockedTransactions } from "@/tests/utils/db";
import {
  getDeliveryNotes,
  getInvoiceById,
  getLatestPartStockTransactionByPartId,
  getLatestPartStockTransactionsByIds,
  getSellOrders,
} from "@/tests/utils/db-readers";
import {
  expectRejectedMutation,
  httpRequestFailedEvent,
  invalidParamsEvent,
  type TErrorCode,
  expectRejectedToast,
} from "@/tests/utils/errors-log";
import { TestAnnotations, expectErrorsLog, inAnotherTab, setUserMode, test } from "@/tests/utils/fixtures";
import {
  getMockPartByPartReferenceId,
  getMockPartReferenceById,
  getMockPendingSellOrderLines,
  getMockSellOrderById,
} from "@/tests/utils/mock-data-utils";
import { readPdfPagesTexts } from "@/tests/utils/pdf";
import { holdRequestWhile } from "@/tests/utils/trpc";
import {
  getButtonSubmitFormDeliveryNote,
  workflowAppendStagedLinesToDeliveryNote,
  workflowDeleteDeliveryNote,
  workflowEditDeliveryNoteLineQuantity,
  workflowOpenCreateDeliveryNoteForClient,
  workflowOpenCreateDeliveryNoteLine,
  workflowOpenEditDeliveryNote,
  workflowPrepareAppendStagedLinesToDeliveryNote,
  workflowStageSingleSellOrderLine,
} from "@/tests/workflows/delivery-note";
import { workflowPickInvoiceClient } from "@/tests/workflows/invoice";
import { assertPartStockConsumption } from "@/tests/workflows/part-stock";
import {
  workflowDeleteSellOrderLine,
  workflowEditSellOrderLineCell,
  workflowOpenSellOrder,
} from "@/tests/workflows/sell-order";
import { workflowExpectStatusLegend } from "@/tests/workflows/status-legend";
import {
  expectTagField,
  expectTagPrintedByBrowser,
  expectNoTagFile,
  getTagNamePrefix,
  getTagSellOrderText,
  workflowPrintTag,
} from "@/tests/workflows/tag";
import { PartTab } from "@/types";
import { type BaseClient, CLIENT_FIELD_LABELS } from "@/types/client";
import type { BaseDeliveryNote } from "@/types/delivery-note";
import type { BaseDeliveryNoteLine } from "@/types/delivery-note-line";
import { type BaseSellOrderLine, PENDING_SELL_ORDER_LINES_VISIBLE_ROWS_COUNT } from "@/types/sell-order-line";
import { ToastType } from "@/types/toast";

let tablePendingSellOrderLines: Locator;
let tableStagedSellOrderLines: Locator;
let buttonSubmitFormDeliveryNote: Locator;
let buttonPendingSettings: Locator;

test.beforeEach(({ page }) => {
  tablePendingSellOrderLines = page.getByTestId(TABLE_PENDING_SELL_ORDERS_TEST_ID);
  tableStagedSellOrderLines = page.getByTestId(TABLE_STAGED_SELL_ORDER_LINES_TEST_ID);
  buttonSubmitFormDeliveryNote = getButtonSubmitFormDeliveryNote(page);
  buttonPendingSettings = page
    .getByTestId(POPOVER_PENDING_SELL_ORDER_LINES_SETTINGS_TEST_ID)
    .getByTestId(POPOVER_TRIGGER_TEST_ID);
});

// The rows of the staged table once every given pending line is staged with its whole pending quantity
function getMockStagedPartRows(pendingSellOrderLines: Array<BaseSellOrderLine>) {
  return groupStagedSellOrderLines(
    sortPendingSellOrderLines(
      pendingSellOrderLines.map((line) => ({
        ...line,
        partReference: { part: getMockPartByPartReferenceId(line.partReferenceId) },
      })),
    ),
    pendingSellOrderLines.map((line) => ({ id: line.id, quantity: line.pendingQuantity })),
  );
}

const activeClients = mockClients.filter((client) => client.deletedAt === null);

function getDefaultDeliveryMethodValue(client: BaseClient) {
  return client.defaultDeliveryMethodId === null ? null : String(client.defaultDeliveryMethodId);
}

const clientsWithPendingLines = mockClients.filter(
  (client) =>
    client.deletedAt === null &&
    mockSellOrderLines.some((line) => {
      const sellOrder = getMockSellOrderById(line.sellOrderId);
      return (
        line.deletedAt === null &&
        line.pendingQuantity > 0 &&
        sellOrder?.deletedAt === null &&
        sellOrder.clientId === client.id
      );
    }),
);

for (const selectedClient of clientsWithPendingLines) {
  test(
    `create delivery notes from the pending sell order lines of ${selectedClient.name}`,
    { annotation: TestAnnotations.ResetTags },
    async ({ page }) => {
      const pendingSellOrderLine = (await getMockPendingSellOrderLines(selectedClient.id)).at(0)!;
      expect(pendingSellOrderLine).toBeDefined();
      const pendingSellOrder = getMockSellOrderById(pendingSellOrderLine.sellOrderId)!;
      expect(pendingSellOrder).toBeDefined();
      const sellOrderLineRow = getTableRowByTestId(tablePendingSellOrderLines, pendingSellOrderLine.id);

      await test.step("stage a sell order line with zero and empty quantity", async () => {
        await setUserMode(page, UserMode.User);
        await workflowOpenCreateDeliveryNoteForClient(page, selectedClient);

        await expect(sellOrderLineRow.getByTestId("pendingQuantity")).toHaveText(
          String(pendingSellOrderLine.pendingQuantity),
        );

        const partNotes = getMockPartByPartReferenceId(pendingSellOrderLine.partReferenceId)!.notes;
        const partNotesSubrow = getTableSubrowById(tablePendingSellOrderLines, pendingSellOrderLine.id);
        if (partNotes === null) {
          await expect(partNotesSubrow).toHaveCount(0);
        } else {
          await expect(partNotesSubrow).toHaveText(partNotes);
        }

        await expect(sellOrderLineRow.getByTestId("quantity")).toHaveCount(0);
        await openPopover(buttonPendingSettings);
        await page.getByTestId(CHECKBOX_SHOW_QUANTITY_TEST_ID).click();
        await expect(sellOrderLineRow.getByTestId("quantity")).toHaveText(String(pendingSellOrderLine.quantity));
        await page.getByTestId(CHECKBOX_SHOW_QUANTITY_TEST_ID).click();
        await expect(sellOrderLineRow.getByTestId("quantity")).toHaveCount(0);
        await closePopover(page, buttonPendingSettings);

        const stagedSellOrderLineRow = await workflowStageSingleSellOrderLine(page, pendingSellOrderLine.id);
        const inputStagedQuantity = getEditableCellById(stagedSellOrderLineRow, "quantity");

        // The quantity is validated as it is typed, without leaving the cell
        await retypeInput(inputStagedQuantity, "0");

        await expect(buttonSubmitFormDeliveryNote).toBeVisible();
        await expect(buttonSubmitFormDeliveryNote).toBeDisabled();

        // An empty quantity blocks it too, because a Línea del Albarán always carries a quantity
        await inputStagedQuantity.clear();
        await expect(inputStagedQuantity).toHaveValue("");

        await expect(buttonSubmitFormDeliveryNote).toBeDisabled();

        // No Albarán was created
        expect(await getDeliveryNote({ id: mockDeliveryNotes.length + 1 })).toBeUndefined();

        // Restoring a positive quantity unblocks the submission
        await inputStagedQuantity.pressSequentially(String(pendingSellOrderLine.pendingQuantity));

        await expect(buttonSubmitFormDeliveryNote).toBeEnabled();
      });

      await test.step("print the tags of a staged sell order line", async () => {
        await setUserMode(page, UserMode.Admin);
        const tagNamePrefix = getTagNamePrefix(PartTagSource.SellOrderLine, pendingSellOrderLine.id);

        await workflowOpenCreateDeliveryNoteForClient(page, selectedClient);

        const stagedSellOrderLineRow = await workflowStageSingleSellOrderLine(page, pendingSellOrderLine.id);
        await workflowPrintTag(page, stagedSellOrderLineRow, tagNamePrefix);
      });

      await test.step("stage a sell order line, create a delivery note, delete the delivery note", async () => {
        const quantityToStage = Math.floor(pendingSellOrderLine.pendingQuantity / 2);

        // Ensure no delivery note exists yet with the next id
        expect(await getDeliveryNote({ id: mockDeliveryNotes.length + 1 })).toBeUndefined();

        const stagedPart = getMockPartByPartReferenceId(pendingSellOrderLine.partReferenceId);
        const existingPartStock = await getLatestPartStockTransactionByPartId(stagedPart!.id);

        await workflowOpenCreateDeliveryNoteForClient(page, selectedClient);

        await expect(sellOrderLineRow.getByTestId("pendingQuantity")).toHaveText(
          String(pendingSellOrderLine.pendingQuantity),
        );

        const stagedSellOrderLineRow = await workflowStageSingleSellOrderLine(page, pendingSellOrderLine.id);

        // Update the staged quantity
        const inputStagedQuantity = getEditableCellById(stagedSellOrderLineRow, "quantity");

        await inputStagedQuantity.clear();
        await expect(inputStagedQuantity).toBeEmpty();

        await inputStagedQuantity.pressSequentially(String(quantityToStage));
        await expect(inputStagedQuantity).toHaveValue(String(quantityToStage));

        await expect(buttonSubmitFormDeliveryNote).toBeVisible();
        await expect(buttonSubmitFormDeliveryNote).toBeEnabled();
        await buttonSubmitFormDeliveryNote.click();

        await expectSingleSuccessToast(page, DELIVERY_NOTE_CREATED_MESSAGE);

        // The delivered quantity is taken from the stock, which never goes below zero
        const remainingPartStock = await getLatestPartStockTransactionByPartId(stagedPart!.id);
        expect(remainingPartStock?.transaction.__typename).toBe("DeliveryNoteLine");
        expect(remainingPartStock?.finalQuantity).toBe(
          Math.max((existingPartStock?.finalQuantity ?? 0) - quantityToStage, 0),
        );

        await expect(sellOrderLineRow.getByTestId("pendingQuantity")).toHaveText(
          String(pendingSellOrderLine.pendingQuantity - quantityToStage),
        );

        await expect(getDivDisabledMessage(tableStagedSellOrderLines)).toBeVisible();

        const createdDeliveryNote = await getDeliveryNote({ id: mockDeliveryNotes.length + 1 });
        expect(createdDeliveryNote).toBeDefined();

        const createdDeliveryNoteLine = (await getDeliveryNoteLinesByDeliveryNoteId(createdDeliveryNote!.id)).at(0);
        expect(createdDeliveryNoteLine).toBeDefined();
        expect(createdDeliveryNoteLine!.quantity).toBe(quantityToStage);

        const dbSellOrderLine = await getSellOrderLineById(pendingSellOrderLine.id);
        expect(dbSellOrderLine).toBeDefined();
        expect(dbSellOrderLine!.pendingQuantity).toBe(pendingSellOrderLine.pendingQuantity - quantityToStage);

        await inAnotherTab(page, async (anotherPage) =>
          workflowDeleteDeliveryNote(anotherPage, createdDeliveryNote!.id),
        );

        await expect(sellOrderLineRow.getByTestId("pendingQuantity")).toHaveText(
          String(pendingSellOrderLine.pendingQuantity),
        );

        // Deleting the delivery note removes its transaction, so the stock is back to what it was
        expect(await getLatestPartStockTransactionByPartId(stagedPart!.id)).toEqual(existingPartStock);
      });

      // It consumes every pending Línea del Pedido de venta of the Cliente, so it goes last
      await test.step("create a new delivery note by staging all pending sell order lines", async () => {
        await setUserMode(page, UserMode.User);
        const pendingSellOrderLines = await getMockPendingSellOrderLines(selectedClient.id);
        const pendingSellOrderLinesIds = pendingSellOrderLines.map((line) => line.id);
        const pendingPartsIds = pendingSellOrderLines.map(
          (line) => getMockPartByPartReferenceId(line.partReferenceId)!.id,
        );
        const existingPartStocks = await getLatestPartStockTransactionsByIds(pendingPartsIds);
        const previousDeliveryNoteIds = (await getDeliveryNotes()).map((deliveryNote) => deliveryNote.id);

        await workflowOpenCreateDeliveryNoteForClient(page, selectedClient);

        const tablePendingSellOrderLinesRows = getTableRows(tablePendingSellOrderLines);
        await expect(tablePendingSellOrderLinesRows).toHaveCount(pendingSellOrderLines.length);

        // Check that the correct pending sell orders are displayed
        for (const row of await tablePendingSellOrderLinesRows.all()) {
          expect(pendingSellOrderLinesIds.includes(await getTestId(row))).toBeTruthy();
        }

        // A Línea with a reference without Cliente is delivered like any other
        const nullClientReferenceSellOrderLine = pendingSellOrderLines.find(
          (line) => getMockPartReferenceById(line.partReferenceId)?.clientId === null,
        )!;
        expect(
          nullClientReferenceSellOrderLine,
          "A pending line with a reference without client is needed",
        ).toBeDefined();
        const nullClientPartReference = getMockPartReferenceById(nullClientReferenceSellOrderLine.partReferenceId)!;
        await expect(
          getTableRowByTestId(tablePendingSellOrderLines, nullClientReferenceSellOrderLine.id).getByTestId("reference"),
        ).toHaveText(nullClientPartReference.reference);

        // Each filter narrows the rows to the lines it matches, and the staging keeps every line
        const pendingFilters: Array<{
          id: PendingSellOrderLineFilter;
          text: string;
          getValue: (line: (typeof pendingSellOrderLines)[number]) => string | null;
        }> = [
          {
            id: PendingSellOrderLineFilter.SellOrder,
            text: getSellOrderReference(getMockSellOrderById(nullClientReferenceSellOrderLine.sellOrderId)!),
            getValue: (line) => getSellOrderReference(getMockSellOrderById(line.sellOrderId)!),
          },
          {
            id: PendingSellOrderLineFilter.Reference,
            text: nullClientPartReference.reference,
            getValue: (line) => getMockPartReferenceById(line.partReferenceId)?.reference ?? null,
          },
          {
            id: PendingSellOrderLineFilter.Description,
            text: getMockPartByPartReferenceId(nullClientReferenceSellOrderLine.partReferenceId)!.description,
            getValue: (line) =>
              getSellOrderLineDescription({
                description: line.description,
                partReference: { part: getMockPartByPartReferenceId(line.partReferenceId) },
              }),
          },
        ];
        for (const { id, text, getValue } of pendingFilters) {
          const inputFilter = tablePendingSellOrderLines.getByTestId(getInputFilterTestId(id));
          await inputFilter.fill(text);
          await expect(tablePendingSellOrderLinesRows).toHaveCount(
            pendingSellOrderLines.filter((line) => includesIgnoringAccents(getValue(line), text)).length,
          );
          await expect.poll(() => new URL(page.url()).searchParams.has(TABLE_PENDING_SELL_ORDERS_TEST_ID)).toBe(true);
          await inputFilter.clear();
          await expect.poll(() => new URL(page.url()).searchParams.has(TABLE_PENDING_SELL_ORDERS_TEST_ID)).toBe(false);
        }
        await expect(tablePendingSellOrderLinesRows).toHaveCount(pendingSellOrderLines.length);

        // Stage all pending sell order lines
        for (const sellOrderLine of pendingSellOrderLines) {
          await getTableRowByTestId(tablePendingSellOrderLines, sellOrderLine.id)
            .getByTestId(BUTTON_SUCCESS_TEST_ID)
            .click();
        }

        // The lines of the same Artículo are staged as a single row with their total
        await expect(tableStagedSellOrderLines).toBeVisible();
        const stagedPartRows = getMockStagedPartRows(pendingSellOrderLines);
        await assertTableRowCount(tableStagedSellOrderLines, stagedPartRows.length);
        for (const stagedPartRow of stagedPartRows) {
          await expect(
            getEditableCellById(getTableRowByTestId(tableStagedSellOrderLines, stagedPartRow.id), "quantity"),
          ).toHaveValue(String(stagedPartRow.quantity));
        }
        const nullClientReferenceRow = stagedPartRows.find((row) =>
          row.lines.some((line) => line.id === nullClientReferenceSellOrderLine.id),
        )!;
        await expect(
          getTableRowByTestId(tableStagedSellOrderLines, nullClientReferenceRow.id).getByTestId(PART_REFERENCE_TEST_ID),
        ).toContainText(nullClientPartReference.reference);

        await expect(buttonSubmitFormDeliveryNote).toBeVisible();
        await expect(buttonSubmitFormDeliveryNote).toBeEnabled();
        await buttonSubmitFormDeliveryNote.click();

        await expectSingleSuccessToast(page, DELIVERY_NOTE_CREATED_MESSAGE);

        // The previous step used the next id of the sequence, so the created Albarán is the only new one
        const createdDeliveryNotes = (await getDeliveryNotes()).filter(
          (deliveryNote) => !previousDeliveryNoteIds.includes(deliveryNote.id),
        );
        expect(createdDeliveryNotes).toHaveLength(1);
        const [createdDeliveryNote] = createdDeliveryNotes;
        expect(createdDeliveryNote.clientId).toBe(selectedClient.id);

        const createdDeliveryNoteLines = await getDeliveryNoteLinesByDeliveryNoteId(createdDeliveryNote.id);
        expect(createdDeliveryNoteLines.length).toBe(pendingSellOrderLines.length);

        const stagedPartQuantities = new Map<number, number>();

        for (const createdDeliveryNoteLine of createdDeliveryNoteLines) {
          const correspondingSellOrderLine = pendingSellOrderLines.find(
            (sol) => sol.id === createdDeliveryNoteLine.sellOrderLineId,
          );
          expect(correspondingSellOrderLine).toBeDefined();
          const correspondingPartReference = getMockPartReferenceById(correspondingSellOrderLine!.partReferenceId);
          const correspondingPart = getMockPartByPartReferenceId(correspondingPartReference!.id);

          // In this step, the staged quantity is always the full pending quantity
          expect(createdDeliveryNoteLine.quantity).toBe(correspondingSellOrderLine!.pendingQuantity);
          expect(createdDeliveryNoteLine.sellOrderLineId).toBe(correspondingSellOrderLine!.id);
          expect(createdDeliveryNoteLine.partReferenceId).toBe(correspondingSellOrderLine!.partReferenceId);
          expect(createdDeliveryNoteLine.deliveryNoteId).toBe(createdDeliveryNote.id);
          expect(createdDeliveryNoteLine.description).toBe(
            correspondingPartReference?.clientDescription ?? correspondingPart?.description,
          );

          stagedPartQuantities.set(
            correspondingPartReference!.partId,
            (stagedPartQuantities.get(correspondingPartReference!.partId) ?? 0) +
              correspondingSellOrderLine!.pendingQuantity,
          );
        }
        expect(
          stagedPartQuantities.size,
          "Some Artículo should be delivered by more than one Línea, through different references",
        ).toBeLessThan(createdDeliveryNoteLines.length);

        await expect(getTableNoDataRow(tablePendingSellOrderLines)).toBeVisible();
        await expect(getDivDisabledMessage(tableStagedSellOrderLines)).toBeVisible();

        const dbPendingSellOrders = await getSellOrders({
          filters: [
            { id: "clientId", value: selectedClient.id },
            { id: "statuses", value: [SellOrderStatus.Pending] },
          ],
        });
        expect(dbPendingSellOrders.length).toBe(0);

        const finalPartStocks = await getLatestPartStockTransactionsByIds(pendingPartsIds);
        assertPartStockConsumption({ existingPartStocks, finalPartStocks, stagedPartQuantities });
      });
    },
  );
}

for (const client of clientsWithPendingLines) {
  test(
    `deliver and invoice a sell order line without part of ${client.name}`,
    { annotation: TestAnnotations.ResetTags },
    async ({ db, page }) => {
      const sellOrder = getMockSellOrderById((await getMockPendingSellOrderLines(client.id)).at(0)!.sellOrderId)!;
      const [customSellOrderLine] = await db
        .insert(dbTableSellOrderLine)
        .values({
          description: "Portes",
          partPrice: "12.5",
          pendingQuantity: 3,
          quantity: 3,
          sellOrderId: sellOrder.id,
        })
        .returning();
      const pendingSellOrderLineRow = getTableRowByTestId(tablePendingSellOrderLines, customSellOrderLine.id);
      let deliveryNoteLine: BaseDeliveryNoteLine;

      await test.step("the line is pending with its description and without reference", async () => {
        await workflowOpenCreateDeliveryNoteForClient(page, client);
        await expect(pendingSellOrderLineRow.getByTestId("reference")).toHaveText("");
        await expect(pendingSellOrderLineRow.getByTestId("description")).toHaveText(customSellOrderLine.description!);
        await expect(pendingSellOrderLineRow.getByTestId("status")).toHaveText(STATUS_PENDING_LABEL);
      });

      await test.step("print the tags of the staged line, which are named after its description", async () => {
        const stagedSellOrderLineRow = await workflowStageSingleSellOrderLine(page, customSellOrderLine.id);
        await expect(stagedSellOrderLineRow.getByTestId(PART_REFERENCE_TEST_ID)).toHaveText("");
        await expect(stagedSellOrderLineRow).toContainText(customSellOrderLine.description!);

        await workflowPrintTag(
          page,
          stagedSellOrderLineRow,
          getTagNamePrefix(PartTagSource.SellOrderLine, customSellOrderLine.id),
        );
      });

      await test.step("create a delivery note, whose line keeps the description and has no price of its own", async () => {
        const previousDeliveryNoteIds = (await getDeliveryNotes()).map((deliveryNote) => deliveryNote.id);
        await expect(getTableRowByTestId(tableStagedSellOrderLines, customSellOrderLine.id)).toBeVisible();
        await buttonSubmitFormDeliveryNote.click();
        await expectSingleSuccessToast(page, DELIVERY_NOTE_CREATED_MESSAGE);

        const createdDeliveryNote = (await getDeliveryNotes()).find(
          (deliveryNote) => !previousDeliveryNoteIds.includes(deliveryNote.id),
        )!;
        const createdDeliveryNoteLines = await getDeliveryNoteLinesByDeliveryNoteId(createdDeliveryNote.id);
        expect(createdDeliveryNoteLines).toEqual([
          expect.objectContaining({
            description: customSellOrderLine.description,
            partReferenceId: null,
            quantity: customSellOrderLine.quantity,
            sellOrderLineId: customSellOrderLine.id,
            unitPrice: null,
          }),
        ]);
        [deliveryNoteLine] = createdDeliveryNoteLines;
        expect((await getSellOrderLineById(customSellOrderLine.id))?.pendingQuantity).toBe(0);
        await expect(pendingSellOrderLineRow).toHaveCount(0);
      });

      await test.step("a line can be added from the latest delivery notes and from the delivery note page", async () => {
        await getTableRowByTestId(page.getByTestId(TABLE_DELIVERY_NOTE_TEST_ID), deliveryNoteLine.deliveryNoteId)
          .getByTestId(BUTTON_EDIT_TEST_ID)
          .click();
        await workflowOpenCreateDeliveryNoteLine(page);

        await page.goto(`/delivery-note/${deliveryNoteLine.deliveryNoteId}`);
        await workflowOpenCreateDeliveryNoteLine(page);
      });

      await test.step("edit the delivery note line, which has no part", async () => {
        const dialogCreateEditDeliveryNote = await workflowOpenEditDeliveryNote(page, deliveryNoteLine.deliveryNoteId);
        const deliveryNoteLineRow = getTableRowByTestId(
          dialogCreateEditDeliveryNote.getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID),
          deliveryNoteLine.id,
        );
        await expect(deliveryNoteLineRow.getByTestId("partReference")).toHaveText("");

        await workflowEditDeliveryNoteLineQuantity(page, deliveryNoteLine.id, 2);
        await expectSingleSuccessToast(page, DELIVERY_NOTE_LINE_EDITED_MESSAGE);
        deliveryNoteLine = (await getDeliveryNoteLine({ id: deliveryNoteLine.id }))!;
        expect(deliveryNoteLine.quantity).toBe(2);
        // The part no longer delivered is pending again
        expect((await getSellOrderLineById(customSellOrderLine.id))?.pendingQuantity).toBe(1);
      });

      await test.step("invoice the line with the price of the sell order line, next to lines with their own price", async () => {
        // Albaranes migrated from the old database have Líneas with the price agreed on delivery, whether they belong to
        // a Pedido de venta or not
        const [pricedDeliveryNoteLine, pricedSellOrderDeliveryNoteLine] = await db
          .insert(dbTableDeliveryNoteLine)
          .values([
            {
              deliveryNoteId: deliveryNoteLine.deliveryNoteId,
              description: "Embalaje",
              quantity: 4,
              unitPrice: "3.25",
              vatPercentage: deliveryNoteLine.vatPercentage,
            },
            {
              deliveryNoteId: deliveryNoteLine.deliveryNoteId,
              description: customSellOrderLine.description!,
              quantity: 3,
              sellOrderLineId: customSellOrderLine.id,
              unitPrice: "6.4",
              vatPercentage: deliveryNoteLine.vatPercentage,
            },
          ])
          .returning();
        expect(Number(pricedSellOrderDeliveryNoteLine.unitPrice)).not.toBe(Number(customSellOrderLine.partPrice));

        await page.goto("/invoicing");
        await page.getByRole("button", { name: INVOICE_CREATE_TITLE }).click();
        const dialogCreateInvoice = page.getByTestId(DIALOG_CREATE_INVOICE_TEST_ID);
        await workflowPickInvoiceClient(page, dialogCreateInvoice, client);

        const tablePendingDeliveryNotes = dialogCreateInvoice.getByTestId(TABLE_PENDING_DELIVERY_NOTE_TEST_ID);
        await getTableRowByTestId(tablePendingDeliveryNotes, deliveryNoteLine.deliveryNoteId)
          .getByTestId(BUTTON_EXPANDER_TEST_ID)
          .click();
        const tablePendingDeliveryNoteLines = getTableSubrowById(
          tablePendingDeliveryNotes,
          deliveryNoteLine.deliveryNoteId,
        ).getByTestId(TABLE_PENDING_DELIVERY_NOTE_LINE_TEST_ID);
        for (const [line, unitPrice] of [
          [deliveryNoteLine, customSellOrderLine.partPrice!],
          [pricedDeliveryNoteLine, pricedDeliveryNoteLine.unitPrice!],
          [pricedSellOrderDeliveryNoteLine, pricedSellOrderDeliveryNoteLine.unitPrice!],
        ] as const) {
          const row = getTableRowByTestId(tablePendingDeliveryNoteLines, line.id);
          await expect(row.getByTestId("unitPrice")).toHaveText(formatPrice(unitPrice));
          await expect(row.getByTestId("total")).toHaveText(
            formatCents(getLineTotalInCents({ quantity: line.quantity, unitPrice })),
          );
        }
      });
    },
  );
}

{
  const client = clientsWithPendingLines[0];
  test(`deliver the returns of ${client.name}`, async ({ db, page }) => {
    const partSellOrderLine = (await getMockPendingSellOrderLines(client.id)).find(
      (line) => line.partReferenceId !== null,
    )!;
    expect(partSellOrderLine, "Wrong test set up: the client should have a pending line with part").toBeDefined();
    const partId = getMockPartByPartReferenceId(partSellOrderLine.partReferenceId)!.id;
    const [returnSellOrderLine, orderedSellOrderLine, overDeliveredSellOrderLine] = await db
      .insert(dbTableSellOrderLine)
      .values([
        {
          partPrice: "0.82",
          partReferenceId: partSellOrderLine.partReferenceId,
          pendingQuantity: -170,
          quantity: -170,
          sellOrderId: partSellOrderLine.sellOrderId,
        },
        {
          partPrice: "1.5",
          partReferenceId: partSellOrderLine.partReferenceId,
          pendingQuantity: 100,
          quantity: 100,
          sellOrderId: partSellOrderLine.sellOrderId,
        },
        {
          partPrice: "1.5",
          partReferenceId: partSellOrderLine.partReferenceId,
          pendingQuantity: 10,
          quantity: 10,
          sellOrderId: partSellOrderLine.sellOrderId,
        },
      ])
      .returning();
    const getPendingQuantity = async (sellOrderLineId: number) =>
      (await getSellOrderLineById(sellOrderLineId))?.pendingQuantity;
    const getStock = async () => (await getLatestPartStockTransactionByPartId(partId))?.finalQuantity ?? 0;
    const submitStagedQuantities = async (stagedQuantities: Array<[BaseSellOrderLine, number]>) => {
      await workflowOpenCreateDeliveryNoteForClient(page, client);
      for (const [sellOrderLine, quantity] of stagedQuantities) {
        await getTableRowByTestId(tablePendingSellOrderLines, sellOrderLine.id)
          .getByTestId(BUTTON_SUCCESS_TEST_ID)
          .click();
        const inputStagedQuantity = getEditableCellById(
          getTableRowByTestId(tableStagedSellOrderLines, sellOrderLine.id),
          "quantity",
        );
        await retypeInput(inputStagedQuantity, String(quantity));
      }
      await expect(buttonSubmitFormDeliveryNote).toBeEnabled();
      await buttonSubmitFormDeliveryNote.click();
    };
    // Creates the Albarán from the staged lines with the given quantities and returns its only line
    const createDeliveryNote = async (stagedQuantities: Array<[BaseSellOrderLine, number]>) => {
      const previousDeliveryNoteIds = (await getDeliveryNotes()).map((deliveryNote) => deliveryNote.id);
      await submitStagedQuantities(stagedQuantities);
      await expectSingleSuccessToast(page, DELIVERY_NOTE_CREATED_MESSAGE);
      const createdDeliveryNote = (await getDeliveryNotes()).find(
        (deliveryNote) => !previousDeliveryNoteIds.includes(deliveryNote.id),
      )!;
      // The Albaranes rejected before it took no number, so the numbering has no gaps
      expect(createdDeliveryNote.id).toBe(Math.max(...previousDeliveryNoteIds) + 1);
      return getDeliveryNoteLinesByDeliveryNoteId(createdDeliveryNote.id);
    };
    const expectDeliveryNoteRejected = async (stagedQuantities: Array<[BaseSellOrderLine, number]>) => {
      const previousDeliveryNotesCount = (await getDeliveryNotes()).length;
      await submitStagedQuantities(stagedQuantities);
      const message = PENDING_QUANTITY_EXCEEDED_MESSAGE(stagedQuantities[0][0].id);
      await expectRejectedToast(page, { code: "BAD_REQUEST", message, procedurePath: "deliveryNote.createWithLines" });
      expect(await getDeliveryNotes()).toHaveLength(previousDeliveryNotesCount);
    };

    await test.step("a return is pending to be delivered back, and its tags can not be printed", async () => {
      await workflowOpenCreateDeliveryNoteForClient(page, client);
      const pendingRow = getTableRowByTestId(tablePendingSellOrderLines, returnSellOrderLine.id);
      await expect(pendingRow.getByTestId("pendingQuantity")).toHaveText("-170");

      const stagedRow = await workflowStageSingleSellOrderLine(page, returnSellOrderLine.id);
      await expect(getEditableCellById(stagedRow, "quantity")).toHaveValue("-170");
      await expect(stagedRow.getByTestId(BUTTON_PRINT_TAG_TEST_ID)).toBeDisabled();
    });

    let returnDeliveryNoteLine: BaseDeliveryNoteLine;
    await test.step("delivering the return completes it and leaves the stock of the part as it was", async () => {
      const previousStock = await getStock();
      [returnDeliveryNoteLine] = await createDeliveryNote([[returnSellOrderLine, -170]]);
      expect(returnDeliveryNoteLine).toMatchObject({ quantity: -170, sellOrderLineId: returnSellOrderLine.id });
      expect(await getPendingQuantity(returnSellOrderLine.id)).toBe(0);
      await expect(getTableRowByTestId(tablePendingSellOrderLines, returnSellOrderLine.id)).toHaveCount(0);
      expect(await getStock()).toBe(previousStock);

      await page.goto(`/part/${partId}?tab=${PartTab.History}`);
      await expect(
        page.getByTestId(TABLE_PART_DELIVERY_NOTE_CONSUMPTIONS_TEST_ID).getByText(PART_RETURNED_MESSAGE(170)),
      ).toBeVisible();
    });

    await test.step("the return totals a negative amount, and a negative price turns it positive", async () => {
      const dialogCreateEditDeliveryNote = await workflowOpenEditDeliveryNote(
        page,
        returnDeliveryNoteLine.deliveryNoteId,
      );
      const row = getTableRowByTestId(
        dialogCreateEditDeliveryNote.getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID),
        returnDeliveryNoteLine.id,
      );
      await expect(row.getByTestId(BUTTON_PRINT_TAG_TEST_ID)).toBeDisabled();
      await expect(row.getByTestId("total")).toHaveText(
        formatCents(getLineTotalInCents({ quantity: -170, unitPrice: returnSellOrderLine.partPrice })),
      );

      const inputUnitPrice = getPartPriceInput(row, "unitPrice");
      await inputUnitPrice.clear();
      await inputUnitPrice.pressSequentially("-0.5");
      await inputUnitPrice.blur();
      await expectSingleSuccessToast(page, DELIVERY_NOTE_LINE_PRICE_EDITED_MESSAGE);
      expect((await getDeliveryNoteLine({ id: returnDeliveryNoteLine.id }))?.unitPrice).toBe("-0.5");
      await expect(row.getByTestId("total")).toHaveText(formatCents(8500n));
      await expect(dialogCreateEditDeliveryNote.getByTestId(SPAN_DELIVERY_NOTE_LINES_TOTAL_TEST_ID)).toContainText(
        formatCents(8500n),
      );
    });

    await test.step("deleting the delivered return makes it pending again", async () => {
      await workflowDeleteDeliveryNote(page, returnDeliveryNoteLine.deliveryNoteId);
      expect(await getPendingQuantity(returnSellOrderLine.id)).toBe(-170);
    });

    await test.step("a delivery of the opposite sign can not take the pending quantity past the quantity", async () => {
      // Nothing of the return was delivered back yet, so there is nothing to give back
      await expectDeliveryNoteRejected([[returnSellOrderLine, 20]]);
      expect(await getPendingQuantity(returnSellOrderLine.id)).toBe(-170);
    });

    await test.step("a return against an ordered line gives back at most what was delivered of it", async () => {
      await createDeliveryNote([[orderedSellOrderLine, 60]]);
      expect(await getPendingQuantity(orderedSellOrderLine.id)).toBe(40);
      const previousStock = await getStock();
      const [firstReturnLine] = await createDeliveryNote([[orderedSellOrderLine, -30]]);
      expect(await getPendingQuantity(orderedSellOrderLine.id)).toBe(70);
      expect(await getStock()).toBe(previousStock);

      await expectDeliveryNoteRejected([[orderedSellOrderLine, -100]]);
      expect(await getPendingQuantity(orderedSellOrderLine.id)).toBe(70);

      const [secondReturnLine] = await createDeliveryNote([[orderedSellOrderLine, -30]]);
      expect(await getPendingQuantity(orderedSellOrderLine.id)).toBe(100);

      // Nothing was clamped, so deleting the Albarán takes away exactly what it gave back
      await workflowDeleteDeliveryNote(page, secondReturnLine.deliveryNoteId);
      expect(await getPendingQuantity(orderedSellOrderLine.id)).toBe(70);

      await workflowOpenEditDeliveryNote(page, firstReturnLine.deliveryNoteId);
      const inputQuantity = await workflowEditDeliveryNoteLineQuantity(page, firstReturnLine.id, -100);
      const exceededMessage = PENDING_QUANTITY_EXCEEDED_MESSAGE(orderedSellOrderLine.id);
      await expectRejectedToast(page, {
        code: "BAD_REQUEST",
        message: exceededMessage,
        procedurePath: "deliveryNoteLine.update",
      });
      await expect(inputQuantity).toHaveValue("-30");
      expect((await getDeliveryNoteLine({ id: firstReturnLine.id }))?.quantity).toBe(-30);
      expect(await getPendingQuantity(orderedSellOrderLine.id)).toBe(70);
    });

    await test.step("after an over-delivery, editing or deleting an Albarán does not ask for delivered parts", async () => {
      const [firstLine] = await createDeliveryNote([[overDeliveredSellOrderLine, 6]]);
      const [secondLine] = await createDeliveryNote([[overDeliveredSellOrderLine, 8]]);
      expect(await getPendingQuantity(overDeliveredSellOrderLine.id)).toBe(0);

      await workflowOpenEditDeliveryNote(page, secondLine.deliveryNoteId);
      await workflowEditDeliveryNoteLineQuantity(page, secondLine.id, 6);
      await expectSingleSuccessToast(page, DELIVERY_NOTE_LINE_EDITED_MESSAGE);
      expect(await getPendingQuantity(overDeliveredSellOrderLine.id)).toBe(0);

      await workflowDeleteDeliveryNote(page, firstLine.deliveryNoteId);
      expect(await getPendingQuantity(overDeliveredSellOrderLine.id)).toBe(4);
    });

    await test.step("a staged quantity of 0 is rejected", async () => {
      await workflowOpenCreateDeliveryNoteForClient(page, client);
      const stagedRow = await workflowStageSingleSellOrderLine(page, returnSellOrderLine.id);
      const inputStagedQuantity = getEditableCellById(stagedRow, "quantity");
      await inputStagedQuantity.clear();
      await inputStagedQuantity.pressSequentially("0");
      await expect(buttonSubmitFormDeliveryNote).toBeDisabled();
    });
  });
}

{
  const client = clientsWithPendingLines[0];
  test(
    `a part of ${client.name} pending in several sell orders is staged, served and tagged as one`,
    { annotation: TestAnnotations.ResetTags },
    async ({ db, page }) => {
      const mockPendingSellOrderLines = await getMockPendingSellOrderLines(client.id);
      const mockPartRow = getMockStagedPartRows(mockPendingSellOrderLines).find((row) => row.lines.length > 1)!;
      expect(mockPartRow, "Some Artículo should be pending in more than one Línea").toBeDefined();
      const [mockFirstLine, mockLastLine] = [mockPartRow.lines[0], mockPartRow.lines.at(-1)!];
      const mockSellOrder = getMockSellOrderById(mockFirstLine.sellOrderId)!;
      expect(
        mockPartRow.lines.every(
          (line) => line.sellOrderId === mockSellOrder.id && line.requestedDeliveryDate === null,
        ) &&
          mockFirstLine.pendingQuantity > mockLastLine.pendingQuantity &&
          mockPartRow.quantity - mockFirstLine.pendingQuantity > 1 &&
          mockSellOrder.clientReference !== null,
        "Wrong test set up: the Líneas of the Artículo should share a Pedido with reference and have no delivery " +
          "date, the first one pending more than the last one, and the ones after the first pending more than 1",
      ).toBe(true);

      // A Pedido without the reference of the Cliente is named by its number on the screen, but not on the tag
      const [noReferenceSellOrder] = await db
        .insert(dbTableSellOrder)
        .values({ clientId: client.id, receptionDate: MOCK_INITIAL_DATE })
        .returning();
      const partLine = { partPrice: "1", partReferenceId: mockFirstLine.partReferenceId };
      const [earliestLine, returnLine] = await db
        .insert(dbTableSellOrderLine)
        .values([
          {
            ...partLine,
            pendingQuantity: 7,
            quantity: 7,
            requestedDeliveryDate: MOCK_INITIAL_DATE,
            sellOrderId: noReferenceSellOrder.id,
          },
          { ...partLine, pendingQuantity: -2, quantity: -2, sellOrderId: mockSellOrder.id },
        ])
        .returning();
      // Dated after the earliest line, the first mock line is still served before the ones without date
      const laterDeliveryDate = addDays(MOCK_INITIAL_DATE, 5);
      await db
        .update(dbTableSellOrderLine)
        .set({ requestedDeliveryDate: laterDeliveryDate })
        .where(eq(dbTableSellOrderLine.id, mockFirstLine.id));
      // In the order they are served in
      const partLines = [earliestLine, ...mockPartRow.lines];
      const partTotal = earliestLine.pendingQuantity + mockPartRow.quantity;
      const [otherReference, mockReference] = [String(noReferenceSellOrder.id), mockSellOrder.clientReference!];
      const deliveryDate = formatDate(earliestLine.requestedDeliveryDate)!;
      const partRow = getTableRowByTestId(tableStagedSellOrderLines, earliestLine.id);
      const inputPartQuantity = getEditableCellById(partRow, "quantity");
      const tagNamePrefix = getTagNamePrefix(PartTagSource.SellOrderLine, earliestLine.id);
      const getButtonStage = (line: BaseSellOrderLine) =>
        getTableRowByTestId(tablePendingSellOrderLines, line.id).getByTestId(BUTTON_SUCCESS_TEST_ID);
      const createDeliveryNote = async () => {
        const previousDeliveryNoteIds = (await getDeliveryNotes()).map((deliveryNote) => deliveryNote.id);
        await expect(buttonSubmitFormDeliveryNote).toBeEnabled();
        await buttonSubmitFormDeliveryNote.click();
        await expectSingleSuccessToast(page, DELIVERY_NOTE_CREATED_MESSAGE);
        const createdDeliveryNote = (await getDeliveryNotes()).find(
          (deliveryNote) => !previousDeliveryNoteIds.includes(deliveryNote.id),
        )!;
        return getDeliveryNoteLinesByDeliveryNoteId(createdDeliveryNote.id);
      };

      await test.step("the lines of a part make one row led by its earliest line, whatever order they are staged in", async () => {
        await workflowOpenCreateDeliveryNoteForClient(page, client);
        let stagedQuantity = 0;
        // Each line staged is earlier than the ones already staged, so it takes the lead of the row
        for (const line of [...partLines].reverse()) {
          await getButtonStage(line).click();
          stagedQuantity += line.pendingQuantity;
          await assertTableRowCount(tableStagedSellOrderLines, 1);
          const inputQuantity = getEditableCellById(
            getTableRowByTestId(tableStagedSellOrderLines, line.id),
            "quantity",
          );
          await expect(inputQuantity).toHaveValue(String(stagedQuantity));
          await expect(inputQuantity).toBeFocused();
        }
        await expect(partRow.getByTestId(SELL_ORDERS_TEST_ID).getByRole("link")).toHaveText([
          otherReference,
          mockReference,
        ]);
        await expect(partRow.getByTestId(PART_REFERENCE_TEST_ID).getByRole("link")).toHaveText(
          [...new Set(partLines.map((line) => line.partReferenceId))].map(
            (partReferenceId) => getMockPartReferenceById(partReferenceId)!.reference,
          ),
        );

        // A return of the part is staged apart, so it never cancels out a delivery of it
        await getButtonStage(returnLine).click();
        await assertTableRowCount(tableStagedSellOrderLines, 2);
        const returnRow = getTableRowByTestId(tableStagedSellOrderLines, returnLine.id);
        await expect(getEditableCellById(returnRow, "quantity")).toHaveValue(String(returnLine.pendingQuantity));
        await expect(returnRow.getByTestId(BUTTON_PRINT_TAG_TEST_ID)).toBeDisabled();
        await expect(inputPartQuantity).toHaveValue(String(partTotal));
        await returnRow.getByTestId(BUTTON_UNSTAGE_TEST_ID).click();
        await assertTableRowCount(tableStagedSellOrderLines, 1);
      });

      await test.step("the tags share the units among the Pedidos, the earliest first, with one entry per Pedido with reference", async () => {
        // The first tag ends a unit before the earliest Pedido does, the second one a unit after the first mock line
        // does, so it holds both Pedidos and every date, and the third one only the lines without date
        const firstTagQuantity = earliestLine.pendingQuantity - 1;
        const secondTagQuantity = 1 + mockFirstLine.pendingQuantity + 1;
        const thirdTagQuantity = partTotal - firstTagQuantity - secondTagQuantity;
        // An input per Pedido, in the order they are served: the one without reference and the mock one
        const [firstTag, secondTag, thirdTag, ...otherTags] = await workflowPrintTag(page, partRow, tagNamePrefix, {
          tagsPartQuantities: [
            [firstTagQuantity, 0],
            [1, secondTagQuantity - 1],
            [0, thirdTagQuantity],
          ],
          expectDialog: async (dialog) => {
            // On the screen a Pedido without reference is named by its number
            await expect(dialog.getByTestId(SPAN_TAG_SELL_ORDER_TEST_ID)).toContainText([
              `${otherReference}: ${earliestLine.pendingQuantity}`,
              `${mockReference}: ${mockPartRow.quantity}`,
            ]);
          },
        });
        expect(otherTags).toEqual([]);
        expect(firstTag).toContain(getTagClientText(client.name));
        expectTagField(firstTag, DELIVERY_LABEL, deliveryDate);
        expect(firstTag).not.toContain(`${SELL_ORDER_LABEL}: `);
        expectTagField(firstTag, QUANTITY_LABEL, firstTagQuantity);
        expect(firstTag).not.toContain(mockReference);

        expectTagField(secondTag, DELIVERY_LABEL, deliveryDate);
        expect(secondTag).not.toContain(formatDate(laterDeliveryDate)!);
        expect(secondTag).toContain(getTagSellOrderText(mockReference, secondTagQuantity - 1, 1));
        expect(secondTag.split(mockReference)).toHaveLength(2);
        expectTagField(secondTag, TOTAL_LABEL, secondTagQuantity);

        expectTagField(thirdTag, DELIVERY_LABEL, null);
        expect(thirdTag).toContain(getTagSellOrderText(mockReference, thirdTagQuantity, 1));
      });

      await test.step("unstaging the part unstages all of its lines", async () => {
        await partRow.getByTestId(BUTTON_UNSTAGE_TEST_ID).click();
        await expect(getDivDisabledMessage(tableStagedSellOrderLines)).toBeVisible();
      });

      const lowerTotal = earliestLine.pendingQuantity + 1;
      const servedOfMockFirstLine = lowerTotal - earliestLine.pendingQuantity + mockLastLine.pendingQuantity;
      let deliveryNoteLines: Array<BaseDeliveryNoteLine> = [];
      await test.step("the total of a part fills its earliest lines first, also when a line joins it", async () => {
        await getButtonStage(earliestLine).click();
        // A lone Pedido has nothing to merge
        await partRow.getByTestId(BUTTON_PRINT_TAG_TEST_ID).click();
        const dialogPrintTag = page.getByTestId(DIALOG_TAG_PRINT_CONTENT_TEST_ID);
        await expect(dialogPrintTag.getByTestId(INPUT_TAG_PART_QUANTITY_TEST_ID)).toHaveCount(1);
        await expect(dialogPrintTag.getByTestId(CHECKBOX_MERGE_TAG_SELL_ORDERS_TEST_ID)).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(dialogPrintTag).not.toBeVisible();
        await getButtonStage(mockFirstLine).click();
        await retypeInput(inputPartQuantity, String(lowerTotal));

        // The units of the joining line go to the earlier line that was not filled, so the joining one is left at 0
        await getButtonStage(mockLastLine).click();
        const total = lowerTotal + mockLastLine.pendingQuantity;
        await expect(inputPartQuantity).toHaveValue(String(total));

        // Nothing to serve blocks both Albaranes and the tags, also while another part still has units to serve. An
        // empty total and a lone minus sign leave nothing to serve either
        await getButtonStage(returnLine).click();
        for (const typedTotal of ["", "-", "0"]) {
          await retypeInput(inputPartQuantity, typedTotal);
          await expect(buttonSubmitFormDeliveryNote).toBeDisabled();
          await expect(page.getByTestId(BUTTON_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID)).toBeDisabled();
          await expect(partRow.getByTestId(BUTTON_PRINT_TAG_TEST_ID)).toBeDisabled();
        }
        await getTableRowByTestId(tableStagedSellOrderLines, returnLine.id).getByTestId(BUTTON_UNSTAGE_TEST_ID).click();
        await expect(buttonSubmitFormDeliveryNote).toBeDisabled();
        await retypeInput(inputPartQuantity, String(total));

        // The lines left at 0 are left out of the tag, which holds the whole total by default
        const [tag, ...otherTags] = await workflowPrintTag(page, partRow, tagNamePrefix);
        expect(otherTags).toEqual([]);
        expect(tag).toContain(getTagSellOrderText(mockReference, servedOfMockFirstLine, 1));
        expectTagField(tag, TOTAL_LABEL, total);

        deliveryNoteLines = await createDeliveryNote();
        expect(deliveryNoteLines).toHaveLength(2);
        expect(deliveryNoteLines).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ quantity: earliestLine.pendingQuantity, sellOrderLineId: earliestLine.id }),
            expect.objectContaining({ quantity: servedOfMockFirstLine, sellOrderLineId: mockFirstLine.id }),
          ]),
        );
        await expect(getTableRowByTestId(tablePendingSellOrderLines, earliestLine.id)).toHaveCount(0);
        await expect(
          getTableRowByTestId(tablePendingSellOrderLines, mockFirstLine.id).getByTestId("pendingQuantity"),
        ).toHaveText(String(mockFirstLine.pendingQuantity - servedOfMockFirstLine));
        await expect(
          getTableRowByTestId(tablePendingSellOrderLines, mockLastLine.id).getByTestId("pendingQuantity"),
        ).toHaveText(String(mockLastLine.pendingQuantity));
      });

      await test.step("the tag of a served line of a Pedido without reference names no Pedido", async () => {
        const deliveryNoteLine = deliveryNoteLines.find((line) => line.sellOrderLineId === earliestLine.id)!;
        const dialogEditDeliveryNote = await workflowOpenEditDeliveryNote(page, deliveryNoteLine.deliveryNoteId);
        const deliveryNoteLineTagNamePrefix = getTagNamePrefix(PartTagSource.DeliveryNoteLine, deliveryNoteLine.id);
        const [tag, ...otherTags] = await workflowPrintTag(
          page,
          getTableRowByTestId(
            dialogEditDeliveryNote.getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID),
            deliveryNoteLine.id,
          ),
          deliveryNoteLineTagNamePrefix,
          {
            expectDialog: async (dialog) => {
              await expect(dialog.getByTestId(SPAN_TAG_LINE_SELL_ORDER_TEST_ID)).toHaveText(
                `${SELL_ORDER_LABEL}: ${getSellOrderReference(noReferenceSellOrder)}`,
              );
              await expect(dialog.getByTestId(SPAN_TAG_SELL_ORDER_TEST_ID)).toHaveCount(0);
              await expect(dialog.getByTestId(CHECKBOX_MERGE_TAG_SELL_ORDERS_TEST_ID)).toHaveCount(0);

              // A new tag has no units yet, so it can not be printed
              const buttonSubmit = dialog.getByTestId(BUTTON_SUBMIT_TEST_ID);
              await dialog.getByTestId(BUTTON_ADD_TAG_GROUP_TEST_ID).click();
              await expect(buttonSubmit).toBeDisabled();
              await dialog.getByRole("button", { name: REMOVE_LABEL_GROUP_LABEL }).last().click();

              const labels = dialog.getByTestId(INPUT_TAG_QUANTITY_TEST_ID);
              await labels.fill(String(MAX_UNCONFIRMED_TAGS + 1));
              await buttonSubmit.click();
              const dialogConfirm = page.getByTestId(DIALOG_CONFIRM_PRINT_TAGS_TEST_ID);
              await expect(dialogConfirm).toContainText(getPrintTagsConfirmationMessage(MAX_UNCONFIRMED_TAGS + 1));
              await dialogConfirm.getByTestId(BUTTON_CANCEL_TEST_ID).click();
              await expect(dialogConfirm).not.toBeVisible();
              await labels.fill("1");
            },
          },
        );
        expect(otherTags).toEqual([]);
        expect(tag).toContain(getTagClientText(client.name));
        expectTagField(tag, DELIVERY_LABEL, deliveryDate);
        expect(tag).not.toContain(`${SELL_ORDER_LABEL}: `);
        expectTagField(tag, QUANTITY_LABEL, deliveryNoteLine.quantity);
        expect(tag).not.toContain(mockReference);
      });

      await test.step("the latest line of a part keeps the units beyond what is pending when another Albarán serves the earliest one", async () => {
        const extraUnits = 5;
        const pendingOfMockFirstLine = mockFirstLine.pendingQuantity - servedOfMockFirstLine;
        await workflowOpenCreateDeliveryNoteForClient(page, client);
        await getButtonStage(mockFirstLine).click();
        await getButtonStage(mockLastLine).click();
        const inputQuantity = getEditableCellById(
          getTableRowByTestId(tableStagedSellOrderLines, mockFirstLine.id),
          "quantity",
        );
        const total = pendingOfMockFirstLine + mockLastLine.pendingQuantity + extraUnits;
        await expect(inputQuantity).toHaveValue(String(total - extraUnits));
        await retypeInput(inputQuantity, String(total));

        await inAnotherTab(page, async (anotherPage) => {
          await workflowOpenCreateDeliveryNoteForClient(anotherPage, client);
          await workflowStageSingleSellOrderLine(anotherPage, mockFirstLine.id);
          await getButtonSubmitFormDeliveryNote(anotherPage).click();
          await expectSingleSuccessToast(anotherPage, DELIVERY_NOTE_CREATED_MESSAGE);
        });

        // The row is now led by the next line, with only its own units
        await assertTableRowCount(tableStagedSellOrderLines, 1);
        await expect(
          getEditableCellById(getTableRowByTestId(tableStagedSellOrderLines, mockLastLine.id), "quantity"),
        ).toHaveValue(String(mockLastLine.pendingQuantity + extraUnits));

        const lines = await createDeliveryNote();
        expect(lines).toEqual([
          expect.objectContaining({
            quantity: mockLastLine.pendingQuantity + extraUnits,
            sellOrderLineId: mockLastLine.id,
          }),
        ]);
        for (const line of [mockFirstLine, mockLastLine]) {
          await expect(getTableRowByTestId(tablePendingSellOrderLines, line.id)).toHaveCount(0);
          expect((await getSellOrderLineById(line.id))?.pendingQuantity).toBe(0);
        }
      });
    },
  );
}

{
  const client = clientsWithPendingLines[0];
  test(`two delivery notes of ${client.name} sent at the same time cannot deliver the same pending parts twice`, async ({
    db,
    page,
  }) => {
    const partSellOrderLine = (await getMockPendingSellOrderLines(client.id)).find(
      (line) => line.partReferenceId !== null,
    )!;
    expect(partSellOrderLine, "Wrong test set up: the client should have a pending line with part").toBeDefined();
    const [sellOrderLine] = await db
      .insert(dbTableSellOrderLine)
      .values({
        partPrice: "1.5",
        partReferenceId: partSellOrderLine.partReferenceId,
        pendingQuantity: 10,
        quantity: 10,
        sellOrderId: partSellOrderLine.sellOrderId,
      })
      .returning();
    const previousDeliveryNoteIds = (await getDeliveryNotes()).map((deliveryNote) => deliveryNote.id);

    await inAnotherTab(page, async (anotherPage) => {
      const pages = [page, anotherPage];
      for (const tabPage of pages) {
        await workflowOpenCreateDeliveryNoteForClient(tabPage, client);
        const stagedRow = await workflowStageSingleSellOrderLine(tabPage, sellOrderLine.id);
        await expect(getEditableCellById(stagedRow, "quantity")).toHaveValue(String(sellOrderLine.pendingQuantity));
      }

      // Holding the line until both requests wait for it makes them reach it before either one is committed, which is
      // how two delivery notes sent at the same time race
      await db.transaction(async (tx) => {
        await tx.select().from(dbTableSellOrderLine).where(eq(dbTableSellOrderLine.id, sellOrderLine.id)).for("update");
        for (const tabPage of pages) {
          await getButtonSubmitFormDeliveryNote(tabPage).click();
        }
        await expect.poll(async () => countBlockedTransactions(db)).toBe(pages.length);
      });

      const toastTypes = await Promise.all(
        pages.map(async (tabPage) => {
          await expect(getToasts(tabPage)).toHaveCount(1);
          return getToastType(getToasts(tabPage).first());
        }),
      );
      expect(toastTypes).toEqual(expect.arrayContaining([ToastType.Error, ToastType.Success]));
      const message = SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE(sellOrderLine.id);
      await expectSingleToast(pages[toastTypes.indexOf(ToastType.Error)], message);
      await expectSingleSuccessToast(pages[toastTypes.indexOf(ToastType.Success)], DELIVERY_NOTE_CREATED_MESSAGE);
      expectRejectedMutation({ code: "BAD_REQUEST", message, procedurePath: "deliveryNote.createWithLines" });
    });

    const createdDeliveryNotes = (await getDeliveryNotes()).filter(
      (deliveryNote) => !previousDeliveryNoteIds.includes(deliveryNote.id),
    );
    expect(createdDeliveryNotes).toHaveLength(1);
    expect(
      (await getDeliveryNoteLinesByDeliveryNoteId(createdDeliveryNotes[0].id)).map((line) => line.quantity),
    ).toEqual([sellOrderLine.pendingQuantity]);
    expect((await getSellOrderLineById(sellOrderLine.id))?.pendingQuantity).toBe(0);
  });
}

{
  const client = clientsWithPendingLines[0];
  test(`a line of ${client.name} deleted while its delivery note is sent is not delivered`, async ({ page }) => {
    const sellOrderLine = (await getMockPendingSellOrderLines(client.id))[0];
    const previousDeliveryNotesCount = (await getDeliveryNotes()).length;
    await workflowOpenCreateDeliveryNoteForClient(page, client);
    await workflowStageSingleSellOrderLine(page, sellOrderLine.id);

    await holdRequestWhile({
      page,
      procedurePath: "deliveryNote.createWithLines",
      send: async () => getButtonSubmitFormDeliveryNote(page).click(),
      meanwhile: async () =>
        inAnotherTab(page, async (anotherPage) => {
          await workflowOpenSellOrder(anotherPage, sellOrderLine.sellOrderId);
          await workflowDeleteSellOrderLine(anotherPage, sellOrderLine.id);
        }),
    });

    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE(sellOrderLine.id),
      procedurePath: "deliveryNote.createWithLines",
    });
    expect(await getDeliveryNotes()).toHaveLength(previousDeliveryNotesCount);
  });
}

{
  const client = clientsWithPendingLines[0];
  test(`the pending quantity of a line of ${client.name} follows its deliveries and its quantity`, async ({
    db,
    page,
  }) => {
    const partSellOrderLine = (await getMockPendingSellOrderLines(client.id)).find(
      (line) => line.partReferenceId !== null,
    )!;
    expect(partSellOrderLine, "Wrong test set up: the client should have a pending line with part").toBeDefined();
    const [sellOrderLine] = await db
      .insert(dbTableSellOrderLine)
      .values({
        partPrice: "1.5",
        partReferenceId: partSellOrderLine.partReferenceId,
        pendingQuantity: 10,
        quantity: 10,
        sellOrderId: partSellOrderLine.sellOrderId,
      })
      .returning();
    const deliveredQuantity = 4;
    const previousDeliveryNoteIds = (await getDeliveryNotes()).map((deliveryNote) => deliveryNote.id);

    await test.step("an edit of the sell order line keeps the parts delivered while it was sent", async () => {
      const newPartPrice = "2.5";
      await workflowOpenSellOrder(page, sellOrderLine.sellOrderId);
      const inputPartPrice = getTableRowByTestId(page.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), sellOrderLine.id)
        .getByTestId("partPrice")
        .getByTestId(INPUT_PART_PRICE_TEST_ID);
      await inputPartPrice.clear();
      await inputPartPrice.pressSequentially(newPartPrice);

      // The page sends the price with the row it had before the Albarán, as if another computer delivered meanwhile
      await holdRequestWhile({
        page,
        procedurePath: "sellOrderLine.update",
        send: async () => inputPartPrice.press("Enter"),
        meanwhile: async () =>
          inAnotherTab(page, async (anotherPage) => {
            await workflowOpenCreateDeliveryNoteForClient(anotherPage, client);
            const inputStagedQuantity = getEditableCellById(
              await workflowStageSingleSellOrderLine(anotherPage, sellOrderLine.id),
              "quantity",
            );
            await retypeInput(inputStagedQuantity, String(deliveredQuantity));
            await getButtonSubmitFormDeliveryNote(anotherPage).click();
            await expectSingleSuccessToast(anotherPage, DELIVERY_NOTE_CREATED_MESSAGE);
          }),
      });

      await expectSingleSuccessToast(page, SELL_ORDER_LINE_EDITED_MESSAGE);
      expect(await getSellOrderLineById(sellOrderLine.id)).toMatchObject({
        partPrice: newPartPrice,
        pendingQuantity: sellOrderLine.quantity - deliveredQuantity,
      });
    });

    const deliveredAfterEdits =
      await test.step("two edits of the quantity of its delivery note line at the same time both count", async () => {
        const createdDeliveryNote = (await getDeliveryNotes()).find(
          (deliveryNote) => !previousDeliveryNoteIds.includes(deliveryNote.id),
        )!;
        const [deliveryNoteLine] = await getDeliveryNoteLinesByDeliveryNoteId(createdDeliveryNote.id);
        expect(deliveryNoteLine.quantity).toBe(deliveredQuantity);
        const editedQuantities = [5, 7];

        await inAnotherTab(page, async (anotherPage) => {
          const pages = [page, anotherPage];
          for (const tabPage of pages) {
            await workflowOpenEditDeliveryNote(tabPage, createdDeliveryNote.id);
          }

          // Holding the line until both edits wait for it makes them reach it before either one is committed, which is
          // how two edits at the same time race
          await db.transaction(async (tx) => {
            await tx
              .select()
              .from(dbTableDeliveryNoteLine)
              .where(eq(dbTableDeliveryNoteLine.id, deliveryNoteLine.id))
              .for("update");
            for (const [index, tabPage] of pages.entries()) {
              await workflowEditDeliveryNoteLineQuantity(tabPage, deliveryNoteLine.id, editedQuantities[index]);
            }
            await expect.poll(async () => countBlockedTransactions(db)).toBe(pages.length);
          });

          for (const tabPage of pages) {
            await expectSingleSuccessToast(tabPage, DELIVERY_NOTE_LINE_EDITED_MESSAGE);
          }
        });

        // The last edit wins, and the pending quantity follows whichever it was
        const editedQuantity = (await getDeliveryNoteLine({ id: deliveryNoteLine.id }))!.quantity;
        expect(editedQuantities).toContain(editedQuantity);
        expect((await getSellOrderLineById(sellOrderLine.id))?.pendingQuantity).toBe(
          sellOrderLine.quantity - editedQuantity,
        );
        return editedQuantity;
      });

    await test.step("lowering the quantity to what was delivered completes the line, raising it adds the difference", async () => {
      await workflowOpenSellOrder(page, sellOrderLine.sellOrderId);
      const inputQuantity = getEditableCellById(
        getTableRowByTestId(page.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), sellOrderLine.id),
        "quantity",
      );
      // Below what was delivered nothing is pending either, and nothing is given back from it when raised again
      for (const [quantity, pendingQuantity] of [
        [deliveredAfterEdits - 2, 0],
        [deliveredAfterEdits, 0],
        [deliveredAfterEdits + 2, 2],
      ]) {
        await workflowEditSellOrderLineCell(page, inputQuantity, String(quantity));
        expect(await getSellOrderLineById(sellOrderLine.id)).toMatchObject({ pendingQuantity, quantity });
      }
    });
  });
}

for (const client of clientsWithPendingLines) {
  test(`sort the pending sell order lines of ${client.name} and hide the staged ones`, async ({ db, page }) => {
    await test.step("pending sell order lines are sorted by delivery date keeping the lines of the same part together", async () => {
      const mockPendingSellOrderLines = await getMockPendingSellOrderLines(client.id);
      expect(
        mockPendingSellOrderLines.every((line) => line.requestedDeliveryDate === null),
        "The mock pending lines of the Cliente are expected without delivery date",
      ).toBe(true);

      const samePartReferenceId = 2;
      const samePartPendingLine = mockPendingSellOrderLines.find(
        (line) =>
          line.partReferenceId !== samePartReferenceId &&
          getMockPartByPartReferenceId(line.partReferenceId)?.id ===
            getMockPartByPartReferenceId(samePartReferenceId)?.id,
      )!;
      expect(samePartPendingLine, "A pending line of the same part with another reference is needed").toBeDefined();
      const otherPartReferenceId = 10;
      const line = { pendingQuantity: 1, quantity: 1, sellOrderId: samePartPendingLine.sellOrderId };

      const [earliestLine, laterLine, noDateLine, customLine, samePartLine] = await db
        .insert(dbTableSellOrderLine)
        .values([
          { ...line, partReferenceId: otherPartReferenceId, requestedDeliveryDate: addDays(MOCK_INITIAL_DATE, 1) },
          { ...line, partReferenceId: otherPartReferenceId, requestedDeliveryDate: addDays(MOCK_INITIAL_DATE, 5) },
          { ...line, partReferenceId: otherPartReferenceId, requestedDeliveryDate: null },
          { ...line, description: "Portes", partPrice: "12.5", requestedDeliveryDate: addDays(MOCK_INITIAL_DATE, 2) },
          { ...line, partReferenceId: samePartReferenceId, requestedDeliveryDate: addDays(MOCK_INITIAL_DATE, 3) },
        ])
        .returning();

      await workflowOpenCreateDeliveryNoteForClient(page, client);
      const rows = getTableRows(tablePendingSellOrderLines);
      await expect(rows).toHaveCount(mockPendingSellOrderLines.length + 5);
      const rowIds = await Promise.all((await rows.all()).map(getTestId));

      // A line without delivery date stays with the lines of its part, and a part goes where its earliest line goes
      expect(rowIds.slice(0, 6)).toEqual([
        earliestLine.id,
        laterLine.id,
        noDateLine.id,
        customLine.id,
        samePartLine.id,
        samePartPendingLine.id,
      ]);
      expect(rowIds.slice(6)).toEqual(
        expect.arrayContaining(
          mockPendingSellOrderLines
            .filter((pendingLine) => pendingLine.id !== samePartPendingLine.id)
            .map((pendingLine) => pendingLine.id),
        ),
      );
    });

    await test.step("staged sell order lines can be hidden from the pending sell order lines", async () => {
      const [stagedLine, otherLine] = await getMockPendingSellOrderLines(client.id);
      expect(otherLine, "At least two pending lines of the Cliente are needed").toBeDefined();
      const checkboxShowStagedLines = page.getByTestId(CHECKBOX_SHOW_STAGED_LINES_TEST_ID);
      const stagedLineRow = getTableRowByTestId(tablePendingSellOrderLines, stagedLine.id);
      const otherLineRow = getTableRowByTestId(tablePendingSellOrderLines, otherLine.id);

      await workflowOpenCreateDeliveryNoteForClient(page, client);
      await openPopover(buttonPendingSettings);
      await expect(checkboxShowStagedLines).not.toBeChecked();
      await closePopover(page, buttonPendingSettings);
      await workflowStageSingleSellOrderLine(page, stagedLine.id);

      await expect(stagedLineRow).toHaveCount(0);
      await expect(otherLineRow).toBeVisible();

      await openPopover(buttonPendingSettings);
      await checkboxShowStagedLines.click();
      await expect(checkboxShowStagedLines).toBeChecked();
      await expect(stagedLineRow).toBeVisible();
      await expect(otherLineRow).toBeVisible();

      await page.getByText(SHOW_PREPARED_LINES_LABEL).click();
      await expect(checkboxShowStagedLines).not.toBeChecked();
      await expect(stagedLineRow).toHaveCount(0);
      await closePopover(page, buttonPendingSettings);
      await getTableRowByTestId(tableStagedSellOrderLines, stagedLine.id).getByTestId(BUTTON_UNSTAGE_TEST_ID).click();
      await expect(stagedLineRow).toBeVisible();
      await expect(otherLineRow).toBeVisible();
    });
  });
}

{
  const client = clientsWithPendingLines[0];
  test(`the pending lines of ${client.name} scroll in their table, and all the staged rows are shown at once`, async ({
    baseURL,
    browser,
    db,
    page,
  }) => {
    // Each line is of its own part, so every one of them is also a row of its own once staged
    const parts = await db
      .insert(dbTablePart)
      .values(
        Array.from({ length: PENDING_SELL_ORDER_LINES_VISIBLE_ROWS_COUNT + 1 }, (_, index) => ({
          description: `Scrolled ${index}`,
        })),
      )
      .returning();
    const partReferences = await db
      .insert(dbTablePartReference)
      .values(
        parts.map((part) => ({
          clientDescription: part.description,
          clientId: client.id,
          partId: part.id,
          reference: `SCROLLED-${part.id}`,
        })),
      )
      .returning();
    const [sellOrder] = await db
      .insert(dbTableSellOrder)
      .values({ clientId: client.id, receptionDate: MOCK_INITIAL_DATE })
      .returning();
    const scrolledLines = await db
      .insert(dbTableSellOrderLine)
      .values(
        partReferences.map((partReference) => ({
          partPrice: "1",
          partReferenceId: partReference.id,
          pendingQuantity: 1,
          quantity: 1,
          sellOrderId: sellOrder.id,
        })),
      )
      .returning();
    const mockPendingSellOrderLines = await getMockPendingSellOrderLines(client.id);
    const pendingCount = mockPendingSellOrderLines.length + scrolledLines.length;
    const stagedRowsCount = getMockStagedPartRows(mockPendingSellOrderLines).length + scrolledLines.length;
    const pendingRows = getTableRows(tablePendingSellOrderLines);

    await workflowOpenCreateDeliveryNoteForClient(page, client);

    await test.step("the selected client is kept in the url", async () => {
      await page.reload();
      await assertComboboxValue(page.getByTestId(COMBOBOX_CLIENT_TEST_ID), String(client.id));
      await assertTableRowCount(tablePendingSellOrderLines, pendingCount);
    });

    await test.step("every pending line is shown at once, in a table that scrolls instead of growing", async () => {
      await expect(pendingRows).toHaveCount(pendingCount);
      await expect(getTablePagerButton(tablePendingSellOrderLines, NEXT_PAGE_LABEL)).toHaveCount(0);
      await expect
        .poll(async () => tablePendingSellOrderLines.evaluate((element) => element.scrollHeight > element.clientHeight))
        .toBe(true);
    });

    await test.step("the server-rendered table is as tall as the hydrated one", async () => {
      await using context = await browser.newContext({
        baseURL,
        ignoreHTTPSErrors: true,
        javaScriptEnabled: false,
        storageState: await page.context().storageState(),
      });
      const serverPage = await context.newPage();
      await serverPage.goto(page.url());
      const serverTable = serverPage.getByTestId(TABLE_PENDING_SELL_ORDERS_TEST_ID);
      await expect(getTableRows(serverTable)).toHaveCount(pendingCount);
      const { height } = (await tablePendingSellOrderLines.boundingBox())!;
      await expect.poll(async () => (await serverTable.boundingBox())?.height).toBe(height);
    });

    await test.step("every line is staged, and all the staged rows are shown at once", async () => {
      for (let remaining = pendingCount; remaining > 0; remaining--) {
        await pendingRows.first().getByTestId(BUTTON_SUCCESS_TEST_ID).click();
        await assertTableRowCount(tablePendingSellOrderLines, remaining - 1);
      }
      await assertTableRowCount(tableStagedSellOrderLines, stagedRowsCount);
      await expect(getTableRows(tableStagedSellOrderLines)).toHaveCount(stagedRowsCount);
    });
  });
}

test("the delivery method starts as the default one of the client", async ({ page }) => {
  const comboboxDeliveryMethod = page.getByTestId(COMBOBOX_DELIVERY_METHOD_TEST_ID);
  expect(
    [true, false].every((hasDefault) =>
      activeClients.some((client) => (client.defaultDeliveryMethodId !== null) === hasDefault),
    ),
    "Wrong test set up: Some Clientes should have a default Transporte and some should not",
  ).toBe(true);

  for (const client of activeClients) {
    await workflowOpenCreateDeliveryNoteForClient(page, client);
    await assertComboboxValue(comboboxDeliveryMethod, getDefaultDeliveryMethodValue(client));
  }
});

test("switching the client with staged lines asks before discarding them", async ({ page }) => {
  const client = clientsWithPendingLines[0];
  const otherClient = activeClients.find((activeClient) => activeClient.id !== client.id)!;
  const pendingSellOrderLine = (await getMockPendingSellOrderLines(client.id)).at(0)!;
  const manualDeliveryMethod = mockDeliveryMethods.find(
    (deliveryMethod) =>
      deliveryMethod.deletedAt === null &&
      [client, otherClient].every((current) => current.defaultDeliveryMethodId !== deliveryMethod.id),
  )!;
  const comboboxClient = page.getByTestId(COMBOBOX_CLIENT_TEST_ID);
  const comboboxDeliveryMethod = page.getByTestId(COMBOBOX_DELIVERY_METHOD_TEST_ID);
  const dialog = page.getByTestId(ALERT_DIALOG_CONFIRMATION_CANCEL_DELIVERY_NOTE_CONTENT_TEST_ID);

  await workflowOpenCreateDeliveryNoteForClient(page, client);
  await workflowStageSingleSellOrderLine(page, pendingSellOrderLine.id);

  await test.step("cancelling keeps the client, its delivery method and the staged lines", async () => {
    await selectComboboxOption(page, comboboxClient, otherClient.name);
    await expect(dialog).toBeVisible();
    await dialog.getByTestId(BUTTON_CANCEL_SWITCH_CLIENT_TEST_ID).click();
    await expect(dialog).not.toBeVisible();

    await assertComboboxValue(comboboxClient, String(client.id));
    await assertComboboxValue(comboboxDeliveryMethod, getDefaultDeliveryMethodValue(client));
    await assertTableRowCount(tableStagedSellOrderLines, 1);
  });

  await test.step("dismissing the dialog keeps the client and the staged lines", async () => {
    await selectComboboxOption(page, comboboxClient, otherClient.name);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    await assertComboboxValue(comboboxClient, String(client.id));
    await assertTableRowCount(tableStagedSellOrderLines, 1);
  });

  await test.step("discarding switches to the picked client and its delivery method, not to the ones before", async () => {
    // The client of the url is the default of the form, so a plain reset would go back to it
    await page.reload();
    await workflowStageSingleSellOrderLine(page, pendingSellOrderLine.id);
    // A delivery method chosen by hand must not stop the new client from suggesting its own
    await selectComboboxOption(
      page,
      comboboxDeliveryMethod,
      manualDeliveryMethod.name,
      String(manualDeliveryMethod.id),
    );
    await selectComboboxOption(page, comboboxClient, otherClient.name);
    await dialog.getByTestId(BUTTON_DISCARD_SERVED_LINES_TEST_ID).click();
    await expect(dialog).not.toBeVisible();

    await assertComboboxValue(comboboxClient, String(otherClient.id));
    await assertComboboxValue(comboboxDeliveryMethod, getDefaultDeliveryMethodValue(otherClient));
    await expect(getTableRows(tableStagedSellOrderLines)).toHaveCount(0);
  });

  await test.step("switching without staged lines does not ask", async () => {
    await selectComboboxOption(page, comboboxClient, client.name, String(client.id));
    await expect(dialog).not.toBeVisible();
  });

  await test.step("discarding after clearing the client leaves no client", async () => {
    await workflowStageSingleSellOrderLine(page, pendingSellOrderLine.id);
    await getClearComboboxButton(comboboxClient).click();
    await dialog.getByTestId(BUTTON_DISCARD_SERVED_LINES_TEST_ID).click();
    await expect(dialog).not.toBeVisible();

    await assertComboboxValue(comboboxClient, null);
    await expect(comboboxDeliveryMethod).toHaveCount(0);
    await expect(getTableRows(tableStagedSellOrderLines)).toHaveCount(0);
  });
});

for (const client of clientsWithPendingLines) {
  test(`print the pending sell orders of ${client.name}`, async ({ db, page }) => {
    const mockPendingSellOrderLines = await getMockPendingSellOrderLines(client.id);
    expect(mockPendingSellOrderLines.length, "The Cliente is expected with pending lines").toBeGreaterThan(0);
    const expectedPartNotes = sortPendingSellOrderLines(
      mockPendingSellOrderLines.map((line) => ({
        ...line,
        partReference: { part: getMockPartByPartReferenceId(line.partReferenceId) },
      })),
    ).flatMap((line, index, lines) => {
      const notes = line.partReference.part?.notes;
      return notes !== null &&
        notes !== undefined &&
        notes !== "" &&
        lines[index - 1]?.partReference.part?.id !== line.partReference.part?.id
        ? [notes]
        : [];
    });

    const buttonPrint = page.getByTestId(BUTTON_PRINT_PENDING_SELL_ORDERS_TEST_ID);
    const dialogCheckboxes = page.getByTestId(DIALOG_PENDING_SELL_ORDERS_CHECKBOXES_CONTENT_TEST_ID);
    const dialogPrint = page.getByTestId(DIALOG_PRINT_PENDING_SELL_ORDERS_CONTENT_TEST_ID);

    // The download is the file the preview shows
    const downloadPreviewAndClose = async (withCheckboxes: boolean) => {
      const downloadPromise = page.waitForEvent("download");
      await dialogPrint.getByTestId(BUTTON_DOWNLOAD_PENDING_SELL_ORDERS_TEST_ID).click();
      const download = await downloadPromise;
      const url = new URL(download.url());
      expect(url.pathname).toBe(`/api/files/pending-sell-orders/${client.id}`);
      expect(url.searchParams.get("withCheckboxes")).toBe(String(withCheckboxes));
      expect(download.suggestedFilename()).toBe(
        `Pedidos Pendientes ${client.name} ${formatDate(new Date())!.replaceAll("/", "-")}.pdf`,
      );
      const pdf = fs.readFileSync(await download.path());
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");

      // The notes of each part head its lines once, labelled apart from the notes of the lines
      const text = (await readPdfPagesTexts(pdf)).join(" ");
      expect(text.split(PART_NOTES_LABEL)).toHaveLength(expectedPartNotes.length + 1);
      for (const notes of expectedPartNotes) {
        expect(text).toContain(`${PART_NOTES_LABEL}: ${notes}`);
      }

      await dialogPrint.getByRole("button", { name: CLOSE_LABEL }).click();
      await expect(dialogPrint).not.toBeVisible();
    };

    await test.step("a user opens the preview without being asked for the extra columns", async () => {
      await setUserMode(page, UserMode.User);
      await page.goto("/create-delivery-note");
      await expect(buttonPrint).toBeDisabled();

      await workflowOpenCreateDeliveryNoteForClient(page, client);
      await expect(buttonPrint).toBeEnabled();
      await buttonPrint.click();

      await expect(dialogPrint).toBeVisible();
      await expect(dialogCheckboxes).not.toBeVisible();
      await downloadPreviewAndClose(true);
    });

    await test.step("an admin is asked for the extra columns before the preview", async () => {
      await setUserMode(page, UserMode.Admin);
      await workflowOpenCreateDeliveryNoteForClient(page, client);

      for (const withCheckboxes of [false, true]) {
        await buttonPrint.click();
        await expect(dialogCheckboxes).toBeVisible();
        await expect(dialogPrint).not.toBeVisible();
        await dialogCheckboxes
          .getByTestId(
            withCheckboxes
              ? BUTTON_PRINT_PENDING_SELL_ORDERS_WITH_CHECKBOXES_TEST_ID
              : BUTTON_PRINT_PENDING_SELL_ORDERS_WITHOUT_CHECKBOXES_TEST_ID,
          )
          .click();

        await expect(dialogCheckboxes).not.toBeVisible();
        await expect(dialogPrint).toBeVisible();
        await downloadPreviewAndClose(withCheckboxes);
      }
    });

    await test.step("the button is disabled once the client has no pending lines", async () => {
      await db
        .update(dbTableSellOrderLine)
        .set({ pendingQuantity: 0 })
        .where(
          inArray(
            dbTableSellOrderLine.id,
            mockPendingSellOrderLines.map((line) => line.id),
          ),
        );

      await expect(getTableNoDataRow(tablePendingSellOrderLines)).toBeVisible();
      await expect(buttonPrint).toBeDisabled();
    });
  });
}

test("the pending sell orders file of a wrong or missing client is not found", async ({ page }) => {
  const missingClientId = Math.max(...mockClients.map((mockClient) => mockClient.id)) + 1;
  const invalidUrl = "/api/files/pending-sell-orders/invalid";
  const missingUrl = `/api/files/pending-sell-orders/${missingClientId}`;
  expect((await page.goto(invalidUrl))?.status()).toBe(400);
  expect((await page.goto(missingUrl))?.status()).toBe(404);
  expectErrorsLog(
    invalidParamsEvent(LogMessages.invalidClientId, { clientId: "invalid" }),
    httpRequestFailedEvent("GET", 400, invalidUrl),
    httpRequestFailedEvent("GET", 404, missingUrl),
  );
});

for (const client of clientsWithPendingLines) {
  test(`add the staged lines of ${client.name} to an existing delivery note`, async ({ db, page }) => {
    const partLine = (await getMockPendingSellOrderLines(client.id)).find((line) => line.partReferenceId !== null)!;
    expect(partLine, "A pending line of the Cliente with part is needed").toBeDefined();
    const sellOrder = getMockSellOrderById(partLine.sellOrderId)!;
    const [notInvoicedLine, notAccountedLine, accountedLine] = await db
      .insert(dbTableSellOrderLine)
      .values(
        ["Portes", "Embalaje", "Montaje"].map((description) => ({
          description,
          partPrice: "10",
          pendingQuantity: 2,
          quantity: 2,
          sellOrderId: sellOrder.id,
        })),
      )
      .returning();

    const isInvoiceAccounted = (deliveryNote: BaseDeliveryNote) =>
      mockInvoices.find((invoice) => invoice.id === deliveryNote.invoiceId)?.accounted === true;
    const clientDeliveryNotes = mockDeliveryNotes
      .filter((deliveryNote) => deliveryNote.clientId === client.id)
      .sort((a, b) => b.id - a.id);
    const notInvoicedDeliveryNote = clientDeliveryNotes.find((deliveryNote) => deliveryNote.invoiceId === null)!;
    const notAccountedDeliveryNote = clientDeliveryNotes.find(
      (deliveryNote) => deliveryNote.invoiceId !== null && !isInvoiceAccounted(deliveryNote),
    )!;
    const accountedDeliveryNote = clientDeliveryNotes.find(isInvoiceAccounted)!;
    expect(
      [notInvoicedDeliveryNote, notAccountedDeliveryNote, accountedDeliveryNote].every(Boolean),
      "The Cliente needs an Albarán without Factura, one of a Factura not accounted and one of an accounted Factura",
    ).toBe(true);
    const otherClientDeliveryNote = mockDeliveryNotes.find((deliveryNote) => deliveryNote.clientId !== client.id)!;

    const dialog = page.getByTestId(DIALOG_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_CONTENT_TEST_ID);
    const comboboxDeliveryNote = dialog.getByTestId(COMBOBOX_DELIVERY_NOTE_TEST_ID);
    const buttonSubmit = dialog.getByTestId(BUTTON_SUBMIT_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID);

    const buttonAddLinesToExistingDeliveryNote = page.getByTestId(BUTTON_ADD_LINES_TO_EXISTING_DELIVERY_NOTE_TEST_ID);

    async function stageSellOrderLines(sellOrderLines: Array<BaseSellOrderLine>) {
      for (const sellOrderLine of sellOrderLines) {
        await getTableRowByTestId(tablePendingSellOrderLines, sellOrderLine.id)
          .getByTestId(BUTTON_SUCCESS_TEST_ID)
          .click();
      }
      await assertTableRowCount(tableStagedSellOrderLines, sellOrderLines.length);
    }

    async function appendStagedLines(
      sellOrderLines: Array<BaseSellOrderLine>,
      deliveryNoteId: number,
      selectableDeliveryNotes: Array<BaseDeliveryNote>,
    ) {
      const previousLinesCount = (await getDeliveryNoteLinesByDeliveryNoteId(deliveryNoteId)).length;
      await workflowOpenCreateDeliveryNoteForClient(page, client);
      await stageSellOrderLines(sellOrderLines);

      await buttonAddLinesToExistingDeliveryNote.click();
      await expect(dialog).toBeVisible();
      await expect(buttonSubmit).toBeDisabled();

      await openCombobox(comboboxDeliveryNote);
      await expect(page.getByTestId(COMBOBOX_LIST_TEST_ID).getByRole("option")).toHaveText(
        selectableDeliveryNotes.map((deliveryNote) => new RegExp(`^Albarán ${deliveryNote.id} `)),
      );
      await clickInComboboxOption(page, `Albarán ${deliveryNoteId} `);
      await assertComboboxValue(comboboxDeliveryNote, String(deliveryNoteId));

      await buttonSubmit.click();
      await expectSingleSuccessToast(page, LINES_ADDED_TO_DELIVERY_NOTE_MESSAGE);

      await expect(dialog).not.toBeVisible();
      await expect(getDivDisabledMessage(tableStagedSellOrderLines)).toBeVisible();

      const deliveryNoteLines = await getDeliveryNoteLinesByDeliveryNoteId(deliveryNoteId);
      expect(deliveryNoteLines).toHaveLength(previousLinesCount + sellOrderLines.length);
      for (const sellOrderLine of sellOrderLines) {
        await expect(getTableRowByTestId(tablePendingSellOrderLines, sellOrderLine.id)).toHaveCount(0);
        const partReference = getMockPartReferenceById(sellOrderLine.partReferenceId);
        expect(deliveryNoteLines).toContainEqual(
          expect.objectContaining({
            description: partReference === undefined ? sellOrderLine.description : partReference.clientDescription,
            partReferenceId: sellOrderLine.partReferenceId,
            quantity: sellOrderLine.pendingQuantity,
            sellOrderLineId: sellOrderLine.id,
          }),
        );
        expect((await getSellOrderLineById(sellOrderLine.id))?.pendingQuantity).toBe(0);
      }
    }

    await test.step("cancelling the dialog leaves the delivery note to create untouched", async () => {
      await setUserMode(page, UserMode.User);
      await workflowOpenCreateDeliveryNoteForClient(page, client);
      await stageSellOrderLines([notInvoicedLine]);

      await buttonAddLinesToExistingDeliveryNote.click();
      await selectComboboxOption(page, comboboxDeliveryNote, `Albarán ${notInvoicedDeliveryNote.id} `);
      await expect(buttonSubmit).toBeEnabled();
      // Clearing the selection invalidates the form while adding to an existing Albarán, not while creating one
      await getClearComboboxButton(comboboxDeliveryNote).click();
      await expect(buttonSubmit).toBeDisabled();
      await selectComboboxOption(page, comboboxDeliveryNote, `Albarán ${notInvoicedDeliveryNote.id} `);
      await closeDialog(dialog);
      await expect(buttonSubmitFormDeliveryNote).toBeEnabled();

      // The previous selection is not kept, so it cannot be submitted without being seen
      await buttonAddLinesToExistingDeliveryNote.click();
      await assertComboboxValue(comboboxDeliveryNote, null);
      await expect(buttonSubmit).toBeDisabled();
      await dialog.getByTestId(BUTTON_CLOSE_TEST_ID).click();
      await expect(buttonSubmitFormDeliveryNote).toBeEnabled();

      expect(await getDeliveryNoteLinesByDeliveryNoteId(notInvoicedDeliveryNote.id)).not.toContainEqual(
        expect.objectContaining({ sellOrderLineId: notInvoicedLine.id }),
      );
    });

    await test.step("a user adds several lines, with and without part, to a delivery note without invoice", async () => {
      const partId = getMockPartByPartReferenceId(partLine.partReferenceId)!.id;
      const existingPartStocks = await getLatestPartStockTransactionsByIds([partId]);

      await appendStagedLines(
        [partLine, notInvoicedLine],
        notInvoicedDeliveryNote.id,
        clientDeliveryNotes.filter((deliveryNote) => !isInvoiceAccounted(deliveryNote)),
      );

      assertPartStockConsumption({
        existingPartStocks,
        finalPartStocks: await getLatestPartStockTransactionsByIds([partId]),
        stagedPartQuantities: new Map([[partId, partLine.pendingQuantity]]),
      });
    });

    await test.step("a user adds lines to a delivery note of a sent invoice, which has to be sent again", async () => {
      const invoiceId = notAccountedDeliveryNote.invoiceId!;
      await db.update(dbTableInvoice).set({ sent: true }).where(eq(dbTableInvoice.id, invoiceId));

      await appendStagedLines(
        [notAccountedLine],
        notAccountedDeliveryNote.id,
        clientDeliveryNotes.filter((deliveryNote) => !isInvoiceAccounted(deliveryNote)),
      );
      expect(await getInvoiceById(invoiceId)).toMatchObject({ accounted: false, sent: false });
    });

    await test.step("lines cannot be added to an accounted invoice by a user, to another client or to nothing", async () => {
      const accountedLinesCount = (await getDeliveryNoteLinesByDeliveryNoteId(accountedDeliveryNote.id)).length;
      const appendWhile = async (
        deliveryNoteId: number,
        expectedErrorMessage: string,
        code: TErrorCode,
        meanwhile: () => Promise<void>,
      ) => {
        await workflowOpenCreateDeliveryNoteForClient(page, client);
        await stageSellOrderLines([accountedLine]);
        await holdRequestWhile({
          page,
          procedurePath: "deliveryNote.appendLines",
          send: async () => workflowAppendStagedLinesToDeliveryNote(page, deliveryNoteId, expectedErrorMessage),
          meanwhile,
        });
        // The session is the one of a user from the first rejection on
        expectRejectedMutation({
          code,
          message: expectedErrorMessage,
          procedurePath: "deliveryNote.appendLines",
          userConfig: { userMode: UserMode.User },
        });
      };
      const setDeliveryNoteClient = async (clientId: number) => {
        await db
          .update(dbTableDeliveryNote)
          .set({ clientId })
          .where(eq(dbTableDeliveryNote.id, notInvoicedDeliveryNote.id));
      };

      // Only the Administrador is offered the delivery notes of accounted invoices
      await setUserMode(page, UserMode.Admin);
      await appendWhile(
        accountedDeliveryNote.id,
        ACCOUNTED_DELIVERY_NOTE_MESSAGE(accountedDeliveryNote.id),
        "FORBIDDEN",
        async () => setUserMode(page, UserMode.User),
      );

      await appendWhile(
        notInvoicedDeliveryNote.id,
        SELL_ORDER_LINE_NOT_OF_CLIENT_MESSAGE(accountedLine.id),
        "BAD_REQUEST",
        async () => setDeliveryNoteClient(otherClientDeliveryNote.clientId),
      );
      await setDeliveryNoteClient(client.id);

      const [newDeliveryNote] = await db
        .insert(dbTableDeliveryNote)
        .values({ clientId: client.id, createdAt: new Date(), deliveryDate: new Date() })
        .returning();
      await appendWhile(
        newDeliveryNote.id,
        DELIVERY_NOTE_NOT_FOUND_MESSAGE(newDeliveryNote.id),
        "NOT_FOUND",
        async () => {
          await db.delete(dbTableDeliveryNote).where(eq(dbTableDeliveryNote.id, newDeliveryNote.id));
        },
      );

      expect(await getDeliveryNoteLinesByDeliveryNoteId(accountedDeliveryNote.id)).toHaveLength(accountedLinesCount);
      expect((await getSellOrderLineById(accountedLine.id))?.pendingQuantity).toBe(accountedLine.pendingQuantity);
      expect(await getInvoiceById(accountedDeliveryNote.invoiceId!)).toMatchObject({ accounted: true, sent: true });
    });

    await test.step("an admin adds lines to an accounted invoice, which has to be accounted and sent again", async () => {
      await setUserMode(page, UserMode.Admin);
      await appendStagedLines([accountedLine], accountedDeliveryNote.id, clientDeliveryNotes);
      expect(await getInvoiceById(accountedDeliveryNote.invoiceId!)).toMatchObject({ accounted: false, sent: false });
    });
  });
}

test("the pending lines of a reference are grouped under the notes of its part", async ({ db, page }) => {
  const [client] = await db
    .insert(dbTableClient)
    .values({
      address: "Calle Mayor 3",
      city: "Pamplona",
      legalName: "Cliente Líneas Agrupadas S.L.",
      name: "Cliente Líneas Agrupadas",
      postalCode: "31002",
      taxId: "B31000002",
    })
    .returning();
  const [otherPartReference, notedPartReference] = await db
    .insert(dbTablePartReference)
    .values([
      { clientDescription: "Pieza suelta", clientId: client.id, partId: mockParts[1].id, reference: "SUELTA" },
      { clientDescription: "Pieza con notas", clientId: client.id, partId: mockParts[0].id, reference: "CON-NOTAS" },
    ])
    .returning();
  const partNotes = mockParts[0].notes;
  expect(partNotes, "Wrong test set up: The Artículo needs Notas").toBeTruthy();
  const [sellOrder] = await db
    .insert(dbTableSellOrder)
    .values({
      clientId: client.id,
      clientReference: "AGRUPADO-1",
      notes: "Servir todo junto",
      receptionDate: new Date(),
    })
    .returning();
  // The other reference is due first, so its line comes before the group of the noted one
  const [otherLine, ...notedLines] = await db
    .insert(dbTableSellOrderLine)
    .values(
      [
        { partReferenceId: otherPartReference.id, requestedDeliveryDate: addDays(MOCK_INITIAL_DATE, -1) },
        // Today, this Sunday, next Monday and the Monday after it
        ...[0, 6, 7, 14].map((days) => ({
          partReferenceId: notedPartReference.id,
          requestedDeliveryDate: addDays(MOCK_INITIAL_DATE, days),
        })),
      ].map((line) => ({ ...line, partPrice: "12.5", pendingQuantity: 1, quantity: 1, sellOrderId: sellOrder.id })),
    )
    .returning();
  const lastNotedLine = notedLines.at(-1)!;
  const otherRow = getTableRowByTestId(tablePendingSellOrderLines, otherLine.id);
  const firstNotedRow = getTableRowByTestId(tablePendingSellOrderLines, notedLines[0].id);
  const lastNotedRow = getTableRowByTestId(tablePendingSellOrderLines, lastNotedLine.id);

  await test.step("the lines of a reference share one Referencia and Descripción cell and one stripe", async () => {
    await workflowOpenCreateDeliveryNoteForClient(page, client);
    const notedStripe = await firstNotedRow.getAttribute("data-stripe");
    expect(notedStripe).not.toBeNull();
    await expect(otherRow).not.toHaveAttribute("data-stripe", notedStripe!);
    for (const [index, line] of notedLines.entries()) {
      const row = getTableRowByTestId(tablePendingSellOrderLines, line.id);
      await expect(row).toHaveAttribute("data-stripe", notedStripe!);
      for (const columnId of ["reference", "description"]) {
        await (index === 0
          ? expect(row.getByTestId(columnId)).toHaveAttribute("rowspan", String(notedLines.length))
          : expect(row.getByTestId(columnId)).toHaveCount(0));
      }
      const partNotesHeader = getTableSubrowById(tablePendingSellOrderLines, line.id);
      await (index === 0 ? expect(partNotesHeader).toHaveText(partNotes!) : expect(partNotesHeader).toHaveCount(0));
    }
    await expect(firstNotedRow.getByTestId("reference")).toHaveText(notedPartReference.reference);
  });

  await test.step("each Fecha de entrega is coloured by the week it is due in", async () => {
    expect(isMonday(MOCK_INITIAL_DATE), "Wrong test set up: The clock has to start on a Monday").toBe(true);
    const expectedUrgencies = [
      DeliveryDateUrgency.Due,
      DeliveryDateUrgency.Due,
      DeliveryDateUrgency.ThisWeek,
      DeliveryDateUrgency.NextWeek,
      DeliveryDateUrgency.Later,
    ];
    for (const [index, line] of [otherLine, ...notedLines].entries()) {
      const deliveryDateCell = getTableRowByTestId(tablePendingSellOrderLines, line.id).getByTestId(
        "requestedDeliveryDate",
      );
      await expect(deliveryDateCell.getByText(formatDate(line.requestedDeliveryDate)!)).toHaveAttribute(
        "data-urgency",
        expectedUrgencies[index],
      );
    }

    await getTableHeaderCells(tablePendingSellOrderLines)
      .getByRole("button", { name: DELIVERY_LABEL, exact: true })
      .hover();
    for (const urgency of Object.values(DeliveryDateUrgency)) {
      await expect(getPopoverContent(page).getByText(DELIVERY_DATE_URGENCY_DISPLAY[urgency].label)).toHaveAttribute(
        "data-value",
        urgency,
      );
    }

    await page.mouse.move(0, 0);
    await expect(getPopoverContent(page)).toHaveCount(0);
    await workflowExpectStatusLegend(
      page,
      tablePendingSellOrderLines,
      PENDING_SELL_ORDER_LINE_STATUSES,
      getSellOrderLineStatusDisplay,
    );
  });

  await test.step("hovering any line of a group gives the whole group the hover colour", async () => {
    await page.mouse.move(0, 0);
    const unhoveredColor = await getSettledBackgroundColor(firstNotedRow);
    // The centre of a row can fall on a merged cell, which belongs to the first row of its group
    await lastNotedRow.getByTestId("pendingQuantity").hover();
    const hoveredColor = await getSettledBackgroundColor(lastNotedRow);
    expect(hoveredColor).not.toBe(unhoveredColor);
    // The merged cells belong to the first row of the group, so they take its colour
    expect(await getSettledBackgroundColor(firstNotedRow)).toBe(hoveredColor);
    expect(await getSettledBackgroundColor(otherRow)).not.toBe(hoveredColor);

    await page.mouse.move(0, 0);
    expect(await getSettledBackgroundColor(firstNotedRow)).toBe(unhoveredColor);
  });

  await test.step("odd and even rows of a table without groups both take the hover colour", async () => {
    await lastNotedRow.getByTestId(BUTTON_SUCCESS_TEST_ID).click();
    await otherRow.getByTestId(BUTTON_SUCCESS_TEST_ID).click();
    const stagedRows = getTableRows(tableStagedSellOrderLines);
    await expect(stagedRows).toHaveCount(2);
    // Staging focuses the quantity of its row, and a row being typed in is not highlighted
    await page.locator(":focus").blur();

    const hoveredColors: Array<string> = [];
    for (const row of [stagedRows.nth(0), stagedRows.nth(1)]) {
      const unhoveredColor = await getSettledBackgroundColor(row);
      await row.hover();
      const hoveredColor = await getSettledBackgroundColor(row);
      expect(hoveredColor).not.toBe(unhoveredColor);
      hoveredColors.push(hoveredColor);
    }
    expect(hoveredColors[0]).toBe(hoveredColors[1]);
  });

  await test.step("the notes of the Pedido show in a tooltip in the pending and the staged lines", async () => {
    const stagedRows = getTableRows(tableStagedSellOrderLines);
    for (const row of [firstNotedRow, stagedRows.nth(0), stagedRows.nth(1)]) {
      await row.getByTestId(TOOLTIP_SELL_ORDER_NOTES_TEST_ID).hover();
      await expect(getPopoverContent(page)).toHaveText(sellOrder.notes!);
      await page.mouse.move(0, 0);
      await expect(getPopoverContent(page)).toHaveCount(0);
    }
  });

  await test.step("a page left open recolours its dates once the day changes", async () => {
    await page.clock.setSystemTime(addDays(MOCK_INITIAL_DATE, 7));
    await page.clock.runFor(TODAY_CHECK_INTERVAL_MS);
    // Next Monday is today by now, and this Sunday is overdue
    for (const line of notedLines.slice(1, 3)) {
      await expect(
        getTableRowByTestId(tablePendingSellOrderLines, line.id)
          .getByTestId("requestedDeliveryDate")
          .getByText(formatDate(line.requestedDeliveryDate)!),
      ).toHaveAttribute("data-urgency", DeliveryDateUrgency.Due);
    }
  });
});

test(
  "a part pending in many sell orders shares a tag, until its client splits them in delivery notes",
  {
    annotation: TestAnnotations.ResetTags,
  },
  async ({ db, page }) => {
    const [client] = await db
      .insert(dbTableClient)
      .values({
        address: "Calle Mayor 2",
        city: "Pamplona",
        legalName: "Cliente Pedidos Separados S.L.",
        name: "Cliente Pedidos Separados",
        postalCode: "31002",
        taxId: "B31000001",
      })
      .returning();
    const [partReference] = await db
      .insert(dbTablePartReference)
      .values({
        clientDescription: "Pieza de varios pedidos",
        clientId: client.id,
        partId: mockParts[0].id,
        reference: "VARIOS",
      })
      .returning();
    const sellOrders = await db
      .insert(dbTableSellOrder)
      .values(
        Array.from({ length: TAG_BARE_QUANTITY_MIN_SELL_ORDERS }, (_, index) => ({
          clientId: client.id,
          clientReference: `PS-${index + 1}`,
          receptionDate: new Date(),
        })),
      )
      .returning();
    // Each Pedido is due a day after the previous one, so they are served and listed on the tag in their order
    const sellOrderLines = await db
      .insert(dbTableSellOrderLine)
      .values(
        sellOrders.map((sellOrder, index) => ({
          partPrice: "12.5",
          partReferenceId: partReference.id,
          pendingQuantity: index + 2,
          quantity: index + 2,
          requestedDeliveryDate: addDays(MOCK_INITIAL_DATE, index),
          sellOrderId: sellOrder.id,
        })),
      )
      .returning();
    const [firstSellOrderLine, secondSellOrderLine] = sellOrderLines;
    const getButtonStage = (sellOrderLine: BaseSellOrderLine) =>
      getTableRowByTestId(tablePendingSellOrderLines, sellOrderLine.id).getByTestId(BUTTON_SUCCESS_TEST_ID);
    let deliveryNoteId: number;

    await test.step("a tag shared by many sell orders lists each one with its bare quantity", async () => {
      await workflowOpenCreateDeliveryNoteForClient(page, client);
      await expect(page.getByTestId(CARD_CLIENT_NOTES_TEST_ID)).toHaveCount(0);
      for (const sellOrderLine of sellOrderLines) {
        await getButtonStage(sellOrderLine).click();
      }
      const partRow = getTableRowByTestId(tableStagedSellOrderLines, firstSellOrderLine.id);
      const [tag, ...otherTags] = await workflowPrintTag(
        page,
        partRow,
        getTagNamePrefix(PartTagSource.SellOrderLine, firstSellOrderLine.id),
      );
      expect(otherTags).toEqual([]);
      for (const [index, sellOrder] of sellOrders.entries()) {
        expect(tag).toContain(
          getTagSellOrderText(sellOrder.clientReference!, sellOrderLines[index].pendingQuantity, sellOrders.length),
        );
      }
      const tagsTotal = sellOrderLines.reduce((total, sellOrderLine) => total + sellOrderLine.pendingQuantity, 0);
      expectTagField(tag, TOTAL_LABEL, tagsTotal);

      await test.step("the units of each Pedido can be split among the tags, warning when they do not add up", async () => {
        const [first, second, third] = sellOrderLines.map((line) => line.pendingQuantity);
        await partRow.getByTestId(BUTTON_PRINT_TAG_TEST_ID).click();
        const dialog = page.getByTestId(DIALOG_TAG_PRINT_CONTENT_TEST_ID);
        const buttonSubmit = dialog.getByTestId(BUTTON_SUBMIT_TEST_ID);
        const inputs = dialog.getByTestId(INPUT_TAG_PART_QUANTITY_TEST_ID);
        const linesQuantity = dialog.getByTestId(SPAN_TAG_LINES_QUANTITY_TEST_ID);
        const pedidos = dialog.getByTestId(SPAN_TAG_SELL_ORDER_TEST_ID);
        const totalWarning = dialog.getByTestId(BUTTON_TAG_QUANTITY_WARNING_TEST_ID);
        const expectMatches = async (total: boolean, ...sellOrderMatches: Array<boolean>) => {
          await expect(linesQuantity).toHaveAttribute("data-matches", String(total));
          await expect(totalWarning).toBeVisible({ visible: !total });
          for (const [index, matches] of sellOrderMatches.entries()) {
            await expect(pedidos.nth(index)).toHaveAttribute("data-matches", String(matches));
          }
        };

        await expect(linesQuantity).toContainText(`${SERVED_QUANTITY_LABEL}: ${tagsTotal}`);
        await expect(pedidos).toContainText(
          sellOrderLines.map((line, index) => `${sellOrders[index].clientReference}: ${line.pendingQuantity}`),
        );
        await expectMatches(true, true, true, true);

        // Without merging them, every Pedido has its own tags
        const checkboxMerge = dialog.getByTestId(CHECKBOX_MERGE_TAG_SELL_ORDERS_TEST_ID);
        const expectInputs = async (...units: Array<number>) => {
          await expect(inputs).toHaveCount(units.length);
          for (const [input, value] of units.entries()) {
            await expect(inputs.nth(input)).toHaveValue(String(value));
          }
        };
        await expect(checkboxMerge).toBeChecked();
        await checkboxMerge.click();
        await expectInputs(first, second, third);
        await expectMatches(true, true, true, true);

        // A tag added to a Pedido goes after its other ones, with the units they do not hold
        await dialog.getByTestId(BUTTON_ADD_TAG_GROUP_TEST_ID).nth(1).click();
        await expectInputs(first, second, 0, third);
        await expect(buttonSubmit).toBeDisabled();
        await inputs.nth(1).fill(String(second - 1));
        await inputs.nth(2).fill("1");
        await expectMatches(true, true, true, true);
        await expect(buttonSubmit).toBeEnabled();

        // Merging them starts over
        await checkboxMerge.click();
        await expectInputs(first, second, third);

        await inputs.nth(0).fill(String(first + 1));
        await expectMatches(false, false, true, true);
        await totalWarning.hover();
        await expect(page.getByText(TAGS_QUANTITY_MISMATCH_MESSAGE)).toBeVisible();
        await inputs.nth(0).fill(String(first - 1));
        await expectMatches(false, false, true, true);

        // The right total split wrongly between two Pedidos only warns on those Pedidos
        await inputs.nth(0).fill(String(first + 1));
        await inputs.nth(1).fill(String(second - 1));
        await expectMatches(true, false, false, true);
        await dialog.getByTestId(BUTTON_TAG_SELL_ORDER_WARNING_TEST_ID).first().hover();
        await expect(page.getByText(TAGS_SELL_ORDER_QUANTITY_MISMATCH_MESSAGE)).toBeVisible();

        // A new tag starts with the units that the other tags do not hold, never less than 0
        await dialog.getByTestId(BUTTON_ADD_TAG_GROUP_TEST_ID).click();
        await expect(pedidos).toHaveCount(sellOrders.length * 2);
        for (const [input, left] of [0, 1, 0].entries()) {
          await expect(inputs.nth(sellOrders.length + input)).toHaveValue(String(left));
        }
        // A tag may hold no units of a Pedido, but not of all of them
        await expect(buttonSubmit).toBeEnabled();
        await inputs.nth(sellOrders.length + 1).fill("0");
        await expect(buttonSubmit).toBeDisabled();

        // Typed in the opposite order to the one the units are served in
        for (const [index, units] of [0, second, third, first, 0, 0].entries()) {
          await inputs.nth(index).fill(String(units));
        }
        await expectMatches(true, true, true, true);
        const [laterTag, earlierTag, ...rest] = await expectTagPrintedByBrowser(
          page,
          buttonSubmit,
          getTagNamePrefix(PartTagSource.SellOrderLine, firstSellOrderLine.id),
        );
        expect(rest).toEqual([]);
        expect(laterTag).not.toContain(sellOrders[0].clientReference!);
        expect(laterTag).toContain(getTagSellOrderText(sellOrders[1].clientReference!, second, 2));
        expect(laterTag).toContain(getTagSellOrderText(sellOrders[2].clientReference!, third, 2));
        expectTagField(laterTag, TOTAL_LABEL, second + third);
        expect(earlierTag).toContain(getTagSellOrderText(sellOrders[0].clientReference!, first, 1));
        expect(earlierTag).not.toContain(sellOrders[1].clientReference!);
        await expect(dialog).not.toBeVisible();

        // Printing many tags asks to confirm their number first
        const tagsCount = MAX_UNCONFIRMED_TAGS + 1;
        const tagNamePrefix = getTagNamePrefix(PartTagSource.SellOrderLine, firstSellOrderLine.id);
        const dialogConfirm = page.getByTestId(DIALOG_CONFIRM_PRINT_TAGS_TEST_ID);
        await partRow.getByTestId(BUTTON_PRINT_TAG_TEST_ID).click();
        await dialog.getByTestId(INPUT_TAG_QUANTITY_TEST_ID).fill(String(tagsCount));
        await buttonSubmit.click();
        await expect(dialogConfirm).toContainText(getPrintTagsConfirmationMessage(tagsCount));
        await dialogConfirm.getByTestId(BUTTON_CANCEL_TEST_ID).click();
        await expect(dialogConfirm).not.toBeVisible();
        await expect(dialog).toBeVisible();
        expectNoTagFile(tagNamePrefix);
        await buttonSubmit.click();
        const tags = await expectTagPrintedByBrowser(
          page,
          dialogConfirm.getByTestId(BUTTON_ACTION_TEST_ID),
          tagNamePrefix,
        );
        expect(tags).toHaveLength(tagsCount);
        await expect(dialog).not.toBeVisible();

        // The dialog opens merged again, and neither a lone tag can be removed nor printed without labels
        await partRow.getByTestId(BUTTON_PRINT_TAG_TEST_ID).click();
        const labels = dialog.getByTestId(INPUT_TAG_QUANTITY_TEST_ID);
        const buttonsRemove = dialog.getByRole("button", { name: REMOVE_LABEL_GROUP_LABEL });
        await expect(checkboxMerge).toBeChecked();
        await expect(buttonsRemove).toBeDisabled();
        await labels.fill("0");
        await expect(buttonSubmit).toBeDisabled();

        // Unmerged, only the Pedidos with several tags can remove them
        await checkboxMerge.click();
        await expectInputs(first, second, third);
        const buttonsAdd = dialog.getByTestId(BUTTON_ADD_TAG_GROUP_TEST_ID);
        await expect(buttonsAdd).toHaveCount(sellOrders.length);
        for (const index of sellOrders.keys()) {
          await expect(labels.nth(index)).toHaveValue("1");
          await expect(buttonsRemove.nth(index)).toBeDisabled();
        }
        await buttonsAdd.first().click();
        await expectInputs(first, 0, second, third);
        await expect(buttonsRemove.nth(0)).toBeEnabled();
        await expect(buttonsRemove.nth(1)).toBeEnabled();
        await expect(buttonsRemove.nth(2)).toBeDisabled();
        await buttonsRemove.nth(1).click();
        await expectInputs(first, second, third);

        // A Pedido short of units only warns on itself and on the total
        await inputs.nth(0).fill(String(first - 1));
        await expectMatches(false, false, true, true);
        await buttonsAdd.first().click();
        await expectInputs(first - 1, 1, second, third);
        await expectMatches(true, true, true, true);

        // The labels of all the tags count towards the confirmation, which keeps what was typed when cancelled
        await labels.nth(0).fill(String(MAX_UNCONFIRMED_TAGS - 2));
        await expectMatches(false, false, true, true);
        await buttonSubmit.click();
        await expect(dialogConfirm).toContainText(getPrintTagsConfirmationMessage(tagsCount));
        await dialogConfirm.getByTestId(BUTTON_CANCEL_TEST_ID).click();
        await expect(dialogConfirm).not.toBeVisible();
        await expect(labels.nth(0)).toHaveValue(String(MAX_UNCONFIRMED_TAGS - 2));
        await expectInputs(first - 1, 1, second, third);

        // As many tags as the limit are printed without asking, each with its Pedido alone, in the order of the rows
        await labels.nth(0).fill(String(MAX_UNCONFIRMED_TAGS - 3));
        const unmergedTags = await expectTagPrintedByBrowser(page, buttonSubmit, tagNamePrefix);
        await expect(dialogConfirm).not.toBeVisible();
        const expected = [
          ...Array.from({ length: MAX_UNCONFIRMED_TAGS - 3 }, () => [0, first - 1] as const),
          [0, 1] as const,
          [1, second] as const,
          [2, third] as const,
        ];
        expect(unmergedTags).toHaveLength(MAX_UNCONFIRMED_TAGS);
        for (const [index, [sellOrder, units]] of expected.entries()) {
          expect(unmergedTags[index]).toContain(getTagSellOrderText(sellOrders[sellOrder].clientReference!, units, 1));
          for (const other of sellOrders.filter((_, i) => i !== sellOrder)) {
            expect(unmergedTags[index]).not.toContain(other.clientReference!);
          }
        }

        // A Pedido whose line another user deletes leaves the open dialog, which starts over with the other ones
        const [deletedSellOrder] = await db
          .insert(dbTableSellOrder)
          .values({ clientId: client.id, clientReference: `PS-${sellOrders.length + 1}`, receptionDate: new Date() })
          .returning();
        const [deletedSellOrderLine] = await db
          .insert(dbTableSellOrderLine)
          .values({
            partPrice: "12.5",
            partReferenceId: partReference.id,
            pendingQuantity: 1,
            quantity: 1,
            requestedDeliveryDate: addDays(MOCK_INITIAL_DATE, sellOrders.length),
            sellOrderId: deletedSellOrder.id,
          })
          .returning();
        await getButtonStage(deletedSellOrderLine).click();
        await partRow.getByTestId(BUTTON_PRINT_TAG_TEST_ID).click();
        await expect(pedidos).toHaveCount(sellOrders.length + 1);
        await inAnotherTab(page, async (anotherPage) => {
          await workflowOpenSellOrder(anotherPage, deletedSellOrder.id);
          await workflowDeleteSellOrderLine(anotherPage, deletedSellOrderLine.id);
        });
        await expect(pedidos).toHaveCount(sellOrders.length);
        await expectInputs(first, second, third);
        await page.keyboard.press("Escape");
        await expect(dialog).not.toBeVisible();
      });
      await partRow.getByTestId(BUTTON_UNSTAGE_TEST_ID).click();
    });

    const clientNotes = "Avisar al transportista antes de cargar";

    await test.step("mark the client as splitting its sell orders in delivery notes and give it notes", async () => {
      await page.goto(`/client/${client.id}`);
      const formClient = page.getByTestId(FORM_CLIENT_TEST_ID);
      await assertFormLoaded(formClient);
      await formClient.getByTestId(FORM_CLIENT_SPLIT_SELL_ORDERS_IN_DELIVERY_NOTES_TEST_ID).click();
      await getFormInputByLabel(formClient, CLIENT_FIELD_LABELS.notes, InputElementType.Textarea).fill(clientNotes);
      await formClient.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expectSingleSuccessToast(page, CLIENT_EDITED_MESSAGE);
      expect(await getClientById(client.id)).toMatchObject({
        notes: clientNotes,
        splitSellOrdersInDeliveryNotes: true,
      });
    });

    await test.step("only the lines of the staged sell order can be staged, until it is unstaged", async () => {
      await workflowOpenCreateDeliveryNoteForClient(page, client);
      await expect(page.getByTestId(CARD_CLIENT_NOTES_TEST_ID)).toContainText(clientNotes);
      await expect(page.getByTestId(TOOLTIP_SPLIT_SELL_ORDERS_TEST_ID)).toBeVisible();
      await expect(getButtonStage(secondSellOrderLine)).toBeEnabled();
      await workflowStageSingleSellOrderLine(page, secondSellOrderLine.id);
      await expect(getButtonStage(firstSellOrderLine)).toBeDisabled();
      await getTableRowByTestId(tableStagedSellOrderLines, secondSellOrderLine.id)
        .getByTestId(BUTTON_UNSTAGE_TEST_ID)
        .click();
      await expect(getButtonStage(firstSellOrderLine)).toBeEnabled();
      await workflowStageSingleSellOrderLine(page, firstSellOrderLine.id);
      await expect(getButtonStage(secondSellOrderLine)).toBeDisabled();
      await buttonSubmitFormDeliveryNote.click();
      await expectSingleSuccessToast(page, DELIVERY_NOTE_CREATED_MESSAGE);
      deliveryNoteId = (await db.query.dbTableDeliveryNoteLine.findFirst({
        where: { sellOrderLineId: firstSellOrderLine.id },
      }))!.deliveryNoteId;
    });

    await test.step("a line of another sell order can not be added to the delivery note", async () => {
      await workflowStageSingleSellOrderLine(page, secondSellOrderLine.id);
      await workflowAppendStagedLinesToDeliveryNote(page, deliveryNoteId, CLIENT_SPLITS_SELL_ORDERS_MESSAGE);
      expectRejectedMutation({
        code: "BAD_REQUEST",
        message: CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
        procedurePath: "deliveryNote.appendLines",
      });
      expect(await getDeliveryNoteLinesByDeliveryNoteId(deliveryNoteId)).toHaveLength(1);
    });

    await test.step("lines of two sell orders added at the same time to an empty delivery note are not both kept", async () => {
      const [emptyDeliveryNote] = await db
        .insert(dbTableDeliveryNote)
        .values({
          clientId: client.id,
          createdAt: new Date(),
          deliveryDate: new Date(),
          deliveryMethodId: mockDeliveryNotes[0].deliveryMethodId,
        })
        .returning();
      const [, , thirdSellOrderLine] = sellOrderLines;

      await workflowOpenCreateDeliveryNoteForClient(page, client);
      await workflowStageSingleSellOrderLine(page, secondSellOrderLine.id);
      const buttonSubmitAppend = await workflowPrepareAppendStagedLinesToDeliveryNote(page, emptyDeliveryNote.id);
      await inAnotherTab(page, async (anotherPage) => {
        await workflowOpenCreateDeliveryNoteForClient(anotherPage, client);
        await workflowStageSingleSellOrderLine(anotherPage, thirdSellOrderLine.id);
        const buttonSubmitAnotherAppend = await workflowPrepareAppendStagedLinesToDeliveryNote(
          anotherPage,
          emptyDeliveryNote.id,
        );

        await Promise.all([buttonSubmitAppend.click(), buttonSubmitAnotherAppend.click()]);
        await Promise.all([expect(getToasts(page)).toHaveCount(1), expect(getToasts(anotherPage)).toHaveCount(1)]);
      });

      expectRejectedMutation({
        code: "BAD_REQUEST",
        message: CLIENT_SPLITS_SELL_ORDERS_MESSAGE,
        procedurePath: "deliveryNote.appendLines",
      });
      expect(await getDeliveryNoteLinesByDeliveryNoteId(emptyDeliveryNote.id)).toHaveLength(1);
    });
  },
);
