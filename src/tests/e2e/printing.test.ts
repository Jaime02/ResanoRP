import fs from "node:fs";

import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";

import { UserMode } from "@/contexts/app-context";
import type { TDatabase } from "@/db";
import { dbTablePrinter } from "@/db/schema";
import { PRINT_JOB_OWNER } from "@/files/printer/common";
import { GHOSTSCRIPT_KEPT_RUNNING_STEP } from "@/files/printer/ghostscript";
import {
  CUPS_GRAY_COLOR_SPACE,
  IPP_PATH,
  IPP_PORT,
  PWG_RASTER_MIME_TYPE,
  RASTER_BITS_PER_COLOR,
  RASTER_DPI,
} from "@/files/printer/ipp";
import { INTERMEC_IMAGE_NAME, LABEL_DPI } from "@/files/printer/label";
import { PartTagSource } from "@/lib/part-tag";
import {
  BUTTON_DOWNLOAD_DELIVERY_NOTE_TEST_ID,
  BUTTON_PRINT_BLUEPRINT_ONCE_TEST_ID,
  BUTTON_PRINT_BLUEPRINT_TEST_ID,
  BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID,
  BUTTON_PRINT_DELIVERY_NOTE_TEST_ID,
  BUTTON_PRINT_DELIVERY_NOTE_TWICE_TEST_ID,
  BUTTON_PRINT_DELIVERY_NOTE_WITH_PRICES_TEST_ID,
  BUTTON_PRINT_DELIVERY_NOTE_WITHOUT_PRICES_TEST_ID,
  BUTTON_PRINT_INVOICE_ONCE_TEST_ID,
  BUTTON_PRINT_INVOICE_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_ONCE_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_WITH_CHECKBOXES_TEST_ID,
  BUTTON_PRINT_SELL_ORDER_FILE_TEST_ID,
  BUTTON_PRINT_TAG_TEST_ID,
  BUTTON_SELL_ORDER_FILE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  COMBOBOX_LIST_TEST_ID,
  DIALOG_PRINT_BLUEPRINT_CONTENT_TEST_ID,
  DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID,
  DIALOG_PRINT_INVOICE_CONTENT_TEST_ID,
  DIALOG_PRINT_PENDING_SELL_ORDERS_CONTENT_TEST_ID,
  DIALOG_TAG_PRINT_CONTENT_TEST_ID,
  FORM_PART_TEST_ID,
  TABLE_DELIVERY_NOTE_LINE_TEST_ID,
  TABLE_INVOICE_TEST_ID,
  TABLE_SELL_ORDER_TEST_ID,
  getCardBlueprintTestId,
} from "@/lib/test-ids";
import { debugLogFilePath } from "@/logging/logger";
import { LoggerLevels, LogMessages } from "@/logging/types";
import { PRICE_LABEL } from "@/messages/common";
import { BROWSER_PRINTER_LABEL, PRINTER_UNREACHABLE_MESSAGE, SENT_TO_PRINTER_MESSAGE } from "@/messages/printer";
import { SELL_ORDER_REFERENCE_NOTES_LABEL } from "@/messages/sell-order";
import {
  mockBlueprints,
  mockClients,
  mockConfigurations,
  mockDeliveryNotes,
  mockInvoices,
  mockParts,
  mockSellOrders,
} from "@/tests/mock-data";
import { assertComboboxOptionsCount, closeCombobox, openCombobox } from "@/tests/utils/components/combobox";
import { getTableRowByTestId } from "@/tests/utils/components/table";
import { expectSingleSuccessToast, expectSingleToast } from "@/tests/utils/components/toast";
import { httpRequestFailedEvent, rejectedMutationEvents } from "@/tests/utils/errors-log";
import { expectErrorsLog, inAnotherTab, test } from "@/tests/utils/fixtures";
import {
  getMockDeliveryNoteLines,
  getMockPendingSellOrderLines,
  getMockSellOrderById,
  getMockSellOrderLineById,
} from "@/tests/utils/mock-data-utils";
import {
  clearPrintJobs,
  MOCK_OFFLINE_PRINTER_HOST,
  MOCK_PRINTER_HOST,
  getMockPrinterShareCredentials,
  MOCK_LABELS_SHARE_NAME,
  MOCK_LASER_SHARE_NAME,
  MOCK_PRINTER_SHARE_HOST,
  MOCK_REJECTING_PRINTER_HOST,
  parseBrotherJobSettings,
  parseIntermecDirectProtocolJob,
  parseTsplJob,
  readPrintJobs,
  readRawJobs,
  readShareJobs,
} from "@/tests/utils/mock-printer";
import type { TPrintJob } from "@/tests/utils/mock-printer";
import { readPdfPagesTexts } from "@/tests/utils/pdf";
import { holdRequestWhile } from "@/tests/utils/trpc";
import { workflowOpenCreateDeliveryNoteForClient } from "@/tests/workflows/delivery-note";
import {
  assertSelectedPrinter,
  expectPrintedByBrowser,
  getComboboxPrinter,
  MAINTENANCE_PRINTER_URL,
  workflowCreatePrinter,
  workflowDeletePrinter,
  workflowEditPrinter,
  workflowSelectPrinter,
} from "@/tests/workflows/printer";
import { workflowOpenSellOrderFile } from "@/tests/workflows/sell-order";
import { expectNoTagFile, getTagNamePrefix } from "@/tests/workflows/tag";
import { PartTab } from "@/types";
import { PrinterKind } from "@/types/printer";

