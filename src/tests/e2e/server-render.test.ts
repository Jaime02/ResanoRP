import { expect, type Page } from "@playwright/test";
import { eq, isNull } from "drizzle-orm";

import {
  dbTableDeliveryNote,
  dbTableInvoice,
  dbTablePart,
  dbTableSellOrder,
  dbTableTreatmentReception,
} from "@/db/schema";
import { PRELOAD_TIMEOUT_MS } from "@/lib/preload-live-queries";
import {
  BUTTON_DELETE_TEST_ID,
  COMBOBOX_ASSIGN_MACHINE_TEST_ID,
  COMBOBOX_FILTER_CLIENT_TEST_ID,
  TABLE_CLIENT_TEST_ID,
  TABLE_COATING_TEST_ID,
  TABLE_DELIVERY_NOTE_TEST_ID,
  TABLE_INVOICE_TEST_ID,
  TABLE_PART_TEST_ID,
  TABLE_DELIVERY_METHOD_TEST_ID,
  TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID,
  TABLE_MACHINE_TEST_ID,
  TABLE_MATERIAL_TEST_ID,
  TABLE_PAYMENT_METHOD_TEST_ID,
  TABLE_PENDING_PART_PRICE_TEST_ID,
  TABLE_PRINTER_TEST_ID,
  TABLE_PRODUCTION_ORDER_TEST_ID,
  TABLE_RAW_MATERIAL_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
  TABLE_SELL_ORDER_TEST_ID,
  SECTION_TREATMENT_HISTORY_TEST_ID,
  SECTION_TREATMENT_OUT_TEST_ID,
  TABLE_TREATMENT_PENDING_TEST_ID,
  getButtonSortTestId,
  getTableTreatmentBatchTestId,
} from "@/lib/test-ids";
import { BLUEPRINTS_TITLE } from "@/messages/blueprint";
import { PARTS_LABEL } from "@/messages/common";
import { DELIVERY_NOTES_LABEL } from "@/messages/delivery-note";
import { NO_PARTS_IN_TREATMENT_MESSAGE } from "@/messages/treatment";
import { mockClients, mockParts, mockSellOrderLines } from "@/tests/mock-data";
import { selectComboboxOption } from "@/tests/utils/components/combobox";
import {
  assertTableRowCount,
  getTableNoDataRow,
  getTableRows,
  getTableSkeletonRows,
} from "@/tests/utils/components/table";
import { SERVER_FUNCTIONS_URL, expectFailedRequests, test } from "@/tests/utils/fixtures";
import { getMockActivePartSetsOfPart } from "@/tests/utils/mock-data-utils";
import { holdSyncStream } from "@/tests/utils/powersync";
import { workflowDeletePart } from "@/tests/workflows/part";
import { getMockTreatmentBatches } from "@/tests/workflows/treatment";
import { MaintenanceTab } from "@/types";

const MAINTENANCE_TABLE_TEST_IDS = {
  [MaintenanceTab.Client]: TABLE_CLIENT_TEST_ID,
  [MaintenanceTab.DeliveryMethod]: TABLE_DELIVERY_METHOD_TEST_ID,
  [MaintenanceTab.PaymentMethod]: TABLE_PAYMENT_METHOD_TEST_ID,
  [MaintenanceTab.Machine]: TABLE_MACHINE_TEST_ID,
  [MaintenanceTab.Coating]: TABLE_COATING_TEST_ID,
  [MaintenanceTab.Material]: TABLE_MATERIAL_TEST_ID,
  [MaintenanceTab.RawMaterial]: TABLE_RAW_MATERIAL_TEST_ID,
  [MaintenanceTab.Printer]: TABLE_PRINTER_TEST_ID,
};

