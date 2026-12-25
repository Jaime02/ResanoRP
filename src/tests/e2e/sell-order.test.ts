import fs from "node:fs";
import path from "node:path";

import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { addDays } from "date-fns";
import { eq } from "drizzle-orm";

import { UserMode } from "@/contexts/app-context";
import { getSellOrderLineDeliveredQuantity } from "@/db/functions/delivery-note-line";
import { getMachineById } from "@/db/functions/machine";
import { dbGetProductionOrderStatus, getProductionOrderById } from "@/db/functions/production-order";
import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import {
  SELL_ORDER_LINE_ITEM_CONSTRAINT,
  SELL_ORDER_REFERENCE_CONSTRAINT,
  dbTableClient,
  dbTableDeliveryNoteLine,
  dbTableSellOrder,
  dbTableSellOrderLine,
} from "@/db/schema";
import { findFolderById } from "@/files/functions";
import { getSellOrderPath, getSellOrderRootPath } from "@/files/sell-order";
import { isSameAppDay } from "@/lib/dates";
import { formatDate, formatPrice } from "@/lib/formatters";
import { SELL_ORDER_STATUSES, getSellOrderStatusDisplay } from "@/lib/sell-order";
import { getDeliveryDateUrgency, getPendingQuantity } from "@/lib/sell-order-line";
import {
  BADGE_SELL_ORDER_STATUS_TEST_ID,
  BUTTON_ACTION_TEST_ID,
  BUTTON_CANCEL_TEST_ID,
  BUTTON_CLEAR_FILTERS_TEST_ID,
  BUTTON_CLEAR_TEST_ID,
  BUTTON_CREATE_PRODUCTION_ORDER_TEST_ID,
  BUTTON_PRODUCTION_ORDER_TEST_ID,
  BUTTON_DELETE_SELL_ORDER_FILE_TEST_ID,
  BUTTON_DELETE_SELL_ORDER_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_EXPANDER_TEST_ID,
  BUTTON_RESTORE_SELL_ORDER_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  BUTTON_SELL_ORDER_FILE_TEST_ID,
  BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  BUTTON_TOGGLE_CREATE_PART_PRICE_TEST_ID,
  BUTTON_TRIGGER_TEST_ID,
  BUTTON_UPLOAD_FILE_TEST_ID,
  CARD_CREATE_PART_PRICE_TEST_ID,
  CARD_PART_PRICES_TEST_ID,
  CHECKBOX_CUSTOM_LINE_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_REPLACE_FILE_CONTENT_TEST_ID,
  DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  DIV_PART_REFERENCE_ROW_TEST_ID,
  FORM_SELL_ORDER_TEST_ID,
  INPUT_PART_PRICE_TEST_ID,
  INPUT_PICKER_PART_PRICE_TEST_ID,
  PICKER_PART_TEST_ID,
  POPOVER_PART_FILTERS_TEST_ID,
  POPOVER_SELL_ORDER_FILTERS_TEST_ID,
  POPOVER_TRIGGER_TEST_ID,
  RADIO_TABLE_PART_PRICES_TEST_ID,
  TABLE_PICKER_PART_PRICES_TEST_ID,
  TABLE_PRODUCTION_ORDER_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
  TABLE_SELL_ORDER_TEST_ID,
  getButtonLinkDeliveryNoteTestId,
  getButtonLinkProductionOrderTestId,
  getInputFilterTestId,
  getPartPriceFieldTotalTestId,
} from "@/lib/test-ids";
import { LogMessages } from "@/logging/types";
import { SELECT_PART_PLACEHOLDER } from "@/messages/combobox";
import {
  STATUS_DELETED_LABEL,
  STATUS_PENDING_LABEL,
  CLIENT_LABEL,
  DESCRIPTION_LABEL,
  DROP_FILE_PLACEHOLDER,
  FILE_LABEL,
  NOTES_LABEL,
  PART_LABEL,
  PAYMENT_METHOD_LABEL,
  PRICE_LABEL,
  QUANTITY_LABEL,
  NON_ZERO_QUANTITY_MESSAGE,
} from "@/messages/common";
import { PART_PRICE_CREATED_MESSAGE } from "@/messages/part-price";
import { PRODUCTION_ORDER_DELETED_MESSAGE, PRODUCTION_ORDER_RESTORED_MESSAGE } from "@/messages/production-order";
import {
  SELL_ORDER_LINE_DELETED_MESSAGE,
  SELL_ORDER_LINE_ORDER_DELETED_LABEL,
  CLIENT_REFERENCE_LABEL,
  RECEPTION_DATE_LABEL,
  SELL_ORDER_REFERENCE_EXISTS_MESSAGE,
  SELL_ORDER_REFERENCE_TAKEN_MESSAGE,
  SELL_ORDER_CREATED_MESSAGE,
  SELL_ORDER_EDITED_MESSAGE,
  SELL_ORDER_LINE_CREATED_MESSAGE,
  SELL_ORDER_LINE_EDITED_MESSAGE,
  SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE,
  SELL_ORDER_LINE_RESTORED_MESSAGE,
  SELL_ORDER_LINE_VALIDATION_ERROR_MESSAGE,
  getSellOrderFileUploadedAtLabel,
} from "@/messages/sell-order";
import { ProductionOrderStatus } from "@/schemas/production-order";
import type { TTableSellOrderState } from "@/schemas/sell-order";
import { createSellOrderLineSchema, updateSellOrderLineSchema } from "@/schemas/sell-order-line";
import type { TCreateSellOrderLine, TSellOrderLine } from "@/schemas/sell-order-line";
import {
  MOCK_DATA_PATH,
  MOCK_INITIAL_DATE,
  mockClients,
  mockDeliveryNoteLines,
  mockDeliveryNotes,
  mockMachineProductionOrderQueues,
  mockMachines,
  mockPartPrices,
  mockParts,
  mockPaymentMethods,
  mockProductionOrders,
  mockSellOrderLines,
  mockSellOrders,
} from "@/tests/mock-data";
import { getTestId } from "@/tests/utils/components";
import { openAndCancelAlertDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { assertComboboxValue, getClearComboboxButton, selectComboboxOption } from "@/tests/utils/components/combobox";
import { selectDateInputDate } from "@/tests/utils/components/date-input";
import { dropFile, setInputFiles } from "@/tests/utils/components/file-input";
import {
  InputElementType,
  assertFormLoaded,
  getFormInputByLabel,
  getInvalidFields,
  retypeInput,
} from "@/tests/utils/components/form";
import {
  assertPickerPartKeepsNullClientParts,
  clearPicker,
  getPickerDialogContent,
  getPickerText,
  getPickerValue,
  openPartPicker,
  openPicker,
} from "@/tests/utils/components/picker";
import { closePopover, getPopoverContent } from "@/tests/utils/components/popover";
import {
  assertTableRowCount,
  getDivDisabledMessage,
  getEditableCellById,
  getTableNoDataRow,
  getTableRowByTestId,
  getTableRows,
  getTableSkeletonRows,
  getTableSubrowById,
} from "@/tests/utils/components/table";
import { expectSingleToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { expectCheckViolation, expectUniqueViolation } from "@/tests/utils/db";
import {
  getMachineProductionOrderQueue,
  getPartPricesByPartId,
  getSellOrderLinesBySellOrderId,
  getSellOrders,
} from "@/tests/utils/db-readers";
import {
  clientErrorEvent,
  errorStack,
  escapeRegExp,
  expectRejectedToast,
  expectUniqueViolationRejected,
  httpRequestFailedEvent,
  mutationErrorEvent,
  schemaErrorMessage,
  uniqueColumnsViolation,
} from "@/tests/utils/errors-log";
import { TestAnnotations, expectErrorsLog, inAnotherTab, setUserMode, test } from "@/tests/utils/fixtures";
import {
  getMockClientById,
  getMockClientParts,
  getMockPartReferenceById,
  getMockPartReferences,
  getMockSellOrderLineById,
  getMockSellOrderLines,
  getMockSellOrdersOfPart,
} from "@/tests/utils/mock-data-utils";
import { holdRequestWhile } from "@/tests/utils/trpc";
import {
  expectPendingProductionOrderDetails,
  getDeliveryNoteLinks,
  getProductionOrderLinks,
  workflowExpectLinkedRecords,
} from "@/tests/workflows/linked-records";
import {
  gotoProductionOrdersWithStatuses,
  insertProductionOrdersOfSellOrderLine,
  workflowCreateProductionOrder,
  workflowDeleteProductionOrder,
} from "@/tests/workflows/production";
import {
  getSellOrderFilePath,
  workflowDeleteSellOrder,
  workflowDeleteSellOrderFile,
  workflowDeleteSellOrderLine,
  workflowDownloadSellOrderFile,
  workflowOpenCreateSellOrderLine,
  workflowOpenSellOrder,
  workflowOpenSellOrderLineRow,
  workflowOpenSellOrderFile,
  workflowPreviewPickedSellOrderFile,
  workflowSubmitSellOrder,
  workflowUploadSellOrderFile,
  workflowEditSellOrderLineCell,
} from "@/tests/workflows/sell-order";
import { workflowExpectStatusLegend } from "@/tests/workflows/status-legend";
import type { BaseSellOrder } from "@/types/sell-order";
import { ToastType } from "@/types/toast";

test("manage the sell orders", { annotation: TestAnnotations.ResetSellOrders }, async ({ page, db, toasts }) => {
  await test.step("create a new sell order", async () => {
    const newSellOrderClient = mockClients[0];
    const newSellOrder: Omit<BaseSellOrder, "fileUploadedAt"> = {
      clientId: newSellOrderClient.id,
      clientReference: "TestSellOrderClientReference/25",
      deletedAt: null,
      id: mockSellOrders.length + 1,
      notes: "Sell order notes... important things for your interest",
      paymentMethodId: newSellOrderClient.defaultPaymentMethodId,
      receptionDate: MOCK_INITIAL_DATE,
    };
    const newSellOrderFilePath = path.join(MOCK_DATA_PATH, "sample.pdf");

    await page.goto("/create-sell-order");
    const existingDbSellOrder = await getSellOrderById(newSellOrder.id);
    expect(existingDbSellOrder).toBeUndefined();

    const comboboxClient = getFormInputByLabel(page, CLIENT_LABEL, InputElementType.Combobox);
    await expect(comboboxClient).toBeVisible();
    await assertComboboxValue(comboboxClient, null);
    await selectComboboxOption(page, comboboxClient, newSellOrderClient.name);
    await assertComboboxValue(comboboxClient, String(newSellOrderClient.id));
    await expect(getFormInputByLabel(page, CLIENT_REFERENCE_LABEL)).toBeFocused();

    const comboboxPaymentMethod = getFormInputByLabel(page, PAYMENT_METHOD_LABEL, InputElementType.Combobox);
    await expect(comboboxPaymentMethod).toBeVisible();
    await assertComboboxValue(
      comboboxPaymentMethod,
      newSellOrderClient.defaultPaymentMethodId !== null ? String(newSellOrderClient.defaultPaymentMethodId) : null,
    );

    const inputSellOrderFile = getFormInputByLabel(page, FILE_LABEL, InputElementType.File);
    await expect(inputSellOrderFile).toBeVisible();
    await setInputFiles(page, inputSellOrderFile, newSellOrderFilePath);
    // There is no sell order yet, so the picked file is the only one to view
    await workflowPreviewPickedSellOrderFile(page, path.basename(newSellOrderFilePath));

    if (newSellOrder.clientReference !== null) {
      const inputClientReference = getFormInputByLabel(page, CLIENT_REFERENCE_LABEL);
      await inputClientReference.fill(newSellOrder.clientReference);
    }

    const inputNotes = getFormInputByLabel(page, NOTES_LABEL, InputElementType.Textarea);
    await inputNotes.fill(newSellOrder.notes!);

    const buttonSubmit = page.getByTestId(BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID);
    await expect(buttonSubmit).toBeEnabled();

    // Holding the request keeps the form saving long enough to check that the Cliente can not change meanwhile
    await holdRequestWhile({
      page,
      procedurePath: "sellOrder.create",
      send: async () => buttonSubmit.click(),
      meanwhile: async () => expect(comboboxClient.getByTestId(BUTTON_TRIGGER_TEST_ID)).toBeDisabled(),
    });

    await expect(page).toHaveURL(`/sell-order/${newSellOrder.id}`);

    await expectSingleSuccessToast(page, SELL_ORDER_CREATED_MESSAGE);
    // Without Líneas it is still to be done
    await expect(page.getByTestId(BADGE_SELL_ORDER_STATUS_TEST_ID)).toContainText(STATUS_PENDING_LABEL);

    const dbSellOrder = await getSellOrderById(newSellOrder.id);
    expect(dbSellOrder).toBeDefined();

    const { receptionDate: dbReceptionDate, ...dbSellOrderWithoutReceptionDate } = dbSellOrder!;
    const { receptionDate: newSellOrderReceptionDate, ...newSellOrderWithoutReceptionDate } = newSellOrder;
    expect(isSameAppDay(dbReceptionDate, newSellOrderReceptionDate)).toBeTruthy();
    expect(dbSellOrderWithoutReceptionDate).toMatchObject(newSellOrderWithoutReceptionDate);
    expect(dbSellOrder!.fileUploadedAt).toBeInstanceOf(Date);

    expect(
      await getSellOrderPath({
        checkIfFileExists: true,
        clientId: newSellOrder.clientId,
        sellOrderId: newSellOrder.id,
      }),
    ).toBeTruthy();
  });

  await test.step("clear the optional fields of a sell order", async () => {
    const sellOrder = (await getSellOrderById(mockSellOrders.length + 1))!;
    expect(sellOrder.clientReference).not.toBeNull();
    expect(sellOrder.notes).not.toBeNull();
    expect(sellOrder.paymentMethodId).toBeNull();
    const paymentMethod = mockPaymentMethods[0];

    await page.goto(`/sell-order/${sellOrder.id}`);
    const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
    await assertFormLoaded(formSellOrder);
    const buttonSubmit = formSellOrder.getByTestId(BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID);
    const comboboxPaymentMethod = getFormInputByLabel(formSellOrder, PAYMENT_METHOD_LABEL, InputElementType.Combobox);

    await getFormInputByLabel(formSellOrder, CLIENT_REFERENCE_LABEL).clear();
    await getFormInputByLabel(formSellOrder, NOTES_LABEL, InputElementType.Textarea).clear();
    await selectComboboxOption(page, comboboxPaymentMethod, paymentMethod.name, String(paymentMethod.id));
    await buttonSubmit.click();
    await expectSingleSuccessToast(page, SELL_ORDER_EDITED_MESSAGE);
    expect(await getSellOrderById(sellOrder.id)).toMatchObject({
      clientReference: null,
      notes: null,
      paymentMethodId: paymentMethod.id,
      receptionDate: sellOrder.receptionDate,
    });

    await getClearComboboxButton(comboboxPaymentMethod).click();
    await assertComboboxValue(comboboxPaymentMethod, null);
    await buttonSubmit.click();
    await expectSingleSuccessToast(page, SELL_ORDER_EDITED_MESSAGE);
    expect((await getSellOrderById(sellOrder.id))?.paymentMethodId).toBeNull();
  });

  await test.step("add sell order lines", async () => {
    const sellOrder = mockSellOrders[0];
    const existingSellOrderLines = getMockSellOrderLines(sellOrder.id);

    const clientParts = getMockClientParts({ clientId: sellOrder.clientId, includePartReferenceNullClientId: true });
    const clientPartReferences = getMockPartReferences({
      clientId: sellOrder.clientId,
      includeNullClientId: true,
    });
    const existingSellOrderLinesPartReferencesIds = existingSellOrderLines.map((line) => line.partReferenceId);
    const pickedPartReference = clientPartReferences.find(
      (ref) => !ref.deletedAt && !existingSellOrderLinesPartReferencesIds.includes(ref.id),
    )!;
    expect(pickedPartReference).toBeDefined();

    const partToBeAdded = clientParts.find((part) => part.id === pickedPartReference.partId)!;
    expect(partToBeAdded).toBeDefined();

    const pickedPartPrice = mockPartPrices.find((price) => price.partId === partToBeAdded.id)!;
    expect(pickedPartPrice).toBeDefined();

    const newSellOrderLine: TCreateSellOrderLine & { id: number } = {
      description: null,
      id: Math.max(...mockSellOrderLines.map((line) => line.id)) + 1,
      notes: "Entregar con certificado de material",
      partPrice: pickedPartPrice.price,
      partReferenceId: pickedPartReference.id,
      quantity: 50,
      requestedDeliveryDate: null,
      sellOrderId: sellOrder.id,
    };

    const dialogCreateSellOrderLine = await workflowOpenCreateSellOrderLine(page, sellOrder.id);

    const tablePartPrices = dialogCreateSellOrderLine.getByTestId(RADIO_TABLE_PART_PRICES_TEST_ID);
    await expect(tablePartPrices).toBeVisible();
    await expect(getDivDisabledMessage(tablePartPrices)).toBeVisible();

    const pickerPart = dialogCreateSellOrderLine.getByTestId(PICKER_PART_TEST_ID);
    await expect(pickerPart).toBeVisible();
    expect(await getPickerValue(pickerPart)).toBeNull();

    const { dialogPickerPartContent, tablePickerPart } = await openPartPicker(page, pickerPart);

    await assertTableRowCount(tablePickerPart, clientParts.length);

    // Assert that the part picker is displaying the client parts
    const partRowIds = await Promise.all(
      (await getTableRows(tablePickerPart).all()).map(async (row) => getTestId(row)),
    );
    expect(partRowIds.sort((a, b) => a - b)).toEqual(clientParts.map((part) => part.id).sort((a, b) => a - b));

    await assertPickerPartKeepsNullClientParts(tablePickerPart, sellOrder.clientId);

    const pickedReferenceRow = getTableRowByTestId(tablePickerPart, partToBeAdded.id);
    await expect(pickedReferenceRow).toBeVisible();
    // Find the matched subrow that contains the pickedPartReference.reference text
    await pickedReferenceRow
      .getByTestId(DIV_PART_REFERENCE_ROW_TEST_ID)
      .filter({ has: page.getByText(pickedPartReference.reference) })
      .getByTestId(BUTTON_SUCCESS_TEST_ID)
      .click();

    await expect(dialogPickerPartContent).not.toBeVisible();
    await expect(getDivDisabledMessage(tablePartPrices)).not.toBeVisible();

    expect(await getPickerValue(pickerPart)).toBe(String(partToBeAdded.id));
    expect(await getPickerText(pickerPart)).toEqual(pickedPartReference.reference);

    const inputQuantity = getFormInputByLabel(dialogCreateSellOrderLine, QUANTITY_LABEL, InputElementType.Number);
    await expect(inputQuantity).toBeVisible();

    await inputQuantity.pressSequentially(String(newSellOrderLine.quantity));
    await inputQuantity.press("Enter");

    const inputPartPrice = getFormInputByLabel(dialogCreateSellOrderLine, PRICE_LABEL, InputElementType.Number);
    await expect(inputPartPrice).toBeVisible();

    await inputPartPrice.pressSequentially(newSellOrderLine.partPrice!);

    await getFormInputByLabel(dialogCreateSellOrderLine, NOTES_LABEL, InputElementType.Textarea).fill(
      newSellOrderLine.notes!,
    );

    const buttonSubmit = dialogCreateSellOrderLine.getByTestId(BUTTON_SUBMIT_TEST_ID);
    await expect(buttonSubmit).toBeEnabled();
    await buttonSubmit.click();

    await expect(dialogCreateSellOrderLine).not.toBeVisible();

    const dbSellOrderLines = await getSellOrderLinesBySellOrderId(sellOrder.id);

    const sellOrderLines = getMockSellOrderLines(sellOrder.id);
    expect(dbSellOrderLines.length).toBe(sellOrderLines.length + 1);

    expect(dbSellOrderLines.find((line) => line.id === newSellOrderLine.id)).toMatchObject(newSellOrderLine);

    await expectSingleSuccessToast(page, SELL_ORDER_LINE_CREATED_MESSAGE);
  });

  await test.step("add a sell order line with a reference without client", async () => {
    const sellOrder = mockSellOrders[0];
    const existingDbSellOrderLines = await getSellOrderLinesBySellOrderId(sellOrder.id);
    const usedPartReferenceIds = existingDbSellOrderLines.map((line) => line.partReferenceId);
    const nullClientPartReference = getMockPartReferences({ includeNullClientId: true }).find(
      (partReference) => !usedPartReferenceIds.includes(partReference.id),
    )!;
    expect(nullClientPartReference, "An unused reference without client is needed").toBeDefined();
    const clientParts = getMockClientParts({ clientId: sellOrder.clientId, includePartReferenceNullClientId: true });
    const otherClientPartReference = getMockPartReferences({}).find(
      (partReference) =>
        partReference.clientId !== null &&
        partReference.clientId !== sellOrder.clientId &&
        clientParts.some((part) => part.id === partReference.partId),
    )!;
    expect(otherClientPartReference, "A visible reference of another client is needed").toBeDefined();
    const quantity = 7;
    const partPrice = "4.5";

    const dialogCreateSellOrderLine = await workflowOpenCreateSellOrderLine(page, sellOrder.id);
    const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
    const tablePartPrices = dialogCreateSellOrderLine.getByTestId(RADIO_TABLE_PART_PRICES_TEST_ID);
    await expect(getDivDisabledMessage(tablePartPrices)).toBeVisible();

    const pickerPart = dialogCreateSellOrderLine.getByTestId(PICKER_PART_TEST_ID);
    const { dialogPickerPartContent, tablePickerPart } = await openPartPicker(page, pickerPart);
    // The Cliente is fixed by the Pedido de venta, so the picker has no part filters to change
    await expect(tablePickerPart.getByTestId(POPOVER_PART_FILTERS_TEST_ID)).toHaveCount(0);

    // Only the references of the Cliente and the ones without Cliente can be picked
    const getReferenceRow = (partReference: { partId: number; reference: string }) =>
      getTableRowByTestId(tablePickerPart, partReference.partId).getByTestId(DIV_PART_REFERENCE_ROW_TEST_ID).filter({
        hasText: partReference.reference,
      });
    await expect(getReferenceRow(otherClientPartReference)).toBeVisible();
    await expect(getReferenceRow(otherClientPartReference).getByTestId(BUTTON_SUCCESS_TEST_ID)).toHaveCount(0);
    await getReferenceRow(nullClientPartReference).getByTestId(BUTTON_SUCCESS_TEST_ID).click();

    await expect(dialogPickerPartContent).not.toBeVisible();
    expect(await getPickerValue(pickerPart)).toBe(String(nullClientPartReference.partId));
    expect(await getPickerText(pickerPart)).toEqual(nullClientPartReference.reference);
    await expect(getDivDisabledMessage(tablePartPrices)).not.toBeVisible();

    const inputQuantity = getFormInputByLabel(dialogCreateSellOrderLine, QUANTITY_LABEL, InputElementType.Number);
    await inputQuantity.pressSequentially(String(quantity));
    await inputQuantity.press("Enter");
    await getFormInputByLabel(dialogCreateSellOrderLine, PRICE_LABEL, InputElementType.Number).pressSequentially(
      partPrice,
    );
    await dialogCreateSellOrderLine.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expect(dialogCreateSellOrderLine).not.toBeVisible();
    await expectSingleSuccessToast(page, SELL_ORDER_LINE_CREATED_MESSAGE);

    const dbSellOrderLines = await getSellOrderLinesBySellOrderId(sellOrder.id);
    expect(dbSellOrderLines).toHaveLength(existingDbSellOrderLines.length + 1);
    const newDbSellOrderLine = dbSellOrderLines.find(
      (line) => !existingDbSellOrderLines.some((existingLine) => existingLine.id === line.id),
    )!;
    expect(newDbSellOrderLine).toMatchObject({
      partPrice,
      partReferenceId: nullClientPartReference.id,
      pendingQuantity: quantity,
      quantity,
    });

    const rowSellOrderLine = getTableRowByTestId(
      formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID),
      newDbSellOrderLine.id,
    );
    await expect(rowSellOrderLine.getByTestId("part")).toContainText(nullClientPartReference.reference);
    await expect(rowSellOrderLine.getByTestId("description")).toHaveText(
      mockParts.find((part) => part.id === nullClientPartReference.partId)!.description,
    );
  });

  await test.step("delete a sell order", async () => {
    const sellOrder = mockSellOrders[0];
    // An Orden de producción of the Pedido de venta that is queued in a Máquina
    const queuedProductionOrder = mockMachineProductionOrderQueues.find(
      (queue) =>
        getMockSellOrderLineById(
          mockProductionOrders.find((productionOrder) => productionOrder.id === queue.productionOrderId)
            ?.sellOrderLineId ?? 0,
        )?.sellOrderId === sellOrder.id,
    )!;
    expect(queuedProductionOrder).toBeDefined();

    await workflowDeleteSellOrder(page, sellOrder.id);

    // Its Órdenes de producción are deleted along with it, so they are taken off the Máquinas
    expect((await getMachineProductionOrderQueue(queuedProductionOrder.machineId)).map((po) => po.id)).not.toContain(
      queuedProductionOrder.productionOrderId,
    );
    expect(
      await dbGetProductionOrderStatus((await getProductionOrderById(queuedProductionOrder.productionOrderId))!),
    ).toBe(ProductionOrderStatus.SellOrderDeleted);

    await page.goto(`/sell-order/${sellOrder.id}`);

    // Expect every form field to be disabled
    const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
    await expect(formSellOrder).toBeVisible();
    await assertFormLoaded(formSellOrder);

    const inputReceptionDate = getFormInputByLabel(formSellOrder, RECEPTION_DATE_LABEL, InputElementType.Date);
    await expect(inputReceptionDate.getByTestId(POPOVER_TRIGGER_TEST_ID)).toBeDisabled();

    const comboboxClient = getFormInputByLabel(formSellOrder, CLIENT_LABEL, InputElementType.Combobox);
    await expect(comboboxClient.getByTestId(BUTTON_TRIGGER_TEST_ID)).toBeDisabled();

    const inputClientReference = getFormInputByLabel(formSellOrder, CLIENT_REFERENCE_LABEL, InputElementType.Input);
    await expect(inputClientReference).toHaveAttribute("readonly");

    const comboboxPaymentMethod = getFormInputByLabel(formSellOrder, PAYMENT_METHOD_LABEL, InputElementType.Combobox);
    await expect(comboboxPaymentMethod.getByTestId(BUTTON_TRIGGER_TEST_ID)).toBeDisabled();

    const inputNotes = getFormInputByLabel(formSellOrder, NOTES_LABEL, InputElementType.Textarea);
    await expect(inputNotes).toHaveAttribute("readonly");

    const tableSellOrderLine = formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID);
    // From the database, so the Líneas added by the previous steps are checked too
    const dbSellOrderLines = (await getSellOrderLinesBySellOrderId(sellOrder.id)).filter(
      (line) => line.deletedAt === null,
    );
    expect(dbSellOrderLines.length).toBeGreaterThan(getMockSellOrderLines(sellOrder.id).length);
    for (const sellOrderLine of dbSellOrderLines) {
      await expect(getTableRowByTestId(tableSellOrderLine, sellOrderLine.id).getByTestId("status")).toHaveText(
        SELL_ORDER_LINE_ORDER_DELETED_LABEL,
      );
    }

    // Its Órdenes de producción show why they are deleted, and they can still be deleted on their own
    const productionOrderState = {
      filters: [
        { id: "statuses", value: [ProductionOrderStatus.Deleted, ProductionOrderStatus.SellOrderDeleted] },
        { id: "sellOrderId", value: sellOrder.id },
      ],
    };
    await page.goto(
      `/production-order?${new URLSearchParams({ [TABLE_PRODUCTION_ORDER_TEST_ID]: JSON.stringify(productionOrderState) })}`,
    );
    const rowProductionOrder = getTableRowByTestId(
      page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID),
      queuedProductionOrder.productionOrderId,
    );
    const actionsProductionOrder = rowProductionOrder.getByTestId("actions");
    await expect(rowProductionOrder.getByTestId("status")).toHaveText(SELL_ORDER_LINE_ORDER_DELETED_LABEL);
    await expect(actionsProductionOrder.getByTestId(BUTTON_EDIT_TEST_ID)).toBeVisible();
    await expect(actionsProductionOrder.getByTestId(BUTTON_RESTORE_TEST_ID)).not.toBeAttached();

    await openAndConfirmAlertDialog(
      page,
      actionsProductionOrder.getByTestId(BUTTON_DELETE_TEST_ID),
      DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
    );
    await expectSingleSuccessToast(page, PRODUCTION_ORDER_DELETED_MESSAGE);
    await expect(rowProductionOrder.getByTestId("status")).toHaveText(STATUS_DELETED_LABEL);
    await expect(actionsProductionOrder.getByTestId(BUTTON_DELETE_TEST_ID)).not.toBeAttached();
    expect(
      await dbGetProductionOrderStatus((await getProductionOrderById(queuedProductionOrder.productionOrderId))!),
    ).toBe(ProductionOrderStatus.Deleted);

    // Restoring it on its own leaves it deleted along with its Pedido de venta
    await openAndConfirmAlertDialog(
      page,
      actionsProductionOrder.getByTestId(BUTTON_RESTORE_TEST_ID),
      DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
    );
    await expectSingleSuccessToast(page, PRODUCTION_ORDER_RESTORED_MESSAGE);
    await expect(rowProductionOrder.getByTestId("status")).toHaveText(SELL_ORDER_LINE_ORDER_DELETED_LABEL);
    await expect(actionsProductionOrder.getByTestId(BUTTON_RESTORE_TEST_ID)).not.toBeAttached();
    expect(
      await dbGetProductionOrderStatus((await getProductionOrderById(queuedProductionOrder.productionOrderId))!),
    ).toBe(ProductionOrderStatus.SellOrderDeleted);

    // In the table, a deleted Pedido de venta can only be restored, and its subrow has no actions of its own
    const tableSellOrder = page.getByTestId(TABLE_SELL_ORDER_TEST_ID);
    const tableState = { filters: [{ id: "id", value: sellOrder.id }] };
    await page.goto(`/sell-order?${new URLSearchParams({ [TABLE_SELL_ORDER_TEST_ID]: JSON.stringify(tableState) })}`);
    const rowSellOrder = getTableRowByTestId(tableSellOrder, sellOrder.id);
    const actionsSellOrder = rowSellOrder.getByTestId("actions");
    await expect(actionsSellOrder.getByTestId(BUTTON_DELETE_TEST_ID)).not.toBeAttached();
    await expect(actionsSellOrder.getByTestId(BUTTON_RESTORE_TEST_ID)).toBeEnabled();

    await rowSellOrder.getByTestId(BUTTON_EXPANDER_TEST_ID).click();
    const subrowSellOrder = getTableSubrowById(tableSellOrder, sellOrder.id);
    await assertFormLoaded(subrowSellOrder);
    await expect(subrowSellOrder.getByTestId(BUTTON_RESTORE_SELL_ORDER_TEST_ID)).not.toBeAttached();
    await expect(subrowSellOrder.getByTestId(BUTTON_DELETE_SELL_ORDER_TEST_ID)).not.toBeAttached();

    // Restoring it brings it back, but its Órdenes de producción are not queued again
    await openAndConfirmAlertDialog(
      page,
      actionsSellOrder.getByTestId(BUTTON_RESTORE_TEST_ID),
      DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
    );
    await expect(actionsSellOrder.getByTestId(BUTTON_DELETE_TEST_ID)).toBeEnabled();
    await expect(actionsSellOrder.getByTestId(BUTTON_RESTORE_TEST_ID)).not.toBeAttached();
    expect((await getSellOrderById(sellOrder.id))?.deletedAt).toBeNull();
    expect(
      await dbGetProductionOrderStatus((await getProductionOrderById(queuedProductionOrder.productionOrderId))!),
    ).toBe(ProductionOrderStatus.Pending);
    expect((await getMachineProductionOrderQueue(queuedProductionOrder.machineId)).map((po) => po.id)).not.toContain(
      queuedProductionOrder.productionOrderId,
    );
  });

  await test.step("update a sell order line", async () => {
    const sellOrder = mockSellOrders[0];
    const sellOrderLines = getMockSellOrderLines(sellOrder.id);
    const sellOrderLineToBeUpdated = sellOrderLines.at(0)!;
    expect(sellOrderLineToBeUpdated).toBeDefined();

    const updatedSellOrderLineData: Partial<TSellOrderLine> = {
      quantity: 20,
    };
    const previousSellOrderLine = (await getSellOrderLineById(sellOrderLineToBeUpdated.id))!;

    await page.goto(`/sell-order/${sellOrder.id}`);

    await assertFormLoaded(page.getByTestId(FORM_SELL_ORDER_TEST_ID));

    const sellOrderLinesTable = page.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID);
    const rowSellOrderLine = getTableRowByTestId(sellOrderLinesTable, sellOrderLineToBeUpdated.id);
    await expect(rowSellOrderLine).toBeVisible();

    // A Completado line is not coloured by how soon it is due, a pending one is
    expect(previousSellOrderLine.pendingQuantity, "Wrong test set up: The line has to start Completado").toBe(0);
    const inputDeliveryDate = getEditableCellById(rowSellOrderLine, "requestedDeliveryDate");
    await expect(
      inputDeliveryDate.getByText(formatDate(previousSellOrderLine.requestedDeliveryDate)!),
    ).not.toHaveAttribute("data-urgency");

    const inputQuantity = getEditableCellById(rowSellOrderLine, "quantity");
    await expect(inputQuantity).toBeVisible();
    await workflowEditSellOrderLineCell(page, inputQuantity, String(updatedSellOrderLineData.quantity));

    // The pending quantity can not be typed: it moves with the quantity, within what was not delivered
    let updatedSellOrderLine = await getSellOrderLineById(sellOrderLineToBeUpdated.id);
    expect(updatedSellOrderLine).toMatchObject({
      pendingQuantity: getPendingQuantity(
        updatedSellOrderLineData.quantity!,
        await getSellOrderLineDeliveredQuantity(sellOrderLineToBeUpdated.id),
      ),
      quantity: updatedSellOrderLineData.quantity,
    });
    await expect(getEditableCellById(rowSellOrderLine, "pendingQuantity")).toHaveCount(0);

    const sellOrderLineWithNotes = sellOrderLines.find((sellOrderLine) => sellOrderLine.notes !== null)!;
    expect(sellOrderLineWithNotes, "A sell order line with notes is needed").toBeDefined();
    const inputNotes = getEditableCellById(
      getTableRowByTestId(sellOrderLinesTable, sellOrderLineWithNotes.id),
      "notes",
    );
    await expect(inputNotes).toHaveValue(sellOrderLineWithNotes.notes!);
    const newNotes = "Cambiar el embalaje";
    await inputNotes.fill(newNotes);
    await inputNotes.press("Enter");

    await expectSingleSuccessToast(page, SELL_ORDER_LINE_EDITED_MESSAGE);
    expect((await getSellOrderLineById(sellOrderLineWithNotes.id))?.notes).toBe(newNotes);

    // Clearing the notes stores them as empty
    await workflowEditSellOrderLineCell(page, inputNotes, "");
    expect((await getSellOrderLineById(sellOrderLineWithNotes.id))?.notes).toBeNull();

    const newDeliveryDate = addDays(previousSellOrderLine.requestedDeliveryDate ?? MOCK_INITIAL_DATE, 1);
    await holdRequestWhile({
      page,
      procedurePath: "sellOrderLine.update",
      send: async () => selectDateInputDate(page, inputDeliveryDate, newDeliveryDate),
      meanwhile: async () => expect(inputDeliveryDate.getByTestId(POPOVER_TRIGGER_TEST_ID)).toBeDisabled(),
    });
    await expectSingleSuccessToast(page, SELL_ORDER_LINE_EDITED_MESSAGE);
    await expect(inputDeliveryDate.getByTestId(POPOVER_TRIGGER_TEST_ID)).toBeEnabled();
    const lineWithNewDate = await getSellOrderLineById(sellOrderLineToBeUpdated.id);
    expect(isSameAppDay(lineWithNewDate!.requestedDeliveryDate!, newDeliveryDate)).toBe(true);
    await expect(inputDeliveryDate.getByText(formatDate(newDeliveryDate)!)).toHaveAttribute(
      "data-urgency",
      getDeliveryDateUrgency(newDeliveryDate, MOCK_INITIAL_DATE),
    );

    const cellInputPartPicker = rowSellOrderLine.getByTestId("partPrice");
    const inputPickerPartPrice = cellInputPartPicker.getByTestId(INPUT_PICKER_PART_PRICE_TEST_ID);
    const inputPartPrice = cellInputPartPicker.getByTestId(INPUT_PART_PRICE_TEST_ID);

    // Sell order lines store only the price, not the part price it was picked from
    await expect(inputPickerPartPrice).toBeVisible();
    await expect(inputPickerPartPrice).not.toHaveAttribute("data-value");

    // Update the part price through the picker
    await openPicker(inputPickerPartPrice);

    const dialogPickerPartPriceContent = getPickerDialogContent(page, INPUT_PICKER_PART_PRICE_TEST_ID);
    await expect(dialogPickerPartPriceContent).toBeVisible();
    const tablePickerPartPrice = dialogPickerPartPriceContent.getByTestId(TABLE_PICKER_PART_PRICES_TEST_ID);

    await expect(tablePickerPartPrice).toBeVisible();
    await expect(getTableSkeletonRows(tablePickerPartPrice)).toHaveCount(0);

    const tableRowPartPrices = getTableRows(tablePickerPartPrice);
    const tableRowPartPricesIds = await Promise.all(
      (await tableRowPartPrices.all()).map(async (row) => getTestId(row)),
    );
    expect(tableRowPartPricesIds.length).toBeGreaterThan(1);

    // Find a part price that is different from the current sell order line part price, with the same part id
    const pickedPartPrice = mockPartPrices.find(
      (price) =>
        price.partId === getMockPartReferenceById(sellOrderLineToBeUpdated.partReferenceId)?.partId &&
        price.price !== sellOrderLineToBeUpdated.partPrice,
    )!;
    expect(pickedPartPrice).toBeDefined();

    const pickedPartPriceRow = getTableRowByTestId(tablePickerPartPrice, pickedPartPrice.id);
    await expect(pickedPartPriceRow).toBeVisible();
    const buttonRowSelectPickedPartPrice = pickedPartPriceRow.getByTestId(BUTTON_SUCCESS_TEST_ID);
    await expect(buttonRowSelectPickedPartPrice).toBeVisible();
    await expect(buttonRowSelectPickedPartPrice).toBeEnabled();
    // Picking saves without the input losing the focus, so it is not covered by the edits typed in it
    await holdRequestWhile({
      page,
      procedurePath: "sellOrderLine.update",
      send: async () => buttonRowSelectPickedPartPrice.click(),
      meanwhile: async () => {
        await expect(dialogPickerPartPriceContent).not.toBeVisible();
        await expect(inputPartPrice).not.toBeEditable();
        await expect(inputPickerPartPrice.getByTestId(BUTTON_TRIGGER_TEST_ID)).toBeDisabled();
      },
    });

    await expect(inputPartPrice).toHaveValue(formatPrice(pickedPartPrice.price, { replaceNBSP: true }));

    await expectSingleSuccessToast(page, SELL_ORDER_LINE_EDITED_MESSAGE);
    await expect(inputPickerPartPrice.getByTestId(BUTTON_TRIGGER_TEST_ID)).toBeEnabled();

    updatedSellOrderLine = await getSellOrderLineById(sellOrderLineToBeUpdated.id);
    expect(updatedSellOrderLine).toBeDefined();
    expect(updatedSellOrderLine!.partPrice).not.toBe(sellOrderLineToBeUpdated.partPrice);

    // Update the part price through the price input
    const newPartPrice = "69.69";
    expect(newPartPrice, "Wrong test dummy value, it is equal to the existing part price").not.toStrictEqual(
      updatedSellOrderLine!.partPrice,
    );
    await workflowEditSellOrderLineCell(page, inputPartPrice, newPartPrice);

    expect((await getSellOrderLineById(sellOrderLineToBeUpdated.id))?.partPrice).toBe(newPartPrice);

    const sellOrderLineWithoutPrice = sellOrderLines.find((sellOrderLine) => sellOrderLine.partPrice === null)!;
    expect(sellOrderLineWithoutPrice).toBeDefined();
    const cellPartPriceWithoutPrice = getTableRowByTestId(
      sellOrderLinesTable,
      sellOrderLineWithoutPrice.id,
    ).getByTestId("partPrice");
    const pickerPartPriceWithoutPrice = cellPartPriceWithoutPrice.getByTestId(INPUT_PICKER_PART_PRICE_TEST_ID);
    const inputPartPriceWithoutPrice = cellPartPriceWithoutPrice.getByTestId(INPUT_PART_PRICE_TEST_ID);
    const buttonClearPartPrice = pickerPartPriceWithoutPrice.getByTestId(BUTTON_CLEAR_TEST_ID);
    await expect(buttonClearPartPrice).not.toBeAttached();

    // The clear button follows prices typed in the price input
    await workflowEditSellOrderLineCell(page, inputPartPriceWithoutPrice, newPartPrice);
    expect((await getSellOrderLineById(sellOrderLineWithoutPrice.id))?.partPrice).toBe(newPartPrice);
    await expect(buttonClearPartPrice).toBeVisible();

    await clearPicker(pickerPartPriceWithoutPrice);

    await expectSingleSuccessToast(page, SELL_ORDER_LINE_EDITED_MESSAGE);
    expect((await getSellOrderLineById(sellOrderLineWithoutPrice.id))?.partPrice).toBeNull();
    await expect(inputPartPriceWithoutPrice).toHaveValue("");
    await expect(buttonClearPartPrice).not.toBeAttached();
  });

  await test.step("delete a sell order line", async () => {
    const sellOrder = mockSellOrders[0];
    const sellOrderLines = getMockSellOrderLines(sellOrder.id);
    // Without a requested date, so its disabled date shows no placeholder
    const sellOrderLineToBeDeleted = sellOrderLines.find((line) => line.requestedDeliveryDate === null)!;
    expect(sellOrderLineToBeDeleted).toBeDefined();

    await page.goto(`/sell-order/${sellOrder.id}`);

    await assertFormLoaded(page.getByTestId(FORM_SELL_ORDER_TEST_ID));

    const rowSellOrderLine = await workflowDeleteSellOrderLine(page, sellOrderLineToBeDeleted.id);

    await expect(rowSellOrderLine).toBeVisible();
    await expect(getEditableCellById(rowSellOrderLine, "quantity")).toHaveAttribute("readonly");
    const partPriceCell = rowSellOrderLine.getByTestId("partPrice");
    await expect(partPriceCell.getByTestId(INPUT_PICKER_PART_PRICE_TEST_ID)).not.toBeAttached();

    const requestedDeliveryDateCell = rowSellOrderLine.getByTestId("requestedDeliveryDate");
    await expect(requestedDeliveryDateCell.getByTestId(POPOVER_TRIGGER_TEST_ID)).toBeDisabled();
    await expect(requestedDeliveryDateCell.getByTestId(POPOVER_TRIGGER_TEST_ID)).toHaveText("");
    await expect(requestedDeliveryDateCell.getByTestId(BUTTON_CLEAR_TEST_ID)).not.toBeAttached();

    const actionsCell = rowSellOrderLine.getByTestId("actions");
    await expect(actionsCell.getByTestId(BUTTON_DELETE_TEST_ID)).not.toBeAttached();
    await expect(actionsCell.getByTestId(BUTTON_RESTORE_TEST_ID)).toBeEnabled();
  });

  await test.step("deleting the only line of a sell order keeps it pending and stops its production", async () => {
    // A Línea whose Orden de producción is the one a Máquina is working on
    const machine = mockMachines.find((mockMachine) => mockMachine.activeProductionOrderId !== null)!;
    const productionOrder = mockProductionOrders.find(
      (mockProductionOrder) => mockProductionOrder.id === machine.activeProductionOrderId,
    )!;
    const sellOrderLine = getMockSellOrderLineById(productionOrder.sellOrderLineId!)!;
    const sellOrderLines = getMockSellOrderLines(sellOrderLine.sellOrderId);
    expect(sellOrderLines.filter((line) => line.pendingQuantity > 0 && line.deletedAt === null)).toEqual([
      sellOrderLine,
    ]);
    // Dated, so its delivery date shows it is coloured while pending and not once deleted
    await db
      .update(dbTableSellOrderLine)
      .set({ requestedDeliveryDate: MOCK_INITIAL_DATE })
      .where(eq(dbTableSellOrderLine.id, sellOrderLine.id));

    await page.goto(`/sell-order/${sellOrderLine.sellOrderId}`);
    const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
    await assertFormLoaded(formSellOrder);
    const badgeSellOrderStatus = formSellOrder.getByTestId(BADGE_SELL_ORDER_STATUS_TEST_ID);
    await expect(badgeSellOrderStatus).toContainText(STATUS_PENDING_LABEL);
    const deliveryDate = getTableRowByTestId(page.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), sellOrderLine.id)
      .getByTestId("requestedDeliveryDate")
      .getByText(formatDate(MOCK_INITIAL_DATE)!);
    await expect(deliveryDate).toHaveAttribute(
      "data-urgency",
      getDeliveryDateUrgency(MOCK_INITIAL_DATE, MOCK_INITIAL_DATE),
    );

    const rowSellOrderLine = await workflowDeleteSellOrderLine(page, sellOrderLine.id);

    await expect(rowSellOrderLine.getByTestId("status")).toHaveText(STATUS_DELETED_LABEL);
    await expect(badgeSellOrderStatus).toContainText(STATUS_PENDING_LABEL);
    await expect(deliveryDate).not.toHaveAttribute("data-urgency");

    // Its Orden de producción is deleted along with it, so it is taken off the Máquinas
    expect(await dbGetProductionOrderStatus((await getProductionOrderById(productionOrder.id))!)).toBe(
      ProductionOrderStatus.SellOrderLineDeleted,
    );
    expect((await getMachineById(machine.id))?.activeProductionOrderId).toBeNull();
    expect((await getMachineProductionOrderQueue(machine.id)).map((po) => po.id)).not.toContain(productionOrder.id);

    // The deleted Línea is shown over its deleted Pedido de venta
    await db
      .update(dbTableSellOrder)
      .set({ deletedAt: new Date() })
      .where(eq(dbTableSellOrder.id, sellOrderLine.sellOrderId));
    expect(await dbGetProductionOrderStatus((await getProductionOrderById(productionOrder.id))!)).toBe(
      ProductionOrderStatus.SellOrderLineDeleted,
    );
    const tableProductionOrder = page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID);
    const gotoProductionOrdersOfSellOrderWithStatus = async (status: ProductionOrderStatus) =>
      page.goto(
        `/production-order?${new URLSearchParams({
          [TABLE_PRODUCTION_ORDER_TEST_ID]: JSON.stringify({
            filters: [
              { id: "statuses", value: [status] },
              { id: "sellOrderId", value: sellOrderLine.sellOrderId },
            ],
          }),
        })}`,
      );
    await gotoProductionOrdersOfSellOrderWithStatus(ProductionOrderStatus.SellOrderLineDeleted);
    await expect(getTableRowByTestId(tableProductionOrder, productionOrder.id).getByTestId("status")).toHaveText(
      SELL_ORDER_LINE_DELETED_MESSAGE,
    );
    await gotoProductionOrdersOfSellOrderWithStatus(ProductionOrderStatus.SellOrderDeleted);
    await expect(getTableNoDataRow(tableProductionOrder)).toBeVisible();
    await db
      .update(dbTableSellOrder)
      .set({ deletedAt: null })
      .where(eq(dbTableSellOrder.id, sellOrderLine.sellOrderId));

    await page.goto(`/sell-order/${sellOrderLine.sellOrderId}`);
    await assertFormLoaded(formSellOrder);

    // Restoring the Línea makes it pending again, but its Orden de producción is not queued again
    await openAndConfirmAlertDialog(
      page,
      rowSellOrderLine.getByTestId("actions").getByTestId(BUTTON_RESTORE_TEST_ID),
      DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
    );
    await expectSingleSuccessToast(page, SELL_ORDER_LINE_RESTORED_MESSAGE);
    await expect(badgeSellOrderStatus).toContainText(STATUS_PENDING_LABEL);
    await expect(rowSellOrderLine.getByTestId("status")).not.toHaveText(STATUS_DELETED_LABEL);
    await expect(deliveryDate).toHaveAttribute(
      "data-urgency",
      getDeliveryDateUrgency(MOCK_INITIAL_DATE, MOCK_INITIAL_DATE),
    );
    expect((await getSellOrderLineById(sellOrderLine.id))?.deletedAt).toBeNull();
    expect(await dbGetProductionOrderStatus((await getProductionOrderById(productionOrder.id))!)).toBe(
      ProductionOrderStatus.Pending,
    );
    expect((await getMachineProductionOrderQueue(machine.id)).map((po) => po.id)).not.toContain(productionOrder.id);
  });

  await test.step("a pending line of a deleted sell order is not coloured by its delivery date", async () => {
    const pendingLine = getMockSellOrderLines(deletedSellOrder.id).find(
      (line) => line.deletedAt === null && line.pendingQuantity > 0 && line.requestedDeliveryDate !== null,
    );
    expect(pendingLine, "Wrong test set up: The deleted sell order needs a dated pending line").toBeDefined();

    await workflowOpenSellOrder(page, deletedSellOrder.id);
    const deliveryDate = getTableRowByTestId(page.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), pendingLine!.id)
      .getByTestId("requestedDeliveryDate")
      .getByText(formatDate(pendingLine!.requestedDeliveryDate)!);
    await expect(deliveryDate).toBeVisible();
    await expect(deliveryDate).not.toHaveAttribute("data-urgency");
  });

  // It leaves the Pedido de venta deleted for good, so it goes last
  await test.step("avoid creating a sell order with a duplicate client reference for the same client", async () => {
    const existingSellOrder = mockSellOrders[0];
    if (existingSellOrder.clientReference === null)
      throw new Error("Existing sell order must have a client reference for this test to be valid");

    const existingSellOrderClient = getMockClientById(existingSellOrder.clientId);
    expect(existingSellOrderClient).toBeDefined();
    const otherClient = mockClients.find(
      (client) => client.id !== existingSellOrder.clientId && client.deletedAt === null,
    )!;
    const previousSellOrderIds = (await getSellOrders()).map((sellOrder) => sellOrder.id);
    const comboboxClient = getFormInputByLabel(page, CLIENT_LABEL, InputElementType.Combobox);
    const buttonClearComboboxClient = getClearComboboxButton(comboboxClient);
    const inputClientReference = getFormInputByLabel(page, CLIENT_REFERENCE_LABEL);
    const buttonSubmit = page.getByTestId(BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID);

    // Another Cliente can use the same reference
    await page.goto("/create-sell-order");
    await selectComboboxOption(page, comboboxClient, otherClient.name, String(otherClient.id));
    await inputClientReference.fill(existingSellOrder.clientReference);
    await expect(buttonSubmit).toBeEnabled();
    await expect(toasts).toHaveCount(0);

    await page.goto("/create-sell-order");
    await expect(comboboxClient).toBeVisible();
    await expect(buttonClearComboboxClient).not.toBeVisible();
    await assertComboboxValue(comboboxClient, null);
    await selectComboboxOption(page, comboboxClient, existingSellOrderClient!.name);
    await assertComboboxValue(comboboxClient, String(existingSellOrderClient!.id));
    await expect(buttonClearComboboxClient).toBeVisible();

    await inputClientReference.fill(existingSellOrder.clientReference);

    await expect(buttonSubmit).toBeDisabled();
    await expectSingleToast(page, { title: SELL_ORDER_REFERENCE_EXISTS_MESSAGE, type: ToastType.Error });

    const finalDbSellOrders = await getSellOrders();
    expect(finalDbSellOrders.length).toEqual(previousSellOrderIds.length);

    // Deleting the Pedido de venta frees its reference
    await workflowDeleteSellOrder(page, existingSellOrder.id);

    // A previous step created a Pedido de venta, so the replacement is the one after it
    const replacementSellOrderId = Math.max(...previousSellOrderIds) + 1;
    await page.goto("/create-sell-order");
    await selectComboboxOption(page, comboboxClient, existingSellOrderClient!.name);
    await inputClientReference.fill(existingSellOrder.clientReference);
    await setInputFiles(
      page,
      getFormInputByLabel(page, FILE_LABEL, InputElementType.File),
      path.join(MOCK_DATA_PATH, "sample.pdf"),
    );

    await expect(buttonSubmit).toBeEnabled();
    await buttonSubmit.click();
    await expect(page).toHaveURL(`/sell-order/${replacementSellOrderId}`);
    await expectSingleSuccessToast(page, SELL_ORDER_CREATED_MESSAGE);

    // ...so the deleted Pedido de venta can no longer be restored
    await page.goto(`/sell-order/${existingSellOrder.id}`);
    await openAndConfirmAlertDialog(
      page,
      page.getByTestId(BUTTON_RESTORE_SELL_ORDER_TEST_ID),
      DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
    );

    await expectSingleToast(page, SELL_ORDER_REFERENCE_TAKEN_MESSAGE);
    expectUniqueViolationRejected(
      uniqueColumnsViolation(SELL_ORDER_REFERENCE_CONSTRAINT, dbTableSellOrder, [
        [dbTableSellOrder.clientId, existingSellOrder.clientId],
        [dbTableSellOrder.clientReference, existingSellOrder.clientReference],
      ]),
      SELL_ORDER_REFERENCE_TAKEN_MESSAGE,
    );
    expect((await getSellOrderById(existingSellOrder.id))?.deletedAt).toBeInstanceOf(Date);

    // The index rejects the duplicate even when the form is bypassed
    await expectUniqueViolation(
      db.insert(dbTableSellOrder).values({
        clientId: existingSellOrder.clientId,
        clientReference: existingSellOrder.clientReference,
        receptionDate: new Date(),
      }),
      SELL_ORDER_REFERENCE_CONSTRAINT,
    );

    // ...but not the one of another Cliente, nor Pedidos de venta without a reference
    await db.insert(dbTableSellOrder).values({
      clientId: otherClient.id,
      clientReference: existingSellOrder.clientReference,
      receptionDate: new Date(),
    });
    const sellOrderWithoutReference = {
      clientId: existingSellOrder.clientId,
      clientReference: null,
      receptionDate: new Date(),
    };
    await db.insert(dbTableSellOrder).values([sellOrderWithoutReference, sellOrderWithoutReference]);
  });
});