// Sorted by name, so the first one, the default of the dialogs, is the one that prints
const PRINTERS = {
  accepting: { address: MOCK_PRINTER_HOST, name: "Almacén" },
  offline: { address: MOCK_OFFLINE_PRINTER_HOST, name: "Oficina" },
  rejecting: { address: MOCK_REJECTING_PRINTER_HOST, name: "Taller" },
};

// In points. Chromium rounds the size of the pages it prints, so a page only has to be close to it
const A4_SIZE_IN_POINTS = [595, 842] as const;
const POINTS_PER_INCH = 72;
// The page size of the raster header is in whole points, so the raster may differ from it by less than one
const PIXELS_PER_POINT = RASTER_DPI / POINTS_PER_INCH;
const MILLIMETERS_PER_INCH = 25.4;
const BITS_PER_BYTE = 8;
const TAG_RENDER_TIMEOUT_MS = 30_000;

const toDots = (millimeters: number) => Math.round((millimeters / MILLIMETERS_PER_INCH) * LABEL_DPI);
const PAGE_SIZE_TOLERANCE_IN_POINTS = 2;

const deliveryNote = mockDeliveryNotes[0];
const invoice = mockInvoices[0];
const sellOrderWithFile = mockSellOrders.find(
  (sellOrder) => sellOrder.deletedAt === null && sellOrder.fileUploadedAt !== null,
)!;

async function createPrinters(page: Page) {
  await page.goto(MAINTENANCE_PRINTER_URL);
  for (const printer of Object.values(PRINTERS)) {
    await workflowCreatePrinter(page, printer);
  }
}

async function getPrinterId(db: TDatabase, name: string) {
  return (await db.select().from(dbTablePrinter).where(eq(dbTablePrinter.name, name))).at(0)!.id;
}

// An admin chooses whether to print with prices, a user (null) prints without them straight away
async function workflowOpenPrintDeliveryNote(
  page: Page,
  adminChoice:
    | typeof BUTTON_PRINT_DELIVERY_NOTE_WITH_PRICES_TEST_ID
    | typeof BUTTON_PRINT_DELIVERY_NOTE_WITHOUT_PRICES_TEST_ID
    | null = BUTTON_PRINT_DELIVERY_NOTE_WITHOUT_PRICES_TEST_ID,
) {
  await page.goto(`/delivery-note/${deliveryNote.id}`);
  await page.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_TEST_ID).click();
  if (adminChoice !== null) {
    await page.getByTestId(adminChoice).click();
  }
  const dialog = page.getByTestId(DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID);
  await expect(dialog).toBeVisible();
  return dialog;
}