// A loader whose query differs from the one its hook builds leaves the server render with the skeleton rows
test("the tables of the pages with a loader arrive from the server with their rows", async ({
  page,
  browser,
  baseURL,
  db,
}) => {
  await using context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  const serverPage = await context.newPage();

  for (const [path, tableTestId] of [
    ["/price-calculator", TABLE_PENDING_PART_PRICE_TEST_ID],
    ["/production-history", TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID],
    ["/production-order", TABLE_PRODUCTION_ORDER_TEST_ID],
    ["/treatment", TABLE_TREATMENT_PENDING_TEST_ID],
    ...Object.entries(MAINTENANCE_TABLE_TEST_IDS).map(([tab, testId]) => [`/maintenance?tab=${tab}`, testId]),
  ]) {
    await test.step(path, async () => {
      await serverPage.goto(path);
      const table = serverPage.getByTestId(tableTestId);
      await expect(table).toBeVisible();
      await expect(getTableSkeletonRows(table)).toHaveCount(0);
      // A virtualized table that measured no viewport would show neither
      await expect(getTableRows(table).or(getTableNoDataRow(table)).first()).toBeVisible();
    });
  }

  await test.step("the resizable panels arrive with their final widths", async () => {
    const getPanelHeading = (target: Page) => target.getByRole("heading", { name: BLUEPRINTS_TITLE });
    for (const path of ["/production-order", "/treatment"]) {
      await page.goto(path);
      await serverPage.goto(path);
      const hydrated = (await getPanelHeading(page).boundingBox())!;
      const server = (await getPanelHeading(serverPage).boundingBox())!;
      expect(server.x).toBeCloseTo(hydrated.x, 0);
      expect(server.width).toBeCloseTo(hydrated.width, 0);
    }
  });

  await test.step("the production orders of the server can be assigned, not deleted", async () => {
    await serverPage.goto("/production-order");
    const table = serverPage.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID);
    await expect(table.getByTestId(COMBOBOX_ASSIGN_MACHINE_TEST_ID).first()).toBeVisible();
    await expect(table.getByTestId(BUTTON_DELETE_TEST_ID)).toHaveCount(0);
  });

  await test.step("the lines of a sell order arrive with their status", async () => {
    await serverPage.goto(`/sell-order/${mockSellOrderLines[0].sellOrderId}`);
    const table = serverPage.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID);
    await expect(getTableRows(table).first().getByTestId("status")).not.toBeEmpty();
  });

  const batchOut = getMockTreatmentBatches().find(({ isReceived }) => !isReceived)!;
  const batchOutTestId = getTableTreatmentBatchTestId(batchOut.sentAt.getTime());
  const sectionOut = serverPage.getByTestId(SECTION_TREATMENT_OUT_TEST_ID);
  const sectionHistory = serverPage.getByTestId(SECTION_TREATMENT_HISTORY_TEST_ID);

  await test.step("the batches still out and the history of today arrive with the treatment page", async () => {
    await serverPage.goto("/treatment");
    await expect(getTableRows(sectionOut.getByTestId(batchOutTestId)).first()).toBeVisible();
    // Without the server's day it would ask for a day, and without its rows it would show a spinner
    await expect(sectionHistory).toContainText(NO_PARTS_IN_TREATMENT_MESSAGE);
  });

  await test.step("a batch that came back today arrives in the history of the server's day", async () => {
    await db.insert(dbTableTreatmentReception).values(
      batchOut.treatmentShipments
        .filter(({ pendingQuantity }) => pendingQuantity > 0)
        .map((shipment) => ({
          quantity: shipment.pendingQuantity,
          receivedAt: new Date(),
          treatmentShipmentId: shipment.id,
        })),
    );
    await serverPage.goto("/treatment");
    await expect(getTableRows(sectionHistory.getByTestId(batchOutTestId))).toHaveCount(
      batchOut.treatmentShipments.length,
    );
    await expect(sectionOut.getByTestId(batchOutTestId)).toHaveCount(0);
  });
});