test(
  "deleting a sell order stops the Máquina working on one of its production orders",
  { annotation: TestAnnotations.ResetSellOrders },
  async ({ page }) => {
    const machine = mockMachines.find((mockMachine) => mockMachine.activeProductionOrderId !== null)!;
    const productionOrder = mockProductionOrders.find(
      (mockProductionOrder) => mockProductionOrder.id === machine.activeProductionOrderId,
    )!;

    await workflowDeleteSellOrder(page, getMockSellOrderLineById(productionOrder.sellOrderLineId!)!.sellOrderId);

    expect((await getMachineById(machine.id))?.activeProductionOrderId).toBeNull();
    expect((await getMachineProductionOrderQueue(machine.id)).map((po) => po.id)).not.toContain(productionOrder.id);
    expect(await dbGetProductionOrderStatus((await getProductionOrderById(productionOrder.id))!)).toBe(
      ProductionOrderStatus.SellOrderDeleted,
    );
  },
);

test(
  "create a sell order with a file for a client inserted outside the app",
  { annotation: TestAnnotations.ResetSellOrders },
  async ({ page, db }) => {
    const client = (
      await db
        .insert(dbTableClient)
        .values({
          address: "Calle Mayor 1",
          city: "Pamplona",
          legalName: "Cliente Migrado S.L.",
          name: "Cliente Migrado",
          postalCode: "31001",
          taxId: "B31000000",
        })
        .returning()
    )[0];
    expect(await findFolderById(getSellOrderRootPath(), client.id)).toBeNull();

    await page.goto("/create-sell-order");
    const comboboxClient = getFormInputByLabel(page, CLIENT_LABEL, InputElementType.Combobox);
    await selectComboboxOption(page, comboboxClient, client.name);
    await assertComboboxValue(comboboxClient, String(client.id));

    await setInputFiles(
      page,
      getFormInputByLabel(page, FILE_LABEL, InputElementType.File),
      path.join(MOCK_DATA_PATH, "sample.pdf"),
    );
    await page.getByTestId(BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID).click();

    await expectSingleSuccessToast(page, SELL_ORDER_CREATED_MESSAGE);

    const sellOrder = await db.query.dbTableSellOrder.findFirst({ where: { clientId: client.id } });
    expect(sellOrder).toBeDefined();
    expect(await getSellOrderPath({ checkIfFileExists: true, clientId: client.id, sellOrderId: sellOrder!.id })).toBe(
      path.join(getSellOrderRootPath(), `${client.id} - ${client.name}`, `${sellOrder!.id}.pdf`),
    );
  },
);