// Waits for the job the printer saved after the given number of jobs, and checks it is the raster the shop's
// printers accept. Every page is rasterized onto their A4 portrait paper, a landscape one turned to fit it
async function expectPrintJob(
  previousJobsCount: number,
  { host, pagesCount }: { host: string; pagesCount?: number },
): Promise<TPrintJob> {
  await expect.poll(() => readPrintJobs().length).toBe(previousJobsCount + 1);
  const job = readPrintJobs().at(-1)!;
  expect(job.host).toBe(host);
  expect(job.attributes).toMatchObject({
    "document-format": PWG_RASTER_MIME_TYPE,
    "printer-uri": `ipp://${host}:${IPP_PORT}${IPP_PATH}`,
    "requesting-user-name": PRINT_JOB_OWNER,
  });
  if (pagesCount === undefined) {
    expect(job.pages.length).toBeGreaterThan(0);
  } else {
    expect(job.pages).toHaveLength(pagesCount);
  }
  for (const page of job.pages) {
    expect(page.bitsPerColor).toBe(RASTER_BITS_PER_COLOR);
    expect(page.colorSpace).toBe(CUPS_GRAY_COLOR_SPACE);
    expect(page.resolution).toEqual([RASTER_DPI, RASTER_DPI]);
    expect(Math.abs(page.width - (page.pageSize[0] * RASTER_DPI) / POINTS_PER_INCH)).toBeLessThan(PIXELS_PER_POINT);
    expect(Math.abs(page.height - (page.pageSize[1] * RASTER_DPI) / POINTS_PER_INCH)).toBeLessThan(PIXELS_PER_POINT);
    expect(Math.abs(page.pageSize[0] - A4_SIZE_IN_POINTS[0])).toBeLessThanOrEqual(PAGE_SIZE_TOLERANCE_IN_POINTS);
    expect(Math.abs(page.pageSize[1] - A4_SIZE_IN_POINTS[1])).toBeLessThanOrEqual(PAGE_SIZE_TOLERANCE_IN_POINTS);
  }
  return job;
}

// The Impresoras whose jobs the server converts with Ghostscript
function getConvertingPrinters() {
  const credentials = getMockPrinterShareCredentials();
  return {
    labelPrinter: {
      ...credentials,
      address: MOCK_PRINTER_SHARE_HOST,
      kind: PrinterKind.IntermecShare,
      labelLengthMm: 107,
      labelWidthMm: 52,
      name: "Etiquetas",
      shareName: MOCK_LABELS_SHARE_NAME,
    },
    laserPrinter: {
      ...credentials,
      address: MOCK_PRINTER_SHARE_HOST,
      kind: PrinterKind.BrotherShare,
      name: "Láser",
      shareName: MOCK_LASER_SHARE_NAME,
    },
    networkLabelPrinter: {
      address: MOCK_PRINTER_HOST,
      kind: PrinterKind.TscRaw,
      labelLengthMm: 70,
      labelWidthMm: 100,
      name: "Tarjetas",
    },
  };
}