test("the lists count their rows before PowerSync brings their table, and follow the changes once it has", async ({
  page,
  db,
}) => {
  const releaseSync = await holdSyncStream(page);
  const deliveryNoteCount = await db.$count(dbTableDeliveryNote);
  const activePartCount = await db.$count(dbTablePart, isNull(dbTablePart.deletedAt));

  for (const [path, tableTestId, rowCount] of [
    ["/sell-order", TABLE_SELL_ORDER_TEST_ID, await db.$count(dbTableSellOrder)],
    ["/delivery-note", TABLE_DELIVERY_NOTE_TEST_ID, deliveryNoteCount],
    ["/create-delivery-note", TABLE_DELIVERY_NOTE_TEST_ID, deliveryNoteCount],
    ["/invoicing", TABLE_INVOICE_TEST_ID, await db.$count(dbTableInvoice)],
    ["/part", TABLE_PART_TEST_ID, activePartCount],
  ] as const) {
    await test.step(path, async () => {
      await page.goto(path);
      await assertTableRowCount(page.getByTestId(tableTestId), rowCount);
    });
  }

  // Its table state is not in the URL, so the loader does not count again and only the filter of the count tells
  await test.step("a filter does not keep the count of every Albarán", async () => {
    const client = mockClients.find(({ deletedAt }) => deletedAt === null)!;
    const clientDeliveryNoteCount = await db.$count(dbTableDeliveryNote, eq(dbTableDeliveryNote.clientId, client.id));
    expect(clientDeliveryNoteCount).toBeLessThan(deliveryNoteCount);

    await page.goto("/create-delivery-note");
    const tableDeliveryNotes = page.getByTestId(TABLE_DELIVERY_NOTE_TEST_ID);
    await assertTableRowCount(tableDeliveryNotes, deliveryNoteCount);
    await selectComboboxOption(
      page,
      tableDeliveryNotes.getByTestId(COMBOBOX_FILTER_CLIENT_TEST_ID),
      client.name,
      String(client.id),
    );
    await assertTableRowCount(tableDeliveryNotes, clientDeliveryNoteCount);
  });

  await test.step("the count follows a deleted Artículo once PowerSync has the table", async () => {
    await page.goto("/part");
    await assertTableRowCount(page.getByTestId(TABLE_PART_TEST_ID), activePartCount);
    releaseSync();
    const part = mockParts.find(
      ({ id, deletedAt }) => deletedAt === null && getMockActivePartSetsOfPart(id).length === 0,
    )!;
    await workflowDeletePart(page, part.id, undefined, { isPageOpen: true });
    await assertTableRowCount(page.getByTestId(TABLE_PART_TEST_ID), activePartCount - 1);
  });
});

// Only the count of a list is asked for while its loader runs, and the page does without it
test("a list opens while the server does not answer", async ({ page }) => {
  expectFailedRequests();
  await holdSyncStream(page);
  await page.goto("/");

  await test.step("with requests that fail", async () => {
    await page.route(SERVER_FUNCTIONS_URL, async (route) => route.abort());
    await page.getByRole("link", { name: PARTS_LABEL, exact: true }).click();
    await expect(page.getByTestId(TABLE_PART_TEST_ID)).toBeVisible();
  });

  await test.step("with requests that never get a response", async () => {
    await page.goBack();
    await page.unroute(SERVER_FUNCTIONS_URL);
    await page.route(SERVER_FUNCTIONS_URL, () => undefined);
    await page.getByRole("link", { name: DELIVERY_NOTES_LABEL, exact: true }).click();
    await expect(page.getByTestId(TABLE_DELIVERY_NOTE_TEST_ID)).toBeVisible({ timeout: 2 * PRELOAD_TIMEOUT_MS });
  });

  await test.step("a sort does not wait for the count again", async () => {
    await page.goto("/sell-order");
    const tableSellOrders = page.getByTestId(TABLE_SELL_ORDER_TEST_ID);
    await expect(getTableRows(tableSellOrders).first()).toBeVisible();
    await tableSellOrders.getByTestId(getButtonSortTestId("receptionDate")).click();
    await expect(getTableSkeletonRows(tableSellOrders).first()).toBeVisible({ timeout: PRELOAD_TIMEOUT_MS / 2 });
  });
});