test("manage the sell order lines without part", async ({ page, db }) => {
  const sellOrder = mockSellOrders[0];
  const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
  const tableSellOrderLine = formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID);
  const dialogCreateSellOrderLine = page.getByTestId(DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID);
  const checkboxCustomLine = dialogCreateSellOrderLine.getByTestId(CHECKBOX_CUSTOM_LINE_TEST_ID);
  const pickerPart = dialogCreateSellOrderLine.getByTestId(PICKER_PART_TEST_ID);
  const inputDescription = getFormInputByLabel(dialogCreateSellOrderLine, DESCRIPTION_LABEL);
  const inputQuantity = getFormInputByLabel(dialogCreateSellOrderLine, QUANTITY_LABEL, InputElementType.Number);
  const inputPartPrice = getFormInputByLabel(dialogCreateSellOrderLine, PRICE_LABEL, InputElementType.Number);
  const buttonSubmit = dialogCreateSellOrderLine.getByTestId(BUTTON_SUBMIT_TEST_ID);
  const invalidFields = getInvalidFields(dialogCreateSellOrderLine);
  const customLine = { description: "Portes", quantity: 3 };
  const customLinePartPrice = "12.5";
  let customSellOrderLineId: number;

  await test.step("a line has either a part or a description, with or without a price", async () => {
    const line = { notes: null, partPrice: null, quantity: 1, requestedDeliveryDate: null, sellOrderId: sellOrder.id };
    const partReferenceId = mockSellOrderLines[0].partReferenceId;
    expect(createSellOrderLineSchema.safeParse({ ...line, description: null, partReferenceId }).success).toBe(true);
    for (const partPrice of [null, "1"]) {
      expect(
        createSellOrderLineSchema.safeParse({ ...line, description: "Portes", partPrice, partReferenceId: null })
          .success,
      ).toBe(true);
    }
    expect(createSellOrderLineSchema.safeParse({ ...line, description: null, partReferenceId: null }).success).toBe(
      false,
    );
    expect(
      createSellOrderLineSchema.safeParse({ ...line, description: "Portes", partPrice: "1", partReferenceId }).success,
    ).toBe(false);
    // An emptied price is no price, as the database can not store an empty number
    expect(
      createSellOrderLineSchema.parse({ ...line, description: null, partPrice: "", partReferenceId }).partPrice,
    ).toBeNull();
    expect(
      createSellOrderLineSchema.parse({ ...line, description: "Portes", partPrice: "", partReferenceId: null })
        .partPrice,
    ).toBeNull();
    expect(updateSellOrderLineSchema.parse({ id: mockSellOrderLines[0].id, partPrice: "" }).partPrice).toBeNull();
    expect(
      createSellOrderLineSchema.safeParse({ ...line, description: "", partPrice: "1", partReferenceId: null }).success,
    ).toBe(false);

    // The database holds the same rules for the lines that do not come through the app, like the migrated ones
    const dbLine = { pendingQuantity: 1, quantity: 1, sellOrderId: sellOrder.id };
    await expectCheckViolation(
      db.insert(dbTableSellOrderLine).values({ ...dbLine, partPrice: "1" }),
      SELL_ORDER_LINE_ITEM_CONSTRAINT,
    );
    await expectCheckViolation(
      db.insert(dbTableSellOrderLine).values({ ...dbLine, description: "Portes", partReferenceId }),
      SELL_ORDER_LINE_ITEM_CONSTRAINT,
    );
  });

  await test.step("create a line without part", async () => {
    const existingDbSellOrderLines = await getSellOrderLinesBySellOrderId(sellOrder.id);
    await workflowOpenCreateSellOrderLine(page, sellOrder.id);

    await inputQuantity.pressSequentially(String(customLine.quantity));
    await inputQuantity.press("Enter");
    await inputPartPrice.pressSequentially("4.5");
    // Only the part is missing
    await expect(buttonSubmit).toBeDisabled();
    await expect(invalidFields).toHaveCount(1);
    await expect(getFormInputByLabel(invalidFields, SELECT_PART_PLACEHOLDER, InputElementType.Picker)).toHaveCount(1);

    // The part, its error and its price go away with the switch, as they would block or misprice the line. The description is the one missing now
    await checkboxCustomLine.click();
    await expect(checkboxCustomLine).toBeChecked();
    await expect(pickerPart).toHaveCount(0);
    await expect(getDivDisabledMessage(dialogCreateSellOrderLine.getByTestId(CARD_PART_PRICES_TEST_ID))).toBeVisible();
    await expect(invalidFields).toHaveCount(1);
    await expect(getFormInputByLabel(invalidFields, DESCRIPTION_LABEL)).toHaveCount(1);
    await expect(buttonSubmit).toBeDisabled();
    await expect(inputPartPrice).toHaveValue("");

    // Like a line with part, its price can be left for when it is calculated
    await inputDescription.fill(customLine.description);
    await expect(invalidFields).toHaveCount(0);
    await expect(buttonSubmit).toBeEnabled();
    await buttonSubmit.click();
    await expect(dialogCreateSellOrderLine).not.toBeVisible();
    await expectSingleSuccessToast(page, SELL_ORDER_LINE_CREATED_MESSAGE);

    const newDbSellOrderLine = (await getSellOrderLinesBySellOrderId(sellOrder.id)).find(
      (line) => !existingDbSellOrderLines.some((existingLine) => existingLine.id === line.id),
    );
    expect(newDbSellOrderLine).toMatchObject({
      ...customLine,
      partPrice: null,
      partReferenceId: null,
      pendingQuantity: customLine.quantity,
    });
    customSellOrderLineId = newDbSellOrderLine!.id;

    const rowSellOrderLine = getTableRowByTestId(tableSellOrderLine, customSellOrderLineId);
    await expect(rowSellOrderLine.getByTestId("part")).toHaveText("");
    await expect(rowSellOrderLine.getByTestId("description")).toHaveText(customLine.description);
    await expect(rowSellOrderLine.getByTestId("status")).toHaveText(STATUS_PENDING_LABEL);
  });

  await test.step("switching back to a line with part drops the description", async () => {
    await workflowOpenCreateSellOrderLine(page, sellOrder.id);
    await checkboxCustomLine.click();
    await inputDescription.fill(customLine.description);
    await inputQuantity.pressSequentially(String(customLine.quantity));
    await expect(buttonSubmit).toBeEnabled();

    // The complete line without part is checked again as a line with part, which misses its part
    await checkboxCustomLine.click();
    await expect(checkboxCustomLine).not.toBeChecked();
    await expect(pickerPart).toBeVisible();
    expect(await getPickerValue(pickerPart)).toBeNull();
    await expect(invalidFields).toHaveCount(1);
    await expect(getFormInputByLabel(invalidFields, SELECT_PART_PLACEHOLDER, InputElementType.Picker)).toHaveCount(1);
    await expect(buttonSubmit).toBeDisabled();

    await checkboxCustomLine.click();
    await expect(inputDescription).toHaveValue("");
  });

  await test.step("set and clear the price of a line without part", async () => {
    await page.goto(`/sell-order/${sellOrder.id}`);
    await assertFormLoaded(formSellOrder);
    const rowSellOrderLine = getTableRowByTestId(tableSellOrderLine, customSellOrderLineId);
    const cellPartPrice = rowSellOrderLine.getByTestId("partPrice");

    // There are no prices of a part to pick from
    await expect(cellPartPrice.getByTestId(INPUT_PICKER_PART_PRICE_TEST_ID)).toHaveCount(0);

    const inputRowPartPrice = cellPartPrice.getByTestId(INPUT_PART_PRICE_TEST_ID);
    await expect(inputRowPartPrice).toHaveValue("");
    await workflowEditSellOrderLineCell(page, inputRowPartPrice, customLinePartPrice);
    expect((await getSellOrderLineById(customSellOrderLineId))?.partPrice).toBe(customLinePartPrice);

    await workflowEditSellOrderLineCell(page, inputRowPartPrice, "");
    expect((await getSellOrderLineById(customSellOrderLineId))?.partPrice).toBeNull();
  });
});