function readDebugLog() {
  return fs
    .readFileSync(debugLogFilePath, "utf-8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { message: string; printerId: number; steps: Array<Record<string, unknown>> });
}

async function printOnPrinter(page: Page, buttonPrint: Locator, printerName: string) {
  const previousJobsCount = readPrintJobs().length;
  await buttonPrint.click();
  await expectSingleSuccessToast(page, SENT_TO_PRINTER_MESSAGE(printerName));
  return previousJobsCount;
}

test("print the documents on the Impresoras of the server or with the browser", async ({ page, db }) => {
  clearPrintJobs();

  await test.step("without Impresoras the browser prints the Albarán", async () => {
    const dialog = await workflowOpenPrintDeliveryNote(page);
    await assertSelectedPrinter(dialog, BROWSER_PRINTER_LABEL);
    await openCombobox(getComboboxPrinter(dialog));
    await assertComboboxOptionsCount(page, 1);
    await dialog.getByRole("heading").click();
    await expectPrintedByBrowser(page, dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID));
  });

  await test.step("the Impresoras created meanwhile show up in the open dialog, the first one selected", async () => {
    const dialog = page.getByTestId(DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID);
    await inAnotherTab(page, createPrinters);
    await assertSelectedPrinter(dialog, PRINTERS.accepting.name);
    await openCombobox(getComboboxPrinter(dialog));
    await expect(page.getByTestId(COMBOBOX_LIST_TEST_ID).locator("[role='option']")).toHaveText([
      PRINTERS.accepting.name,
      PRINTERS.offline.name,
      PRINTERS.rejecting.name,
      BROWSER_PRINTER_LABEL,
    ]);
    await dialog.getByRole("heading").click();
  });

  await test.step("the Albarán is sent to the Impresora once or twice, and the dialog waits for it", async () => {
    const dialog = page.getByTestId(DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID);
    const buttonOnce = dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID);
    const buttonTwice = dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_TWICE_TEST_ID);

    let previousJobsCount = readPrintJobs().length;
    await holdRequestWhile({
      page,
      procedurePath: "printer.print",
      send: async () => buttonOnce.click(),
      meanwhile: async () => {
        await expect(buttonOnce).toBeDisabled();
        await expect(buttonTwice).toBeDisabled();
        await expect(getComboboxPrinter(dialog)).toHaveAttribute("data-loading");
      },
    });
    await expectSingleSuccessToast(page, SENT_TO_PRINTER_MESSAGE(PRINTERS.accepting.name));
    await expect(buttonOnce).toBeEnabled();
    const jobOnce = await expectPrintJob(previousJobsCount, { host: PRINTERS.accepting.address });
    expect(readDebugLog()).toContainEqual(
      expect.objectContaining({
        ip: expect.any(String),
        level: LoggerLevels.debug,
        message: LogMessages.printerPrinted,
        printerId: await getPrinterId(db, PRINTERS.accepting.name),
        steps: expect.arrayContaining([expect.objectContaining({ elapsedMs: expect.any(Number) })]),
      }),
    );

    previousJobsCount = await printOnPrinter(page, buttonTwice, PRINTERS.accepting.name);
    await expectPrintJob(previousJobsCount, {
      host: PRINTERS.accepting.address,
      pagesCount: jobOnce.pages.length * 2,
    });
  });

  await test.step("an Impresora that refuses the job or does not answer shows an error and prints nothing", async () => {
    const dialog = page.getByTestId(DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID);
    const previousJobsCount = readPrintJobs().length;
    for (const printer of [PRINTERS.rejecting, PRINTERS.offline]) {
      const message = PRINTER_UNREACHABLE_MESSAGE(printer.name);
      expectErrorsLog(
        {
          elapsedMs: expect.any(Number),
          error: expect.any(Object),
          filePath: expect.any(String),
          level: LoggerLevels.error,
          message: LogMessages.printerPrintFailed,
          pdfBytes: expect.any(Number),
          printer: expect.objectContaining({ address: printer.address, name: printer.name }),
          printerId: await getPrinterId(db, printer.name),
          steps: expect.any(Array),
        },
        ...rejectedMutationEvents({
          code: "INTERNAL_SERVER_ERROR",
          message,
          procedurePath: "printer.print",
          serverError: null,
        }),
      );
      await workflowSelectPrinter(page, dialog, printer.name);
      await dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID).click();
      await expectSingleToast(page, message);
    }
    expect(readPrintJobs()).toHaveLength(previousJobsCount);
  });

  await test.step("the selected Impresora follows its changes in another tab", async () => {
    const dialog = page.getByTestId(DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID);
    await workflowSelectPrinter(page, dialog, PRINTERS.rejecting.name);

    const renamedPrinter = { ...PRINTERS.rejecting, name: "Taller nuevo" };
    await inAnotherTab(page, async (anotherPage) => {
      await anotherPage.goto(MAINTENANCE_PRINTER_URL);
      await workflowEditPrinter(anotherPage, PRINTERS.rejecting.name, renamedPrinter);
    });
    await assertSelectedPrinter(dialog, renamedPrinter.name);

    // A deleted Impresora can no longer be used, so the first one is selected again
    await inAnotherTab(page, async (anotherPage) => {
      await anotherPage.goto(MAINTENANCE_PRINTER_URL);
      await workflowDeletePrinter(anotherPage, renamedPrinter.name);
    });
    await assertSelectedPrinter(dialog, PRINTERS.accepting.name);
  });

  const { labelPrinter, laserPrinter, networkLabelPrinter } = getConvertingPrinters();

  await test.step("an Impresora shared by a Windows computer or a label printer on the network gets the Albarán in its own language", async () => {
    const dialog = page.getByTestId(DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID);
    await inAnotherTab(page, async (anotherPage) => {
      await anotherPage.goto(MAINTENANCE_PRINTER_URL);
      await workflowCreatePrinter(anotherPage, labelPrinter);
      await workflowCreatePrinter(anotherPage, laserPrinter);
      await workflowCreatePrinter(anotherPage, networkLabelPrinter);
    });
    const albaranPagesCount = readPrintJobs().at(0)!.pages.length;

    // Each page becomes a label, an image of the size of its labels at the resolution of the printer head
    await workflowSelectPrinter(page, dialog, labelPrinter.name);
    await dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID).click();
    await expectSingleSuccessToast(page, SENT_TO_PRINTER_MESSAGE(labelPrinter.name));
    await expect.poll(() => readShareJobs().length).toBe(1);
    const labelJob = readShareJobs()[0];
    expect(labelJob.shareName).toBe(MOCK_LABELS_SHARE_NAME);
    expect(parseIntermecDirectProtocolJob(labelJob.data)).toEqual(
      Array.from({ length: albaranPagesCount }, () => ({
        dpi: LABEL_DPI,
        height: toDots(labelPrinter.labelLengthMm),
        imageName: INTERMEC_IMAGE_NAME,
        width: toDots(labelPrinter.labelWidthMm),
      })),
    );

    await workflowSelectPrinter(page, dialog, laserPrinter.name);
    await dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID).click();
    await expectSingleSuccessToast(page, SENT_TO_PRINTER_MESSAGE(laserPrinter.name));
    await expect.poll(() => readShareJobs().length).toBe(2);
    const laserJob = readShareJobs()[1];
    expect(laserJob.shareName).toBe(MOCK_LASER_SHARE_NAME);
    expect(parseBrotherJobSettings(laserJob.data)).toMatchObject({ ORIENTATION: "PORTRAIT", PAPER: "A4" });

    // A label printer on the network gets the same labels as TSPL bitmaps on its raw port
    await workflowSelectPrinter(page, dialog, networkLabelPrinter.name);
    await dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID).click();
    await expectSingleSuccessToast(page, SENT_TO_PRINTER_MESSAGE(networkLabelPrinter.name));
    await expect.poll(() => readRawJobs().length).toBe(1);
    expect(parseTsplJob(readRawJobs()[0])).toEqual(
      Array.from({ length: albaranPagesCount }, () => ({
        bytesPerRow: Math.ceil(toDots(networkLabelPrinter.labelWidthMm) / BITS_PER_BYTE),
        height: toDots(networkLabelPrinter.labelLengthMm),
        size: `${networkLabelPrinter.labelWidthMm} mm,${networkLabelPrinter.labelLengthMm} mm`,
      })),
    );
  });

  await test.step("the server keeps converting the jobs on the same Ghostscript, and the Albarán printed again, also from two tabs at once, is the same job", async () => {
    const dialog = page.getByTestId(DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID);
    const [labelJob, laserJob] = readShareJobs();
    const [networkLabelJob] = readRawJobs();
    const debugLogLength = readDebugLog().length;

    // After the jobs of the other printers, so a job gets the Ghostscript as the jobs of other sizes left it
    await inAnotherTab(page, async (anotherPage) => {
      const anotherDialog = await workflowOpenPrintDeliveryNote(anotherPage);
      await workflowSelectPrinter(anotherPage, anotherDialog, labelPrinter.name);
      await workflowSelectPrinter(page, dialog, labelPrinter.name);
      await Promise.all(
        [
          { tab: page, tabDialog: dialog },
          { tab: anotherPage, tabDialog: anotherDialog },
        ].map(async ({ tab, tabDialog }) => {
          await tabDialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID).click();
          await expectSingleSuccessToast(tab, SENT_TO_PRINTER_MESSAGE(labelPrinter.name));
        }),
      );
    });
    await expect.poll(() => readShareJobs().length).toBe(4);
    for (const job of readShareJobs().slice(2)) {
      expect(job.shareName).toBe(MOCK_LABELS_SHARE_NAME);
      expect(job.data).toEqual(labelJob.data);
    }

    for (const { printer, job, readJobs } of [
      { job: laserJob.data, printer: laserPrinter, readJobs: () => readShareJobs().map(({ data }) => data) },
      { job: networkLabelJob, printer: networkLabelPrinter, readJobs: readRawJobs },
    ]) {
      const previousJobsCount = readJobs().length;
      await workflowSelectPrinter(page, dialog, printer.name);
      await dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID).click();
      await expectSingleSuccessToast(page, SENT_TO_PRINTER_MESSAGE(printer.name));
      await expect.poll(() => readJobs().length).toBe(previousJobsCount + 1);
      expect(readJobs().at(-1)).toEqual(job);
    }

    // None of them fell back to a Ghostscript of its own
    const printerIds = await Promise.all(
      [labelPrinter, laserPrinter, networkLabelPrinter].map(async ({ name }) => getPrinterId(db, name)),
    );
    const printed = readDebugLog()
      .slice(debugLogLength)
      .filter(({ message, printerId }) => message === LogMessages.printerPrinted && printerIds.includes(printerId));
    expect(printed).toHaveLength(4);
    for (const { steps } of printed) {
      expect(steps).toContainEqual(expect.objectContaining({ step: GHOSTSCRIPT_KEPT_RUNNING_STEP }));
      expect(steps).not.toContainEqual(expect.objectContaining({ failed: true }));
    }
  });

  await test.step("Otra prints the Albarán with the browser", async () => {
    const dialog = page.getByTestId(DIALOG_PRINT_DELIVERY_NOTE_CONTENT_TEST_ID);
    await workflowSelectPrinter(page, dialog, BROWSER_PRINTER_LABEL);
    await expectPrintedByBrowser(page, dialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID));
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
  });

  await test.step("a Factura is sent to the Impresora", async () => {
    await page.goto("/invoicing");
    await getTableRowByTestId(page.getByTestId(TABLE_INVOICE_TEST_ID), invoice.id)
      .getByTestId(BUTTON_PRINT_INVOICE_TEST_ID)
      .click();
    const dialog = page.getByTestId(DIALOG_PRINT_INVOICE_CONTENT_TEST_ID);
    await expect(dialog).toBeVisible();
    await assertSelectedPrinter(dialog, PRINTERS.accepting.name);
    const previousJobsCount = await printOnPrinter(
      page,
      dialog.getByTestId(BUTTON_PRINT_INVOICE_ONCE_TEST_ID),
      PRINTERS.accepting.name,
    );
    await expectPrintJob(previousJobsCount, { host: PRINTERS.accepting.address });
  });

  await test.step("the pending sell orders, a landscape document, are sent to the Impresora on A4 portrait", async () => {
    const activeClients = mockClients.filter((client) => client.deletedAt === null);
    const pendingLinesByClient = await Promise.all(
      activeClients.map(async (client) => getMockPendingSellOrderLines(client.id)),
    );
    const clientWithPendingLines = activeClients.find((_, index) => pendingLinesByClient[index].length > 0);
    expect(clientWithPendingLines, "Wrong test set up: Some Cliente should have pending lines").toBeDefined();

    await workflowOpenCreateDeliveryNoteForClient(page, clientWithPendingLines!);
    await page.getByTestId(BUTTON_PRINT_PENDING_SELL_ORDERS_TEST_ID).click();
    await page.getByTestId(BUTTON_PRINT_PENDING_SELL_ORDERS_WITH_CHECKBOXES_TEST_ID).click();
    const dialog = page.getByTestId(DIALOG_PRINT_PENDING_SELL_ORDERS_CONTENT_TEST_ID);
    await expect(dialog).toBeVisible();
    const previousJobsCount = await printOnPrinter(
      page,
      dialog.getByTestId(BUTTON_PRINT_PENDING_SELL_ORDERS_ONCE_TEST_ID),
      PRINTERS.accepting.name,
    );
    await expectPrintJob(previousJobsCount, { host: PRINTERS.accepting.address });
  });

  await test.step("the file of a Pedido de venta is sent to the Impresora", async () => {
    await page.goto("/sell-order");
    const dialog = await workflowOpenSellOrderFile(
      page,
      getTableRowByTestId(page.getByTestId(TABLE_SELL_ORDER_TEST_ID), sellOrderWithFile.id).getByTestId(
        BUTTON_SELL_ORDER_FILE_TEST_ID,
      ),
    );
    const previousJobsCount = await printOnPrinter(
      page,
      dialog.getByTestId(BUTTON_PRINT_SELL_ORDER_FILE_TEST_ID),
      PRINTERS.accepting.name,
    );
    await expectPrintJob(previousJobsCount, { host: PRINTERS.accepting.address });
  });

  await test.step("a Plano is sent to the Impresora or printed with the browser", async () => {
    const blueprint = mockBlueprints.find((mockBlueprint) =>
      mockParts.some((part) => part.id === mockBlueprint.partId && part.deletedAt === null),
    )!;
    await page.goto(`/part/${blueprint.partId}?tab=${PartTab.Blueprints}`);
    const cardBlueprint = page.getByTestId(FORM_PART_TEST_ID).getByTestId(getCardBlueprintTestId(blueprint.id));
    const dialogBlueprint = page.getByTestId(DIALOG_PRINT_BLUEPRINT_CONTENT_TEST_ID);
    const buttonPrintOnce = dialogBlueprint.getByTestId(BUTTON_PRINT_BLUEPRINT_ONCE_TEST_ID);
    await expect(getComboboxPrinter(cardBlueprint)).toHaveCount(0);

    await cardBlueprint.getByTestId(BUTTON_PRINT_BLUEPRINT_TEST_ID).click();
    await assertSelectedPrinter(dialogBlueprint, PRINTERS.accepting.name);
    const previousJobsCount = await printOnPrinter(page, buttonPrintOnce, PRINTERS.accepting.name);
    await expect(dialogBlueprint).not.toBeVisible();
    await expectPrintJob(previousJobsCount, { host: PRINTERS.accepting.address });

    await cardBlueprint.getByTestId(BUTTON_PRINT_BLUEPRINT_TEST_ID).click();
    await workflowSelectPrinter(page, dialogBlueprint, BROWSER_PRINTER_LABEL);
    await expectPrintedByBrowser(page, buttonPrintOnce);
    await expect(dialogBlueprint).not.toBeVisible();
  });

  await test.step("an Impresora for tags only prints tags, rendered at the size of its labels", async () => {
    const tagPrinter = {
      address: MOCK_PRINTER_HOST,
      forTags: true,
      kind: PrinterKind.TscRaw,
      labelLengthMm: 70,
      labelWidthMm: 100,
      name: "Etiquetas de pieza",
    };
    await inAnotherTab(page, async (anotherPage) => {
      await anotherPage.goto(MAINTENANCE_PRINTER_URL);
      await workflowCreatePrinter(anotherPage, tagPrinter);
    });

    const dialogDeliveryNote = await workflowOpenPrintDeliveryNote(page);
    await openCombobox(getComboboxPrinter(dialogDeliveryNote));
    await expect(page.getByTestId(COMBOBOX_LIST_TEST_ID).getByText(tagPrinter.name)).toHaveCount(0);
    await closeCombobox(page);
    await page.keyboard.press("Escape");

    const deliveryNoteLine = getMockDeliveryNoteLines(deliveryNote.id)[0];
    await getTableRowByTestId(page.getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID), deliveryNoteLine.id)
      .getByTestId(BUTTON_PRINT_TAG_TEST_ID)
      .click();
    const dialogTag = page.getByTestId(DIALOG_TAG_PRINT_CONTENT_TEST_ID);
    await assertSelectedPrinter(dialogTag, tagPrinter.name);
    const previousRawJobsCount = readRawJobs().length;
    await dialogTag.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    // The tag is rendered when it is printed, so the printer gets it later than a file that was already generated
    await expect.poll(() => readRawJobs().length, { timeout: TAG_RENDER_TIMEOUT_MS }).toBe(previousRawJobsCount + 1);
    await expectSingleSuccessToast(page, SENT_TO_PRINTER_MESSAGE(tagPrinter.name));
    await expect(dialogTag).not.toBeVisible();
    expectNoTagFile(getTagNamePrefix(PartTagSource.DeliveryNoteLine, deliveryNoteLine.id));

    // The tag fills the label exactly, so the printer gets it at its size without scaling it
    expect(parseTsplJob(readRawJobs().at(-1)!)).toEqual([
      {
        bytesPerRow: Math.ceil(toDots(tagPrinter.labelWidthMm) / BITS_PER_BYTE),
        height: toDots(tagPrinter.labelLengthMm),
        size: `${tagPrinter.labelWidthMm} mm,${tagPrinter.labelLengthMm} mm`,
      },
    ]);
  });
});