test("manage the returns of a sell order", async ({ page }) => {
  const sellOrder = mockSellOrders[0];
  const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
  const tableSellOrderLine = formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID);
  const dialogCreateSellOrderLine = page.getByTestId(DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID);
  const inputQuantity = getFormInputByLabel(dialogCreateSellOrderLine, QUANTITY_LABEL, InputElementType.Number);
  const inputPartPrice = getFormInputByLabel(dialogCreateSellOrderLine, PRICE_LABEL, InputElementType.Number);
  const inputTotal = dialogCreateSellOrderLine.locator(
    `#${getPartPriceFieldTotalTestId(DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID)}`,
  );
  const buttonSubmit = dialogCreateSellOrderLine.getByTestId(BUTTON_SUBMIT_TEST_ID);
  const returnLine = { description: "Devolución pieza", quantity: -170 };
  let returnSellOrderLineId: number;

  await test.step("a line can not have a quantity of 0", async () => {
    await workflowOpenCreateSellOrderLine(page, sellOrder.id);
    await dialogCreateSellOrderLine.getByTestId(CHECKBOX_CUSTOM_LINE_TEST_ID).click();
    await getFormInputByLabel(dialogCreateSellOrderLine, DESCRIPTION_LABEL).fill(returnLine.description);
    await inputQuantity.pressSequentially("0");
    await inputQuantity.blur();
    await expect(dialogCreateSellOrderLine.getByText(NON_ZERO_QUANTITY_MESSAGE)).toBeVisible();
    await expect(buttonSubmit).toBeDisabled();
    await expect(dialogCreateSellOrderLine).toBeVisible();
  });

  await test.step("create a return, which is pending for its whole negative quantity", async () => {
    const existingDbSellOrderLines = await getSellOrderLinesBySellOrderId(sellOrder.id);
    // The price goes first, so the total is recalculated while the quantity is only a "-"
    await inputPartPrice.pressSequentially("0.82");
    await retypeInput(inputQuantity, String(returnLine.quantity));
    await inputQuantity.blur();
    // The read-only total keeps the sign of a negative amount
    await expect(inputTotal).toHaveValue(/^-139,40\s€$/);
    await buttonSubmit.click();
    await expect(dialogCreateSellOrderLine).not.toBeVisible();
    await expectSingleSuccessToast(page, SELL_ORDER_LINE_CREATED_MESSAGE);

    const newDbSellOrderLine = (await getSellOrderLinesBySellOrderId(sellOrder.id)).find(
      (line) => !existingDbSellOrderLines.some((existingLine) => existingLine.id === line.id),
    );
    expect(newDbSellOrderLine).toMatchObject({
      ...returnLine,
      partPrice: "0.82",
      pendingQuantity: returnLine.quantity,
    });
    returnSellOrderLineId = newDbSellOrderLine!.id;

    const rowSellOrderLine = getTableRowByTestId(tableSellOrderLine, returnSellOrderLineId);
    await expect(rowSellOrderLine.getByTestId("status")).toHaveText(STATUS_PENDING_LABEL);
    // A return is delivered back without being produced
    await expect(rowSellOrderLine.getByTestId(BUTTON_CREATE_PRODUCTION_ORDER_TEST_ID)).toHaveCount(0);
  });

  await test.step("the pending quantity can not be typed, it moves with the quantity", async () => {
    const rowSellOrderLine = getTableRowByTestId(tableSellOrderLine, returnSellOrderLineId);
    const inputRowQuantity = getEditableCellById(rowSellOrderLine, "quantity");
    await expect(getEditableCellById(rowSellOrderLine, "pendingQuantity")).toHaveCount(0);
    const editQuantity = async (quantity: number) => {
      await workflowEditSellOrderLineCell(page, inputRowQuantity, String(quantity));
    };

    // Nothing of it was delivered, so all of the new quantity is pending
    for (const quantity of [-100, -30]) {
      await editQuantity(quantity);
      expect(await getSellOrderLineById(returnSellOrderLineId)).toMatchObject({ pendingQuantity: quantity, quantity });
    }
    await expect(rowSellOrderLine.getByTestId("status")).toHaveText(STATUS_PENDING_LABEL);

    // A return can not become an order
    await inputRowQuantity.clear();
    await inputRowQuantity.pressSequentially("30");
    await inputRowQuantity.press("Enter");
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE(returnSellOrderLineId),
      procedurePath: "sellOrderLine.update",
    });
    await expect(inputRowQuantity).toHaveValue("-30");

    // 0 is rejected, keeping the line as it was
    await inputRowQuantity.clear();
    await inputRowQuantity.pressSequentially("0");
    await inputRowQuantity.press("Enter");
    await expectSingleToast(page, {
      description: NON_ZERO_QUANTITY_MESSAGE,
      title: SELL_ORDER_LINE_VALIDATION_ERROR_MESSAGE,
      type: ToastType.Error,
    });
    // The page checks the edited cell before sending it
    expectErrorsLog(
      clientErrorEvent(schemaErrorMessage(updateSellOrderLineSchema, { id: returnSellOrderLineId, quantity: 0 }), {
        message: LogMessages.sellOrderLineValidationFailed,
      }),
    );
    expect(await getSellOrderLineById(returnSellOrderLineId)).toMatchObject({ pendingQuantity: -30, quantity: -30 });
  });
});

test("create the part prices of a sell order for its client", async ({ page }) => {
  const sellOrder = mockSellOrders[0];
  const sellOrderClient = getMockClientById(sellOrder.clientId);
  expect(sellOrderClient, "Wrong test set up values").toBeDefined();
  const pickedPartReference = getMockPartReferences({ clientId: sellOrder.clientId, includeNullClientId: true }).find(
    (partReference) => partReference.deletedAt === null,
  );
  expect(pickedPartReference, "Wrong test set up values").toBeDefined();

  const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
  const dialogCreateSellOrderLine = page.getByTestId(DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID);
  const pickerPart = dialogCreateSellOrderLine.getByTestId(PICKER_PART_TEST_ID);
  const tablePartPrices = dialogCreateSellOrderLine.getByTestId(RADIO_TABLE_PART_PRICES_TEST_ID);
  const cardCreatePartPrice = dialogCreateSellOrderLine.getByTestId(CARD_CREATE_PART_PRICE_TEST_ID);
  const buttonToggleCreatePartPrice = cardCreatePartPrice.getByTestId(BUTTON_TOGGLE_CREATE_PART_PRICE_TEST_ID);
  const inputCreatePartPrice = getFormInputByLabel(cardCreatePartPrice, PRICE_LABEL, InputElementType.Number);

  const pickPart = async () => {
    const { dialogPickerPartContent, tablePickerPart } = await openPartPicker(page, pickerPart);
    await getTableRowByTestId(tablePickerPart, pickedPartReference!.partId)
      .getByTestId(DIV_PART_REFERENCE_ROW_TEST_ID)
      .filter({ has: page.getByText(pickedPartReference!.reference) })
      .getByTestId(BUTTON_SUCCESS_TEST_ID)
      .click();
    await expect(dialogPickerPartContent).not.toBeVisible();
    await expect(pickerPart).toHaveAttribute("data-value", String(pickedPartReference!.partId));
  };

  const createPartPrice = async (card: Locator, partId: number, quantity: number) => {
    const existingPartPriceIds = (await getPartPricesByPartId(partId)).map((partPrice) => partPrice.id);
    const price = "9.87";

    // The price is for the client of the sell order, so it is not asked
    await expect(card.getByTestId(COMBOBOX_CLIENT_TEST_ID)).toHaveCount(0);
    await getFormInputByLabel(card, QUANTITY_LABEL, InputElementType.Number).pressSequentially(String(quantity));
    await getFormInputByLabel(card, PRICE_LABEL, InputElementType.Number).pressSequentially(price);
    await card.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expectSingleSuccessToast(page, PART_PRICE_CREATED_MESSAGE);

    const newPartPrice = (await getPartPricesByPartId(partId)).find(
      (partPrice) => !existingPartPriceIds.includes(partPrice.id),
    );
    expect(newPartPrice).toMatchObject({ clientId: sellOrder.clientId, price, quantity });
    return newPartPrice!;
  };

  await test.step("create a price from a new line once it has a part", async () => {
    await workflowOpenCreateSellOrderLine(page, sellOrder.id);

    await expect(buttonToggleCreatePartPrice).toBeDisabled();
    await expect(inputCreatePartPrice).not.toBeVisible();

    await pickPart();
    await expect(buttonToggleCreatePartPrice).toBeEnabled();
    await buttonToggleCreatePartPrice.click();
    const newPartPrice = await createPartPrice(cardCreatePartPrice, pickedPartReference!.partId, 777);
    await expect(getTableRowByTestId(tablePartPrices, newPartPrice.id)).toContainText(sellOrderClient!.name);
  });

  await test.step("losing the part closes the price creation until it is opened again", async () => {
    await expect(inputCreatePartPrice).toBeVisible();
    await clearPicker(pickerPart);
    await expect(buttonToggleCreatePartPrice).toBeDisabled();
    await expect(inputCreatePartPrice).not.toBeVisible();

    await pickPart();
    await expect(buttonToggleCreatePartPrice).toBeEnabled();
    await expect(inputCreatePartPrice).not.toBeVisible();
  });

  await test.step("a line without part can not create prices", async () => {
    await buttonToggleCreatePartPrice.click();
    await expect(inputCreatePartPrice).toBeVisible();

    await dialogCreateSellOrderLine.getByTestId(CHECKBOX_CUSTOM_LINE_TEST_ID).click();
    await expect(buttonToggleCreatePartPrice).toBeDisabled();
    await expect(inputCreatePartPrice).not.toBeVisible();
    // Only the message of the custom line is shown, not the one asking for a part
    await expect(getDivDisabledMessage(dialogCreateSellOrderLine.getByTestId(CARD_PART_PRICES_TEST_ID))).toBeVisible();
    await expect(getDivDisabledMessage(tablePartPrices)).not.toBeVisible();
  });

  await test.step("create a price from the price picker of a line", async () => {
    const sellOrderLine = getMockSellOrderLines(sellOrder.id).find(
      (line) => line.partReferenceId !== null && line.deletedAt === null,
    );
    const partId = getMockPartReferenceById(sellOrderLine?.partReferenceId ?? null)?.partId;
    expect(partId, "Wrong test set up values").toBeDefined();

    await page.goto(`/sell-order/${sellOrder.id}`);
    await assertFormLoaded(formSellOrder);
    await openPicker(
      getTableRowByTestId(formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), sellOrderLine!.id)
        .getByTestId("partPrice")
        .getByTestId(INPUT_PICKER_PART_PRICE_TEST_ID),
    );
    const dialogPickerPartPriceContent = getPickerDialogContent(page, INPUT_PICKER_PART_PRICE_TEST_ID);
    const cardPickerCreatePartPrice = dialogPickerPartPriceContent.getByTestId(CARD_CREATE_PART_PRICE_TEST_ID);
    await cardPickerCreatePartPrice.getByTestId(BUTTON_TOGGLE_CREATE_PART_PRICE_TEST_ID).click();

    const newPartPrice = await createPartPrice(cardPickerCreatePartPrice, partId!, 778);
    await expect(
      getTableRowByTestId(dialogPickerPartPriceContent.getByTestId(TABLE_PICKER_PART_PRICES_TEST_ID), newPartPrice.id),
    ).toContainText(sellOrderClient!.name);
  });
});