// The download is the file the preview shows
async function downloadPrintedDeliveryNote(page: Page, dialog: Locator) {
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByTestId(BUTTON_DOWNLOAD_DELIVERY_NOTE_TEST_ID).click();
  const download = await downloadPromise;
  return { texts: await readPdfPagesTexts(await fs.promises.readFile(await download.path())), url: download.url() };
}

test("an Albarán with prices is a file apart, which only the Administrador opens, and a user prints on the Impresoras of an admin", async ({
  page,
  openPage,
}) => {
  const userPage = await openPage({ userMode: UserMode.User });
  const dialog = await workflowOpenPrintDeliveryNote(page, BUTTON_PRINT_DELIVERY_NOTE_WITH_PRICES_TEST_ID);

  await test.step("a user prints the same Albarán meanwhile, without prices", async () => {
    const userDialog = await workflowOpenPrintDeliveryNote(userPage, null);
    const { texts } = await downloadPrintedDeliveryNote(userPage, userDialog);
    expect(texts.join(" ")).not.toContain(PRICE_LABEL);
  });

  const { texts, url } = await downloadPrintedDeliveryNote(page, dialog);
  await test.step("the preview of the Administrador still has the prices", () => {
    expect(texts.join(" ")).toContain(PRICE_LABEL);
  });

  await test.step("the legal name of the Empresa comes right above its address", () => {
    const text = texts.join(" ");
    const [{ address, legalName }] = mockConfigurations;
    expect(text.indexOf(legalName)).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(legalName)).toBeLessThan(text.indexOf(address!));
  });

  await test.step("the Notas of the Pedidos come before the Líneas and the Notas of each Línea come with it", () => {
    const text = texts.join(" ");
    const deliveryNoteLines = getMockDeliveryNoteLines(deliveryNote.id);
    const sellOrderLines = deliveryNoteLines.map((line) => getMockSellOrderLineById(line.sellOrderLineId!)!);
    const sellOrderNotes = [
      ...new Set(
        sellOrderLines.map((line) => getMockSellOrderById(line.sellOrderId)!.notes).filter((notes) => notes !== null),
      ),
    ];
    const lineNotes = sellOrderLines.map((line) => line.notes).filter((notes) => notes !== null);
    expect(sellOrderNotes, "Wrong test set up: The Albarán needs a Pedido with Notas").not.toHaveLength(0);
    expect(lineNotes, "Wrong test set up: The Albarán needs a Línea with Notas").not.toHaveLength(0);

    const firstLineIndex = Math.min(...deliveryNoteLines.map((line) => text.indexOf(line.description)));
    expect(text.indexOf(SELL_ORDER_REFERENCE_NOTES_LABEL)).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(SELL_ORDER_REFERENCE_NOTES_LABEL)).toBeLessThan(firstLineIndex);
    for (const notes of sellOrderNotes) {
      expect(text).toContain(notes);
      expect(text.indexOf(notes)).toBeLessThan(firstLineIndex);
    }
    for (const notes of lineNotes) {
      expect(text).toContain(notes);
    }
  });

  await test.step("a user can not open it", async () => {
    const { pathname, search } = new URL(url);
    const response = await userPage.goto(url);
    expect(response?.status()).toBe(403);
    expectErrorsLog(httpRequestFailedEvent("GET", 403, `${pathname}${search}`));
  });

  await test.step("a user prints an Albarán on an Impresora created by an admin", async () => {
    clearPrintJobs();
    await createPrinters(page);

    const userDialog = await workflowOpenPrintDeliveryNote(userPage, null);
    await assertSelectedPrinter(userDialog, PRINTERS.accepting.name);
    const previousJobsCount = await printOnPrinter(
      userPage,
      userDialog.getByTestId(BUTTON_PRINT_DELIVERY_NOTE_ONCE_TEST_ID),
      PRINTERS.accepting.name,
    );
    await expectPrintJob(previousJobsCount, { host: PRINTERS.accepting.address });
  });
});