test("filter the sell orders by part", async ({ page }) => {
  const tableSellOrder = page.getByTestId(TABLE_SELL_ORDER_TEST_ID);
  const popoverFilters = tableSellOrder.getByTestId(POPOVER_SELL_ORDER_FILTERS_TEST_ID);
  const buttonClearFilters = popoverFilters.getByTestId(BUTTON_CLEAR_FILTERS_TEST_ID);
  const pickerPart = getFormInputByLabel(getPopoverContent(page), PART_LABEL, InputElementType.Picker);
  const getTableState = () => {
    const tableState = new URL(page.url()).searchParams.get(TABLE_SELL_ORDER_TEST_ID);
    return tableState !== null ? (JSON.parse(tableState) as TTableSellOrderState) : undefined;
  };
  const assertSellOrdersOfPart = async (partId: number) => {
    const expectedSellOrders = getMockSellOrdersOfPart(partId);
    if (expectedSellOrders.length === 0) {
      await expect(getTableNoDataRow(tableSellOrder)).toBeVisible();
      return;
    }
    await assertTableRowCount(tableSellOrder, expectedSellOrders.length);
    for (const expectedSellOrder of expectedSellOrders) {
      await expect(getTableRowByTestId(tableSellOrder, expectedSellOrder.id)).toBeVisible();
    }
  };

  await test.step("pick each part in the filter", async () => {
    await page.goto("/sell-order");
    await assertTableRowCount(tableSellOrder, mockSellOrders.length);

    for (const part of mockParts.filter((p) => p.deletedAt === null)) {
      await popoverFilters.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
      const { dialogPickerPartContent, tablePickerPart } = await openPartPicker(page, pickerPart);
      await getTableRowByTestId(tablePickerPart, part.id).getByTestId(BUTTON_SUCCESS_TEST_ID).click();
      await expect(dialogPickerPartContent).not.toBeVisible();

      await assertSellOrdersOfPart(part.id);
      expect(getTableState()?.filters).toEqual([{ id: "partId", value: part.id }]);

      await buttonClearFilters.click();
      await assertTableRowCount(tableSellOrder, mockSellOrders.length);
      await expect.poll(() => getTableState()?.filters).toBeUndefined();
    }
  });

  await test.step("a sell order with several lines of the part is listed and counted once", async () => {
    const part = mockParts.find(
      (p) =>
        mockSellOrderLines.filter((line) => getMockPartReferenceById(line.partReferenceId)?.partId === p.id).length >
        getMockSellOrdersOfPart(p.id).length,
    );
    expect(part, "Some sell order should have several lines of the same part").toBeDefined();
    const expectedSellOrders = getMockSellOrdersOfPart(part!.id);

    // A page that exactly fits the sell orders of the part would gain a second page if any of them were repeated
    const tableState: TTableSellOrderState = {
      filters: [{ id: "partId", value: part!.id }],
      pagination: { pageSize: expectedSellOrders.length },
    };
    await page.goto(`/sell-order?${new URLSearchParams({ [TABLE_SELL_ORDER_TEST_ID]: JSON.stringify(tableState) })}`);
    await assertSellOrdersOfPart(part!.id);
    await expect(page.getByText(/^Página \d+ de \d+$/)).toHaveCount(0);

    // The filter of the link is shown in the picker
    await expect(buttonClearFilters).toBeVisible();
    await popoverFilters.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
    await expect(pickerPart).toHaveAttribute("data-value", String(part!.id));
  });

  await test.step("filter by the client reference of each sell order", async () => {
    await page.goto("/sell-order");
    const inputFilterClientReference = tableSellOrder.getByTestId(getInputFilterTestId("clientReference"));
    for (const sellOrder of mockSellOrders.filter((mockSellOrder) => mockSellOrder.clientReference !== null)) {
      await inputFilterClientReference.fill(sellOrder.clientReference!);
      const expectedSellOrders = mockSellOrders.filter((mockSellOrder) =>
        (mockSellOrder.clientReference ?? "").includes(sellOrder.clientReference!),
      );
      await assertTableRowCount(tableSellOrder, expectedSellOrders.length);
      for (const expectedSellOrder of expectedSellOrders) {
        await expect(getTableRowByTestId(tableSellOrder, expectedSellOrder.id)).toBeVisible();
      }
    }
  });

  await workflowExpectStatusLegend(page, tableSellOrder, SELL_ORDER_STATUSES, getSellOrderStatusDisplay);
});

test("filter the sell orders by client name ignoring accents", async ({ page, db }) => {
  const [client] = await db
    .insert(dbTableClient)
    .values({
      address: "Calle Mayor 4",
      city: "Pamplona",
      legalName: "Šimon Ğaspar Žofía S.L.",
      name: "Šimon Ğaspar Žofía",
      postalCode: "31002",
      taxId: "B31000003",
    })
    .returning();
  const [sellOrder] = await db
    .insert(dbTableSellOrder)
    .values({ clientId: client.id, clientReference: "ACENTOS-1", receptionDate: new Date() })
    .returning();
  const tableSellOrder = page.getByTestId(TABLE_SELL_ORDER_TEST_ID);
  const inputFilterClientName = tableSellOrder.getByTestId(getInputFilterTestId("clientName"));
  await page.goto("/sell-order");

  await test.step("the accented letters are found by their plain letters, in any case", async () => {
    for (const filter of ["Simon", "GASPAR", "Zofia"]) {
      await inputFilterClientName.fill(filter);
      await expect(getTableRowByTestId(tableSellOrder, sellOrder.id)).toBeVisible();
    }
  });

  await test.step("the name of another client hides it", async () => {
    await inputFilterClientName.fill(mockClients[0].name);
    await expect(getTableRowByTestId(tableSellOrder, sellOrder.id)).not.toBeVisible();
  });
});

// Not sample.pdf, as the files of the mock sell orders are copies of it and an upload must change the file
const SAMPLE_PDF_PATH = path.join(MOCK_DATA_PATH, "BLUEPRINTS", "1 - Pieza grupilla", "ID-1-BLUEPRINT1.pdf");
const NOT_A_PDF_FILE = { buffer: Buffer.from("No es un PDF"), mimeType: "text/plain", name: "pedido.txt" };
const sellOrderWithFile = mockSellOrders.find(
  (sellOrder) => sellOrder.fileUploadedAt !== null && sellOrder.deletedAt === null,
)!;
// Shares the client folder with sellOrderWithFile, so a change to one file must not touch the other
const sameClientSellOrderWithFile = mockSellOrders.find(
  (sellOrder) =>
    sellOrder.id !== sellOrderWithFile.id &&
    sellOrder.clientId === sellOrderWithFile.clientId &&
    sellOrder.fileUploadedAt !== null,
)!;
// Also of the same client, so editing it checks that folder is left alone
const sellOrderWithoutFile = mockSellOrders.find(
  (sellOrder) =>
    sellOrder.clientId === sellOrderWithFile.clientId &&
    sellOrder.fileUploadedAt === null &&
    sellOrder.deletedAt === null,
)!;
const deletedSellOrder = mockSellOrders.find((sellOrder) => sellOrder.deletedAt !== null)!;
// Of another client, so deleting it leaves the sell orders above untouched
const otherClientSellOrderWithFile = mockSellOrders.find(
  (sellOrder) =>
    sellOrder.clientId !== sellOrderWithFile.clientId &&
    sellOrder.fileUploadedAt !== null &&
    sellOrder.deletedAt === null,
)!;

async function getDeletedSellOrderFilePaths(sellOrderId: number) {
  const clientFolder = (await findFolderById(getSellOrderRootPath(), sellOrderWithFile.clientId))!;
  return fs
    .readdirSync(clientFolder)
    .filter((fileName) => fileName.startsWith("DELETED_") && fileName.endsWith(`.${sellOrderId}.pdf`))
    .map((fileName) => path.join(clientFolder, fileName));
}

const getButtonFile = (container: Locator) => container.getByTestId(BUTTON_SELL_ORDER_FILE_TEST_ID);
const getUploadedAtLabel = async (sellOrderId: number) =>
  getSellOrderFileUploadedAtLabel(formatDate((await getSellOrderById(sellOrderId))!.fileUploadedAt)!);
const SAMPLE_PDF_PAYLOAD = {
  buffer: fs.readFileSync(SAMPLE_PDF_PATH),
  mimeType: "application/pdf",
  name: path.basename(SAMPLE_PDF_PATH),
};

test(
  "view, delete, upload and replace the files of the sell orders",
  { annotation: TestAnnotations.ResetSellOrders },
  async ({ page, toasts, openPage }) => {
    await test.step("view the files of the sell orders", async () => {
      // The UI only reads fileUploadedAt, so the mock data has to match the mock SELL_ORDERS folder
      for (const sellOrder of mockSellOrders) {
        expect(
          (await getSellOrderFilePath(sellOrder.id)) !== null,
          `Wrong test set up: sell order ${sellOrder.id}`,
        ).toBe(sellOrder.fileUploadedAt !== null);
      }

      await test.step("in the table", async () => {
        await page.goto("/sell-order");
        const tableSellOrder = page.getByTestId(TABLE_SELL_ORDER_TEST_ID);
        for (const sellOrder of mockSellOrders.filter((mockSellOrder) => mockSellOrder.deletedAt === null)) {
          await expect(
            getButtonFile(getTableRowByTestId(tableSellOrder, sellOrder.id)),
            `Sell order ${sellOrder.id}`,
          ).toBeEnabled({ enabled: sellOrder.fileUploadedAt !== null });
        }
        const dialogFile = await workflowOpenSellOrderFile(
          page,
          getButtonFile(getTableRowByTestId(tableSellOrder, sellOrderWithFile.id)),
        );
        await expect(dialogFile).toContainText(`Pedido de venta ${sellOrderWithFile.id}`);
        await workflowDownloadSellOrderFile(page, dialogFile, sellOrderWithFile.id);
      });

      await test.step("in the form, where the same file keeps its URL so the browser can cache it", async () => {
        const buttonFile = getButtonFile(await workflowOpenSellOrder(page, sellOrderWithFile.id));
        await expect(getFormInputByLabel(page, FILE_LABEL, InputElementType.File)).toHaveText(
          await getUploadedAtLabel(sellOrderWithFile.id),
        );
        const dialogFile = await workflowOpenSellOrderFile(page, buttonFile);
        await expect(dialogFile.getByTestId(BUTTON_DELETE_SELL_ORDER_FILE_TEST_ID)).toBeVisible();
        const url = await workflowDownloadSellOrderFile(page, dialogFile, sellOrderWithFile.id);
        await page.keyboard.press("Escape");
        await expect(dialogFile).not.toBeVisible();
        expect(
          await workflowDownloadSellOrderFile(
            page,
            await workflowOpenSellOrderFile(page, buttonFile),
            sellOrderWithFile.id,
          ),
        ).toBe(url);

        // The read-only form of the deleted one still shows the file input, without picking or clearing
        for (const sellOrder of [sellOrderWithoutFile, deletedSellOrder]) {
          await expect(getButtonFile(await workflowOpenSellOrder(page, sellOrder.id))).toHaveCount(0);
        }
        const inputDeletedSellOrderFile = getFormInputByLabel(page, FILE_LABEL, InputElementType.File);
        await expect(inputDeletedSellOrderFile).toHaveText(DROP_FILE_PLACEHOLDER);
        await expect(inputDeletedSellOrderFile.getByRole("button", { disabled: false })).toHaveCount(0);

        // A deleted one keeps its file, which can still be viewed but not replaced, by a click or a drop
        expect(
          otherClientSellOrderWithFile,
          "Wrong test set up: Another client needs a sell order with a file",
        ).toBeDefined();
        await workflowDeleteSellOrder(page, otherClientSellOrderWithFile.id);
        const uploadedAtLabel = await getUploadedAtLabel(otherClientSellOrderWithFile.id);
        await expect(inputDeletedSellOrderFile).toHaveText(uploadedAtLabel);
        await expect(inputDeletedSellOrderFile.getByTestId(BUTTON_UPLOAD_FILE_TEST_ID)).toBeDisabled();
        await dropFile(page, inputDeletedSellOrderFile, SAMPLE_PDF_PAYLOAD);
        await expect(page.getByTestId(DIALOG_REPLACE_FILE_CONTENT_TEST_ID)).toHaveCount(0);
        await expect(inputDeletedSellOrderFile).toHaveText(uploadedAtLabel);
        await workflowDownloadSellOrderFile(
          page,
          await workflowOpenSellOrderFile(page, getButtonFile(inputDeletedSellOrderFile)),
          otherClientSellOrderWithFile.id,
        );
        await page.keyboard.press("Escape");
      });
    });

    const fileContent = fs.readFileSync((await getSellOrderFilePath(sellOrderWithFile.id))!);
    expect(fileContent.equals(fs.readFileSync(SAMPLE_PDF_PATH)), "Wrong test set up: the files should differ").toBe(
      false,
    );

    // Another tab with the table sees every change without reloading
    const tablePage = await openPage({ userMode: UserMode.Admin });
    await tablePage.goto("/sell-order");
    const getTableButtonFile = (sellOrderId: number) =>
      getButtonFile(getTableRowByTestId(tablePage.getByTestId(TABLE_SELL_ORDER_TEST_ID), sellOrderId));

    const buttonFile = getButtonFile(await workflowOpenSellOrder(page, sellOrderWithFile.id));
    const inputNotes = getFormInputByLabel(page, NOTES_LABEL, InputElementType.Textarea);
    const unsavedNotes = `Notas sin guardar ${sellOrderWithFile.id}`;
    await inputNotes.fill(unsavedNotes);
    const dialogFile = await workflowOpenSellOrderFile(page, buttonFile);

    await test.step("cancelling the deletion keeps the file", async () => {
      const dialogDelete = page.getByTestId(DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
      await dialogFile.getByTestId(BUTTON_DELETE_SELL_ORDER_FILE_TEST_ID).click();
      await expect(dialogDelete).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialogDelete).not.toBeVisible();
      await expect(dialogFile).toBeVisible();
      await expect(toasts).toHaveCount(0);
      expect(await getSellOrderById(sellOrderWithFile.id)).toEqual(sellOrderWithFile);
    });

    await test.step("deleting the file archives it and keeps the other files of the client", async () => {
      await workflowDeleteSellOrderFile(page, dialogFile);
      await expect(dialogFile).not.toBeVisible();

      expect((await getSellOrderById(sellOrderWithFile.id))?.fileUploadedAt).toBeNull();
      expect(await getSellOrderFilePath(sellOrderWithFile.id)).toBeNull();
      const deletedFilePaths = await getDeletedSellOrderFilePaths(sellOrderWithFile.id);
      expect(deletedFilePaths).toHaveLength(1);
      expect(fs.readFileSync(deletedFilePaths[0]).equals(fileContent)).toBe(true);
      await expect(buttonFile).toHaveCount(0);
      await expect(getTableButtonFile(sellOrderWithFile.id)).toBeDisabled();
      await expect(getFormInputByLabel(page, FILE_LABEL, InputElementType.File)).toHaveText(DROP_FILE_PLACEHOLDER);
      await expect(inputNotes, "Deleting the file keeps the edits that are not saved yet").toHaveValue(unsavedNotes);
      expect((await getSellOrderById(sellOrderWithFile.id))?.notes).toBe(sellOrderWithFile.notes);

      expect(await getSellOrderById(sameClientSellOrderWithFile.id)).toEqual(sameClientSellOrderWithFile);
      expect(await getSellOrderFilePath(sameClientSellOrderWithFile.id)).not.toBeNull();
      await expect(getTableButtonFile(sameClientSellOrderWithFile.id)).toBeEnabled();

      await workflowOpenSellOrder(page, sellOrderWithFile.id);
      await expect(inputNotes).toHaveValue(sellOrderWithFile.notes ?? "");
    });

    await test.step("only a PDF can be picked, previewed and cleared before saving", async () => {
      const inputSellOrderFile = getFormInputByLabel(page, FILE_LABEL, InputElementType.File);
      const buttonClearFile = inputSellOrderFile.getByTestId(BUTTON_CLEAR_TEST_ID);
      await expect(inputSellOrderFile).toHaveText(DROP_FILE_PLACEHOLDER);
      await expect(buttonClearFile).toHaveCount(0);

      await setInputFiles(page, inputSellOrderFile, NOT_A_PDF_FILE);
      await expect(inputSellOrderFile).toHaveText(DROP_FILE_PLACEHOLDER);
      await expect(buttonClearFile).toHaveCount(0);
      await expect(page.getByTestId(BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID)).toBeDisabled();

      await setInputFiles(page, inputSellOrderFile, SAMPLE_PDF_PATH);
      await expect(inputSellOrderFile).toContainText(path.basename(SAMPLE_PDF_PATH));
      await workflowPreviewPickedSellOrderFile(page, path.basename(SAMPLE_PDF_PATH));

      await buttonClearFile.click();
      await expect(inputSellOrderFile).toHaveText(DROP_FILE_PLACEHOLDER);
      await expect(buttonClearFile).toHaveCount(0);
      await expect(buttonFile).toHaveCount(0);
    });

    await test.step("uploading a file when there is none archives nothing", async () => {
      await workflowUploadSellOrderFile(page, SAMPLE_PDF_PATH);
      await expect(getFormInputByLabel(page, FILE_LABEL, InputElementType.File)).toHaveText(
        await getUploadedAtLabel(sellOrderWithFile.id),
      );

      expect((await getSellOrderById(sellOrderWithFile.id))?.fileUploadedAt).toBeInstanceOf(Date);
      expect(await getDeletedSellOrderFilePaths(sellOrderWithFile.id)).toHaveLength(1);
      await expect(getTableButtonFile(sellOrderWithFile.id)).toBeEnabled();
      await workflowDownloadSellOrderFile(
        page,
        await workflowOpenSellOrderFile(page, buttonFile),
        sellOrderWithFile.id,
      );
    });

    await test.step("replacing a file archives the old one and changes only the file", async () => {
      const replacedButtonFile = getButtonFile(await workflowOpenSellOrder(page, sameClientSellOrderWithFile.id));
      const oldContent = fs.readFileSync((await getSellOrderFilePath(sameClientSellOrderWithFile.id))!);
      const oldUrl = await workflowDownloadSellOrderFile(
        page,
        await workflowOpenSellOrderFile(page, replacedButtonFile),
        sameClientSellOrderWithFile.id,
      );
      await page.keyboard.press("Escape");

      const inputSellOrderFile = getFormInputByLabel(page, FILE_LABEL, InputElementType.File);
      const buttonUploadFile = inputSellOrderFile.getByTestId(BUTTON_UPLOAD_FILE_TEST_ID);
      const oldUploadedAtLabel = await getUploadedAtLabel(sameClientSellOrderWithFile.id);
      const dialogReplace = page.getByTestId(DIALOG_REPLACE_FILE_CONTENT_TEST_ID);
      await expect(inputSellOrderFile).toHaveText(oldUploadedAtLabel);

      await test.step("a click or a drop asks before replacing it, and cancelling keeps it", async () => {
        // A file that is not a PDF is refused before asking
        await dropFile(page, inputSellOrderFile, NOT_A_PDF_FILE);
        await expect(dialogReplace).toHaveCount(0);
        await expect(inputSellOrderFile).toHaveText(oldUploadedAtLabel);

        await openAndCancelAlertDialog(page, buttonUploadFile, DIALOG_REPLACE_FILE_CONTENT_TEST_ID);
        await dropFile(page, inputSellOrderFile, SAMPLE_PDF_PAYLOAD);
        await expect(dialogReplace).toBeVisible();
        await dialogReplace.getByTestId(BUTTON_CANCEL_TEST_ID).click();
        await expect(dialogReplace).not.toBeVisible();
        await expect(inputSellOrderFile).toHaveText(oldUploadedAtLabel);

        await setInputFiles(page, inputSellOrderFile, SAMPLE_PDF_PATH, async () =>
          openAndConfirmAlertDialog(page, buttonUploadFile, DIALOG_REPLACE_FILE_CONTENT_TEST_ID),
        );
        await expect(inputSellOrderFile).toContainText(path.basename(SAMPLE_PDF_PATH));
        await inputSellOrderFile.getByTestId(BUTTON_CLEAR_TEST_ID).click();
        await expect(inputSellOrderFile).toHaveText(oldUploadedAtLabel);
      });

      // Once confirmed, a file that is not saved yet is swapped without asking again
      await dropFile(page, inputSellOrderFile, SAMPLE_PDF_PAYLOAD);
      await dialogReplace.getByTestId(BUTTON_ACTION_TEST_ID).click();
      await expect(inputSellOrderFile).toContainText(path.basename(SAMPLE_PDF_PATH));
      await setInputFiles(page, inputSellOrderFile, SAMPLE_PDF_PATH);
      await expect(dialogReplace).not.toBeVisible();
      await workflowSubmitSellOrder(page, SELL_ORDER_EDITED_MESSAGE);
      await expect(inputSellOrderFile).toHaveText(await getUploadedAtLabel(sameClientSellOrderWithFile.id));

      const { fileUploadedAt, ...dbSellOrder } = (await getSellOrderById(sameClientSellOrderWithFile.id))!;
      const { fileUploadedAt: oldFileUploadedAt, ...mockSellOrder } = sameClientSellOrderWithFile;
      expect(fileUploadedAt!.getTime()).not.toBe(oldFileUploadedAt!.getTime());
      expect(dbSellOrder).toEqual(mockSellOrder);
      const deletedFilePaths = await getDeletedSellOrderFilePaths(sameClientSellOrderWithFile.id);
      expect(deletedFilePaths).toHaveLength(1);
      expect(fs.readFileSync(deletedFilePaths[0]).equals(oldContent)).toBe(true);
      // A new file gets a new URL, so the browser cannot show the cached old one
      expect(
        await workflowDownloadSellOrderFile(
          page,
          await workflowOpenSellOrderFile(page, replacedButtonFile),
          sameClientSellOrderWithFile.id,
        ),
      ).not.toBe(oldUrl);
      // The other tab serves the new file too, not the one cached under the old url
      await page.keyboard.press("Escape");
      expect(
        await workflowDownloadSellOrderFile(
          tablePage,
          await workflowOpenSellOrderFile(tablePage, getTableButtonFile(sameClientSellOrderWithFile.id)),
          sameClientSellOrderWithFile.id,
        ),
      ).not.toBe(oldUrl);
      await tablePage.keyboard.press("Escape");
    });

    await test.step("editing a sell order without uploading a file keeps it", async () => {
      for (const sellOrderId of [sellOrderWithFile.id, sellOrderWithoutFile.id]) {
        const { fileUploadedAt } = (await getSellOrderById(sellOrderId))!;
        const deletedFilePaths = await getDeletedSellOrderFilePaths(sellOrderId);
        const formSellOrder = await workflowOpenSellOrder(page, sellOrderId);
        await getFormInputByLabel(page, NOTES_LABEL, InputElementType.Textarea).fill(`Notas ${sellOrderId}`);
        await workflowSubmitSellOrder(page, SELL_ORDER_EDITED_MESSAGE);

        expect(await getSellOrderById(sellOrderId)).toMatchObject({ fileUploadedAt, notes: `Notas ${sellOrderId}` });
        expect((await getSellOrderFilePath(sellOrderId)) !== null).toBe(fileUploadedAt !== null);
        expect(await getDeletedSellOrderFilePaths(sellOrderId)).toEqual(deletedFilePaths);
        await expect(getButtonFile(formSellOrder)).toHaveCount(fileUploadedAt !== null ? 1 : 0);
      }
    });

    await test.step("a sell order created without a file has none", async () => {
      const client = getMockClientById(sellOrderWithFile.clientId)!;
      const newSellOrderId = Math.max(...mockSellOrders.map((sellOrder) => sellOrder.id)) + 1;
      await page.goto("/create-sell-order");
      const comboboxClient = getFormInputByLabel(page, CLIENT_LABEL, InputElementType.Combobox);
      await selectComboboxOption(page, comboboxClient, client.name);
      await workflowSubmitSellOrder(page, SELL_ORDER_CREATED_MESSAGE);
      await expect(page).toHaveURL(`/sell-order/${newSellOrderId}`);

      expect((await getSellOrderById(newSellOrderId))?.fileUploadedAt).toBeNull();
      expect(await getSellOrderFilePath(newSellOrderId)).toBeNull();
      await expect(getButtonFile(await workflowOpenSellOrder(page, newSellOrderId))).toHaveCount(0);
    });
  },
);

test(
  "the files changed outside the app do not match the sell orders",
  { annotation: TestAnnotations.ResetSellOrders },
  async ({ page }) => {
    await test.step("a file copied by hand is not shown until it is uploaded", async () => {
      fs.copyFileSync(SAMPLE_PDF_PATH, (await getSellOrderPath({ sellOrderId: sellOrderWithoutFile.id }))!);
      await expect(getButtonFile(await workflowOpenSellOrder(page, sellOrderWithoutFile.id))).toHaveCount(0);
    });

    await test.step("deleting a file removed by hand fails and keeps reporting it", async () => {
      const filePath = (await getSellOrderFilePath(sellOrderWithFile.id))!;
      fs.rmSync(filePath);
      const dialogFile = await workflowOpenSellOrderFile(
        page,
        getButtonFile(await workflowOpenSellOrder(page, sellOrderWithFile.id)),
      );
      // The server archives the file by renaming it, and it sees the file at its own path, in the container
      const renameErrorMessage = /ENOENT: no such file or directory, rename '.+' -> '.+'/;
      await workflowDeleteSellOrderFile(page, dialogFile, renameErrorMessage);
      expectErrorsLog(
        mutationErrorEvent({
          code: "ENOENT",
          dest: expect.any(String),
          errno: expect.any(Number),
          message: expect.stringMatching(new RegExp(`^${renameErrorMessage.source}$`)),
          name: "Error",
          path: expect.stringMatching(
            new RegExp(`/${escapeRegExp(path.relative(process.cwd(), filePath).replaceAll(path.sep, "/"))}$`),
          ),
          stack: errorStack("Error", renameErrorMessage),
          syscall: "rename",
        }),
        httpRequestFailedEvent("POST", 500, "/api/trpc/sellOrder.deleteFile?batch=1"),
        clientErrorEvent(renameErrorMessage),
      );

      expect(await getSellOrderById(sellOrderWithFile.id)).toEqual(sellOrderWithFile);
      expect(await getDeletedSellOrderFilePaths(sellOrderWithFile.id)).toEqual([]);
    });
  },
);

test("link the lines of a sell order to their production orders and delivery notes", async ({ page }) => {
  const linkedLines = mockSellOrderLines.filter(
    (line) =>
      line.deletedAt === null &&
      mockSellOrders.find((sellOrder) => sellOrder.id === line.sellOrderId)?.deletedAt === null &&
      (mockProductionOrders.some((productionOrder) => productionOrder.sellOrderLineId === line.id) ||
        mockDeliveryNoteLines.some((deliveryNoteLine) => deliveryNoteLine.sellOrderLineId === line.id)),
  );
  expect(linkedLines.length).toBeGreaterThan(0);

  for (const sellOrderId of new Set(linkedLines.map((line) => line.sellOrderId))) {
    const formSellOrder = await workflowOpenSellOrder(page, sellOrderId);
    const tableSellOrderLine = formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID);

    for (const line of linkedLines.filter((linkedLine) => linkedLine.sellOrderId === sellOrderId)) {
      const row = getTableRowByTestId(tableSellOrderLine, line.id);
      const productionOrderIds = mockProductionOrders
        .filter((productionOrder) => productionOrder.sellOrderLineId === line.id && productionOrder.deletedAt === null)
        .map(({ id }) => id);
      const deliveryNoteIds = mockDeliveryNoteLines
        .filter((deliveryNoteLine) => deliveryNoteLine.sellOrderLineId === line.id)
        .map(({ deliveryNoteId }) => deliveryNoteId);

      for (const [columnId, links] of [
        ["productionOrders", getProductionOrderLinks(productionOrderIds)],
        ["deliveryNotes", getDeliveryNoteLinks(deliveryNoteIds)],
      ] as const) {
        const opened = await workflowExpectLinkedRecords(page, row.getByTestId(columnId), links);
        if (opened) await closePopover(page, opened.trigger);
      }
    }
  }
});

test("the production orders and delivery notes of a sell order line are all reachable", async ({ page, db }) => {
  const sellOrderLines = mockSellOrderLines.filter(
    (line) => line.deletedAt === null && mockSellOrders.find(({ id }) => id === line.sellOrderId)?.deletedAt === null,
  );
  const getDeliveryNoteLines = (lineId: number) =>
    mockDeliveryNoteLines.filter(({ sellOrderLineId }) => sellOrderLineId === lineId);

  const productionLine = sellOrderLines.find(
    (line) =>
      line.partReferenceId !== null &&
      !mockProductionOrders.some(({ sellOrderLineId }) => sellOrderLineId === line.id) &&
      getDeliveryNoteLines(line.id).length === 0,
  )!;
  const deliveryLine = sellOrderLines.find(
    (line) =>
      line.id !== productionLine.id &&
      getDeliveryNoteLines(line.id).length >= 2 &&
      new Set(getDeliveryNoteLines(line.id).map(({ deliveryNoteId }) => deliveryNoteId)).size ===
        getDeliveryNoteLines(line.id).length,
  )!;
  const returnDeliveryNote = mockDeliveryNotes.find(
    ({ id }) => !getDeliveryNoteLines(deliveryLine.id).some(({ deliveryNoteId }) => deliveryNoteId === id),
  )!;
  const returnQuantity = -3;

  const [productionOrderWithQuantity, productionOrderWithoutQuantity, deletedProductionOrder] =
    await insertProductionOrdersOfSellOrderLine(
      db,
      {
        sellOrderLineId: productionLine.id,
        partId: getMockPartReferenceById(productionLine.partReferenceId)!.partId,
      },
      [{ quantity: 5 }, { quantity: null }, { quantity: 9, deleted: true }],
    );
  await db.insert(dbTableDeliveryNoteLine).values({
    deliveryNoteId: returnDeliveryNote.id,
    description: "Devolución",
    quantity: returnQuantity,
    sellOrderLineId: deliveryLine.id,
    vatPercentage: 21,
  });

  await test.step("several production orders open as a list of links with their status and produced quantity", async () => {
    const cell = (await workflowOpenSellOrderLineRow(page, productionLine)).getByTestId("productionOrders");
    await expect(cell.getByTestId(BUTTON_CREATE_PRODUCTION_ORDER_TEST_ID)).toHaveCount(0);
    const { popover } = (await workflowExpectLinkedRecords(
      page,
      cell,
      getProductionOrderLinks([productionOrderWithQuantity.id, productionOrderWithoutQuantity.id]),
    ))!;
    await expect(popover.getByTestId(getButtonLinkProductionOrderTestId(deletedProductionOrder.id))).toHaveCount(0);
    await expectPendingProductionOrderDetails(popover, productionOrderWithQuantity.quantity);

    await popover.getByTestId(getButtonLinkProductionOrderTestId(productionOrderWithQuantity.id)).click();
    await expect(page).toHaveURL(new RegExp(`/production-order/${productionOrderWithQuantity.id}$`));
  });

  await test.step("several delivery notes open as a list of links with their quantity and date, returns included", async () => {
    const cell = (await workflowOpenSellOrderLineRow(page, deliveryLine)).getByTestId("deliveryNotes");
    const deliveryNoteLines = [
      ...getDeliveryNoteLines(deliveryLine.id),
      { deliveryNoteId: returnDeliveryNote.id, quantity: returnQuantity },
    ];
    const { popover } = (await workflowExpectLinkedRecords(
      page,
      cell,
      getDeliveryNoteLinks(deliveryNoteLines.map(({ deliveryNoteId }) => deliveryNoteId)),
    ))!;
    for (const { deliveryNoteId, quantity } of deliveryNoteLines) {
      await expect(popover).toContainText(String(quantity));
      await expect(popover).toContainText(
        formatDate(mockDeliveryNotes.find(({ id }) => id === deliveryNoteId)!.deliveryDate)!,
      );
    }

    await popover.getByTestId(getButtonLinkDeliveryNoteTestId(returnDeliveryNote.id)).click();
    await expect(page).toHaveURL(new RegExp(`/delivery-note/${returnDeliveryNote.id}$`));
  });

  await test.step("users who are not admins see the links too", async () => {
    await setUserMode(page, UserMode.User);
    const productionCell = (await workflowOpenSellOrderLineRow(page, productionLine)).getByTestId("productionOrders");
    await expect(productionCell.getByTestId(POPOVER_TRIGGER_TEST_ID)).toBeVisible();
    const deliveryCell = (await workflowOpenSellOrderLineRow(page, deliveryLine)).getByTestId("deliveryNotes");
    await expect(deliveryCell.getByTestId(POPOVER_TRIGGER_TEST_ID)).toBeVisible();
  });
});

test("the production order cell of a sell order line follows the production orders created and deleted meanwhile", async ({
  page,
}) => {
  const sellOrderLine = mockSellOrderLines.find(
    (line) =>
      line.deletedAt === null &&
      line.partReferenceId !== null &&
      line.pendingQuantity > 0 &&
      mockSellOrders.find(({ id }) => id === line.sellOrderId)?.deletedAt === null &&
      !mockProductionOrders.some(({ sellOrderLineId }) => sellOrderLineId === line.id),
  )!;
  const cell = (await workflowOpenSellOrderLineRow(page, sellOrderLine)).getByTestId("productionOrders");
  const buttonCreate = cell.getByTestId(BUTTON_CREATE_PRODUCTION_ORDER_TEST_ID);
  const buttonOpen = cell.getByTestId(BUTTON_PRODUCTION_ORDER_TEST_ID);
  await expect(buttonCreate).toBeVisible();
  await expect(buttonOpen).toHaveCount(0);

  let productionOrderId: number;
  await inAnotherTab(page, async (anotherPage) => {
    await workflowCreateProductionOrder(anotherPage, { sellOrderLineId: sellOrderLine.id });
    productionOrderId = Number(new URL(anotherPage.url()).pathname.split("/").pop());
  });
  await expect(buttonOpen).toBeVisible();
  await expect(buttonCreate).toHaveCount(0);

  await inAnotherTab(page, async (anotherPage) => {
    await gotoProductionOrdersWithStatuses(anotherPage, [ProductionOrderStatus.Pending]);
    await workflowDeleteProductionOrder(anotherPage, productionOrderId);
  });
  await expect(buttonCreate).toBeVisible();
  await expect(buttonOpen).toHaveCount(0);
});
