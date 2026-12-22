import { expect } from "@playwright/test";
import type { Locator, Page, Route } from "@playwright/test";
import { eq } from "drizzle-orm";

import { AppContextStorage, UserMode } from "@/contexts/app-context";
import { getCoatingById } from "@/db/functions/coating";
import { getDeliveryNoteLinesByDeliveryNoteId } from "@/db/functions/delivery-note-line";
import { dbTableClient, dbTableInvoice } from "@/db/schema";
import { ADMIN_SESSION_COOKIE_NAME } from "@/lib/admin-session";
import {
  BADGE_SELL_ORDER_STATUS_TEST_ID,
  BUTTON_ADD_SELL_ORDER_LINE_TEST_ID,
  BUTTON_CONFIRM_PRINT_TAG_PART_PRODUCTION_TEST_ID,
  BUTTON_DELETE_SELL_ORDER_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_LOGOUT_TEST_ID,
  BUTTON_PRINT_TAG_PART_PRODUCTION_TEST_ID,
  BUTTON_RESTORE_SELL_ORDER_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  COMBOBOX_FILTER_MACHINE_TEST_ID,
  DIALOG_CONTENT_PRINT_TAG_PART_PRODUCTION_TEST_ID,
  DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID,
  DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  EDITABLE_CELL_INPUT_TEST_ID,
  FORM_ADMIN_PASSWORD_TEST_ID,
  FORM_LOGIN_TEST_ID,
  FORM_MACHINE_SELECTION_TEST_ID,
  FORM_SELL_ORDER_TEST_ID,
  PICKER_TREATMENT_HISTORY_PART_TEST_ID,
  POPOVER_CONTENT_TEST_ID,
  SPAN_CURRENT_USER_MODE_TEST_ID,
  BUTTON_FULL_SCREEN_TEST_ID,
  SPAN_SELL_ORDER_LINES_TOTAL_TEST_ID,
  TABLE_DELIVERY_NOTE_LINE_TEST_ID,
  TABLE_DELIVERY_NOTE_TEST_ID,
  TABLE_INVOICE_TEST_ID,
  TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
  TABLE_SELL_ORDER_TEST_ID,
  TABLE_COATING_TEST_ID,
  TABLE_TREATMENT_PENDING_TEST_ID,
  TOOLTIP_PART_REFERENCES_TEST_ID,
} from "@/lib/test-ids";
import { ADMIN_LOGIN_ERROR_CODES, ADMIN_SESSION_AUDIT_PATHS } from "@/logging/audit";
import { LogMessages, LoggerLevels } from "@/logging/types";
import {
  CLIENT_LABEL,
  FILE_LABEL,
  MACHINE_LABEL,
  PART_LABEL,
  PRICE_LABEL,
  REFERENCE_LABEL,
  TOTAL_LABEL,
  ADMIN_ONLY_MESSAGE,
  BACK_LABEL,
} from "@/messages/common";
import {
  DELIVERY_NOTES_LABEL,
  DELIVERY_NOTE_CREATE_TITLE,
  DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE,
} from "@/messages/delivery-note";
import {
  ADMIN_LOGOUT_FAILED_MESSAGE,
  ADMIN_SESSION_ENDED_MESSAGE,
  SERVE_PARTS_LABEL,
  WRONG_PASSWORD_MESSAGE,
  ENTER_PASSWORD_LABEL,
} from "@/messages/home";
import { PART_CREATE_TITLE } from "@/messages/part";
import { ORDER_LABEL } from "@/messages/production-order";
import {
  SELL_ORDER_CREATE_TITLE,
  SELL_ORDER_STATUS_CLIENT_DELETED_LABEL,
  VIEW_SELL_ORDERS_LABEL,
  CLIENT_REFERENCE_LABEL,
} from "@/messages/sell-order";
import { TREATMENT_LABEL } from "@/messages/treatment";
import {
  MOCK_INITIAL_DATE,
  mockCoatings,
  mockDeliveryNoteLines,
  mockDeliveryNotes,
  mockInvoices,
  mockMachines,
  mockPartProduction,
  mockPartReferences,
  mockParts,
  mockProductionOrders,
  mockSellOrders,
} from "@/tests/mock-data";
import { expectAuditLog, expectAuditedRequest } from "@/tests/utils/audit-log";
import { openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { getClearComboboxButton } from "@/tests/utils/components/combobox";
import { InputElementType, assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import { openPartPicker } from "@/tests/utils/components/picker";
import {
  assertTableRowCount,
  findTableRowByText,
  getTableNoDataRow,
  getTableRowByTestId,
  getTableRows,
} from "@/tests/utils/components/table";
import { expectSingleToast } from "@/tests/utils/components/toast";
import { getInvoiceById } from "@/tests/utils/db-readers";
import {
  clientErrorEvent,
  clientLogEvent,
  httpRequestFailedEvent,
  holdRequestAndExpectRejection,
} from "@/tests/utils/errors-log";
import { TestAnnotations, expectErrorsLog, inAnotherTab, setUserMode, test } from "@/tests/utils/fixtures";
import {
  getMockClientById,
  getMockDeliveryNoteById,
  getMockPartReferenceById,
  getMockSellOrderById,
  getMockSellOrderLineById,
} from "@/tests/utils/mock-data-utils";
import { workflowFillCustomDeliveryNoteLine, workflowOpenEditDeliveryNote } from "@/tests/workflows/delivery-note";
import { workflowUnaccountInvoice } from "@/tests/workflows/invoice";
import { getComboboxPrinter } from "@/tests/workflows/printer";
import { TRPC_URL } from "@/trpc/trpc-client";
import { MaintenanceTab } from "@/types";
import { ToastType } from "@/types/toast";

const activeMachines = mockMachines.filter((machine) => machine.deletedAt === null);

// The default base of the server functions of TanStack Start, which the app keeps
const SERVER_FUNCTIONS_URL = "**/_serverFn/**";
// What fetch rejects with in Chromium when the request gets no response, like when the server is unreachable
const FAILED_FETCH_MESSAGE = "Failed to fetch";

async function openLoginDialog(page: Page) {
  await page.goto("/");
  await page.context().clearCookies({ name: AppContextStorage.COOKIE_NAME });
  await page.reload();
  const dialogLogin = page.getByTestId(FORM_LOGIN_TEST_ID);
  await expect(dialogLogin).toBeVisible();
  return dialogLogin;
}

test("login with every user mode", { annotation: TestAnnotations.UserModeNull }, async ({ page, baseURL }) => {
  const spanCurrentUserMode = page.getByTestId(SPAN_CURRENT_USER_MODE_TEST_ID);

  await test.step("a user mode cookie from an older version asks for the user mode again", async () => {
    const dialogLogin = page.getByTestId(FORM_LOGIN_TEST_ID);

    await page.context().addCookies([
      {
        name: AppContextStorage.COOKIE_NAME,
        value: encodeURIComponent(JSON.stringify({ userMode: "Admininistrador", userModeMachineId: "1" })),
        url: baseURL!,
      },
    ]);
    await page.goto("/");

    await expect(dialogLogin).toBeVisible();
    await expect(spanCurrentUserMode).toHaveText("");
    await expect(page.getByTestId(BUTTON_FULL_SCREEN_TEST_ID)).toHaveCount(0);

    await dialogLogin.getByRole("button", { name: UserMode.User }).click();
    await expect(dialogLogin).not.toBeVisible();
    await expect(spanCurrentUserMode).toHaveText(UserMode.User);
    await expect(page.getByRole("link", { name: SERVE_PARTS_LABEL })).toBeVisible();
  });

  await test.step("login as admin", async () => {
    const dialogLogin = await openLoginDialog(page);
    const dialogInputAdminPassword = page.getByTestId(FORM_ADMIN_PASSWORD_TEST_ID);
    await expect(dialogInputAdminPassword).not.toBeVisible();

    await dialogLogin.getByRole("button", { name: UserMode.Admin }).click();

    await expect(dialogLogin).not.toBeVisible();
    await expect(dialogInputAdminPassword).toBeVisible();

    const inputAdminPassword = getFormInputByLabel(dialogInputAdminPassword, ENTER_PASSWORD_LABEL);
    await expect(inputAdminPassword).toBeFocused();

    await dialogInputAdminPassword.getByRole("button", { name: BACK_LABEL }).click();
    await expect(dialogInputAdminPassword).not.toBeVisible();
    await dialogLogin.getByRole("button", { name: UserMode.Admin }).click();

    expect(process.env.ADMIN_PASSWORD).toBeDefined();
    await inputAdminPassword.fill(process.env.ADMIN_PASSWORD!);
    await expect(inputAdminPassword).toHaveValue(process.env.ADMIN_PASSWORD!);

    expectAuditLog({ path: ADMIN_SESSION_AUDIT_PATHS.login, ok: true });
    await dialogInputAdminPassword.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expect(dialogInputAdminPassword).not.toBeVisible();

    await expect(spanCurrentUserMode).toBeVisible();
    await expect(spanCurrentUserMode).toHaveText(UserMode.Admin);
  });

  await test.step("login as user", async () => {
    const dialogLogin = await openLoginDialog(page);
    const buttonUser = dialogLogin.getByRole("button", { name: UserMode.User });

    // The user mode is only saved once the admin session is closed, as the server takes the Administrador from it.
    // The logout is the first POST to the server functions after picking a mode. The error log that follows gets through
    let isLogoutFailed = false;
    const failLogout = async (route: Route) => {
      if (isLogoutFailed || route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      isLogoutFailed = true;
      await route.abort();
    };
    await page.route(SERVER_FUNCTIONS_URL, failLogout);
    expectErrorsLog(clientErrorEvent(FAILED_FETCH_MESSAGE, { userConfig: null }));
    await buttonUser.click();
    await expectSingleToast(page, { title: ADMIN_LOGOUT_FAILED_MESSAGE, type: ToastType.Error });
    await expect(dialogLogin).toBeVisible();
    await page.unroute(SERVER_FUNCTIONS_URL, failLogout);

    // Leaving the Administrador closes its session, once even if the mode is picked again while it closes. The modes
    // picked next have none to close
    expectAuditLog({ path: ADMIN_SESSION_AUDIT_PATHS.logout, ok: true });
    await buttonUser.dblclick();

    await expect(dialogLogin).not.toBeVisible();

    await expect(spanCurrentUserMode).toBeVisible();
    await expect(spanCurrentUserMode).toHaveText(UserMode.User);
    await expect(page.getByTestId(BUTTON_FULL_SCREEN_TEST_ID)).toBeVisible();
  });

  for (const selectedMachine of activeMachines) {
    await test.step(`login as the machine ${selectedMachine.name}`, async () => {
      const dialogLogin = await openLoginDialog(page);

      await dialogLogin.getByRole("button", { name: UserMode.Machine }).click();

      await expect(dialogLogin).not.toBeVisible();

      const dialogMachineSelection = page.getByTestId(FORM_MACHINE_SELECTION_TEST_ID);
      await expect(dialogMachineSelection).toBeVisible();

      await expect(dialogMachineSelection.getByRole("button")).toHaveCount(activeMachines.length);
      await dialogMachineSelection.getByRole("button", { name: selectedMachine.name, exact: true }).click();

      await expect(dialogMachineSelection).not.toBeVisible();

      await expect(spanCurrentUserMode).toBeVisible();
      await expect(spanCurrentUserMode).toHaveText(selectedMachine.name);
    });
  }
});

const adminPaths = [
  "/sell-order",
  "/create-sell-order",
  "/create-production-order",
  "/invoicing",
  "/maintenance",
  "/backoffice",
  "/price-calculator",
  ...mockParts.filter((part) => part.deletedAt === null).map((part) => `/price-calculator/${part.id}`),
];
const machinePaths = ["/production"];
const createDeliveryNotePaths = ["/create-delivery-note"];
const everyUserModePaths = ["/treatment", "/production-history"];
const sellOrderDeliveryNoteLines = mockDeliveryNoteLines.filter((line) => line.sellOrderLineId !== null);
const getSellOrderReference = (sellOrderLineId: number) => {
  const sellOrder = getMockSellOrderById(getMockSellOrderLineById(sellOrderLineId)!.sellOrderId)!;
  return sellOrder.clientReference ?? String(sellOrder.id);
};

// Every user mode opens the Pedido de venta, but only the Administrador changes it or sees its prices
async function assertSellOrderPage(page: Page, sellOrderId: number, userMode: UserMode) {
  const isAdmin = userMode === UserMode.Admin;
  const path = `/sell-order/${sellOrderId}`;
  // The other user modes ignore the search param that opens the creation of a Línea
  await page.goto(isAdmin ? path : `${path}?createSellOrderLine=true`);
  await expect(page, path).toHaveURL((url) => url.pathname === path);

  const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
  const tableSellOrderLine = formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID);
  await assertFormLoaded(formSellOrder);
  await expect(getTableRows(tableSellOrderLine).or(getTableNoDataRow(tableSellOrderLine)).first()).toBeVisible();

  await expect(page.getByRole("link", { name: VIEW_SELL_ORDERS_LABEL, exact: true })).toBeVisible({ visible: isAdmin });
  await expect(page.getByRole("link", { name: SELL_ORDER_CREATE_TITLE, exact: true })).toBeVisible({
    visible: isAdmin,
  });
  await expect(
    formSellOrder.getByTestId(
      new RegExp(`^(${BUTTON_DELETE_SELL_ORDER_TEST_ID}|${BUTTON_RESTORE_SELL_ORDER_TEST_ID})$`),
    ),
  ).toHaveCount(isAdmin ? 1 : 0);
  await expect(getFormInputByLabel(formSellOrder, FILE_LABEL, InputElementType.File)).toHaveCount(isAdmin ? 1 : 0);
  for (const header of [PRICE_LABEL, TOTAL_LABEL]) {
    await expect(tableSellOrderLine.getByRole("columnheader", { name: header, exact: true })).toBeVisible({
      visible: isAdmin,
    });
  }
  await expect(formSellOrder.getByTestId(SPAN_SELL_ORDER_LINES_TOTAL_TEST_ID)).toBeVisible({ visible: isAdmin });
  if (isAdmin) return;

  await expect(getFormInputByLabel(formSellOrder, CLIENT_REFERENCE_LABEL)).not.toBeEditable();
  await expect(formSellOrder.getByTestId(BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID)).toHaveCount(0);
  await expect(formSellOrder.getByTestId(BUTTON_ADD_SELL_ORDER_LINE_TEST_ID)).toHaveCount(0);
  await expect(tableSellOrderLine.getByTestId(EDITABLE_CELL_INPUT_TEST_ID)).toHaveCount(0);
  await expect(
    tableSellOrderLine.getByTestId(new RegExp(`^(${BUTTON_DELETE_TEST_ID}|${BUTTON_RESTORE_TEST_ID})$`)),
  ).toHaveCount(0);
  await expect(page.getByTestId(DIALOG_CREATE_SELL_ORDER_LINE_TEST_ID)).toHaveCount(0);
}

// Only the Administrador opens the Cliente of a row, the other user modes just read its name
async function assertTableClientLinks(table: Locator, getClientId: (rowId: number) => number, isAdmin: boolean) {
  await expect(getTableRows(table).first()).toBeVisible();
  for (const row of await getTableRows(table).all()) {
    const client = getMockClientById(getClientId(Number(await row.getAttribute("data-testid"))))!;
    const linkClient = row.getByRole("link", { name: client.name });
    await expect(row).toContainText(client.name);
    await expect(linkClient).toHaveCount(isAdmin ? 1 : 0);
    if (isAdmin) {
      await expect(linkClient).toHaveAttribute("href", `/client/${client.id}`);
      await expect(linkClient).toHaveAttribute("target", "_blank");
    }
  }
}

// A test for each user mode, as the browser runs out of resources after many page loads in the same page
for (const { userMode, machineId, allowedPaths, blockedPaths } of [
  {
    userMode: UserMode.Admin,
    allowedPaths: [...adminPaths, ...createDeliveryNotePaths, ...everyUserModePaths],
    blockedPaths: machinePaths,
  },
  {
    userMode: UserMode.User,
    allowedPaths: [...createDeliveryNotePaths, ...everyUserModePaths],
    blockedPaths: [...adminPaths, ...machinePaths],
  },
  ...activeMachines.map((machine) => ({
    allowedPaths: [...machinePaths, ...everyUserModePaths],
    blockedPaths: [...adminPaths, ...createDeliveryNotePaths],
    machineId: machine.id,
    userMode: UserMode.Machine,
  })),
]) {
  test(`as ${userMode}${machineId === undefined ? "" : ` ${machineId}`}, only open its own pages`, async ({
    page,
    db,
  }) => {
    await setUserMode(page, userMode, machineId);

    for (const path of blockedPaths) {
      await page.goto(path);
      await expect(page, path).toHaveURL((url) => url.pathname === "/");
    }
    for (const path of allowedPaths) {
      await page.goto(path);
      await expect(page, path).toHaveURL((url) => url.pathname === path);
    }

    // Only the Administrador creates Artículos, in another tab so the form behind the picker keeps its values
    await page.goto("/treatment");

    // The Referencias of a pending Orden de producción without Línea link to their Cliente too
    const rowWithReferences = getTableRows(page.getByTestId(TABLE_TREATMENT_PENDING_TEST_ID))
      .filter({ has: page.getByTestId(TOOLTIP_PART_REFERENCES_TEST_ID) })
      .first();
    await rowWithReferences.getByTestId(TOOLTIP_PART_REFERENCES_TEST_ID).hover();
    const popoverReferences = page.getByTestId(POPOVER_CONTENT_TEST_ID);
    await expect(popoverReferences.getByRole("columnheader", { name: CLIENT_LABEL, exact: true })).toBeVisible();
    const productionOrderId = Number(await rowWithReferences.getAttribute("data-testid"));
    const { partId } = mockProductionOrders.find(({ id }) => id === productionOrderId)!;
    for (const { clientId } of mockPartReferences.filter((partReference) => partReference.partId === partId)) {
      if (clientId === null) continue;
      const client = getMockClientById(clientId)!;
      await expect(popoverReferences).toContainText(client.name);
      const linkClient = popoverReferences.getByRole("link", { name: client.name });
      await expect(linkClient).toHaveCount(userMode === UserMode.Admin ? 1 : 0);
      if (userMode === UserMode.Admin) {
        await expect(linkClient).toHaveAttribute("href", `/client/${client.id}`);
      }
    }

    const { dialogPickerPartContent } = await openPartPicker(
      page,
      page.getByTestId(PICKER_TREATMENT_HISTORY_PART_TEST_ID),
    );
    const linkCreatePart = dialogPickerPartContent.getByRole("link", { name: PART_CREATE_TITLE });
    await expect(linkCreatePart).toBeVisible({ visible: userMode === UserMode.Admin });
    if (userMode === UserMode.Admin) {
      await expect(linkCreatePart).toHaveAttribute("href", "/part?createPart=true");
      await expect(linkCreatePart).toHaveAttribute("target", "_blank");
    }

    for (const sellOrder of mockSellOrders) {
      await assertSellOrderPage(page, sellOrder.id, userMode);
    }
    // Hiding the button is not enough, the file URL must be refused too. The Administrador download is covered in sell-order.test
    if (userMode !== UserMode.Admin) {
      const sellOrderWithFile = mockSellOrders.find((sellOrder) => sellOrder.fileUploadedAt !== null)!;
      const fileUrl = `/api/files/sell-order/${sellOrderWithFile.id}`;
      const fileResponse = await page.goto(fileUrl);
      expect(fileResponse?.status()).toBe(403);
      expectErrorsLog(httpRequestFailedEvent("GET", 403, fileUrl));
    }

    const tableMachineProductionHistory = page.getByTestId(TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID);
    await page.goto("/production-history");
    // The other user modes have no Máquina of their own, so they start on every production
    if (machineId === undefined) {
      await assertTableRowCount(tableMachineProductionHistory, mockPartProduction.length);
      // Only the Administrador opens the Máquina of a row
      for (const row of await getTableRows(tableMachineProductionHistory).all()) {
        const rowId = Number(await row.getAttribute("data-testid"));
        const production = mockPartProduction.find(({ id }) => id === rowId)!;
        const machine = mockMachines.find(({ id }) => id === production.machineId)!;
        const linkMachine = row.getByRole("link", { exact: true, name: machine.name });
        await expect(row).toContainText(machine.name);
        await expect(linkMachine).toHaveCount(userMode === UserMode.Admin ? 1 : 0);
        if (userMode === UserMode.Admin) {
          await expect(linkMachine).toHaveAttribute("href", `/machine/${machine.id}`);
          await expect(linkMachine).toHaveAttribute("target", "_blank");
        }
      }
    } else {
      // A Máquina starts on its own production history, and clears the Máquina filter to see every one
      const machine = activeMachines.find(({ id }) => id === machineId)!;
      const machineProductions = mockPartProduction.filter((production) => production.machineId === machineId);
      await assertTableRowCount(tableMachineProductionHistory, machineProductions.length);
      await expect(tableMachineProductionHistory.getByRole("columnheader", { name: REFERENCE_LABEL })).toBeVisible();
      await expect(tableMachineProductionHistory.getByRole("columnheader", { name: ORDER_LABEL })).toBeVisible();
      await expect(tableMachineProductionHistory.getByRole("columnheader", { name: MACHINE_LABEL })).toBeVisible();

      const printedProduction = machineProductions.find(({ quantity }) => quantity > 0);
      if (printedProduction !== undefined) {
        await getTableRowByTestId(tableMachineProductionHistory, printedProduction.id)
          .getByTestId(BUTTON_PRINT_TAG_PART_PRODUCTION_TEST_ID)
          .click();
        const dialogPrintTag = page.getByTestId(DIALOG_CONTENT_PRINT_TAG_PART_PRODUCTION_TEST_ID);
        await expect(getComboboxPrinter(dialogPrintTag)).toBeVisible();
        await expect(dialogPrintTag.getByTestId(BUTTON_CONFIRM_PRINT_TAG_PART_PRODUCTION_TEST_ID)).toBeEnabled();
        // Only a regular dialog closes on a click outside, an alert dialog does not
        await page.mouse.click(1, 1);
        await expect(dialogPrintTag).toBeHidden();
      }

      for (const production of machineProductions) {
        const rowProduction = getTableRowByTestId(tableMachineProductionHistory, production.id);
        await expect(rowProduction).toContainText(machine.name);
        const productionOrder = mockProductionOrders.find(({ id }) => id === production.productionOrderId)!;
        if (productionOrder.sellOrderLineId === null) {
          // Without a Línea there is no Referencia of a Cliente, so it lists every Referencia of the Artículo
          await expect(rowProduction.getByRole("link", { name: PART_LABEL, exact: true })).toBeVisible();
          await expect(rowProduction.getByTestId(TOOLTIP_PART_REFERENCES_TEST_ID)).toBeVisible({
            visible: mockPartReferences.some((partReference) => partReference.partId === productionOrder.partId),
          });
          // Only the Artículo and the Orden de producción, as there is no Pedido nor Cliente
          await expect(rowProduction.getByRole("link")).toHaveCount(2);
        } else {
          const sellOrderLine = getMockSellOrderLineById(productionOrder.sellOrderLineId)!;
          const sellOrder = getMockSellOrderById(sellOrderLine.sellOrderId)!;
          await expect(
            rowProduction.getByRole("link", {
              name: getMockPartReferenceById(sellOrderLine.partReferenceId)?.reference ?? PART_LABEL,
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            rowProduction.getByRole("link", { name: getSellOrderReference(sellOrderLine.id), exact: true }),
          ).toBeVisible();
          // A Máquina can not open the Cliente, so its name is not a link
          await expect(
            rowProduction.getByText(getMockClientById(sellOrder.clientId)!.name, { exact: true }),
          ).toBeVisible();
          await expect(
            rowProduction.getByRole("link", { name: getMockClientById(sellOrder.clientId)!.name }),
          ).toHaveCount(0);
        }
      }

      await getClearComboboxButton(tableMachineProductionHistory.getByTestId(COMBOBOX_FILTER_MACHINE_TEST_ID)).click();
      await assertTableRowCount(tableMachineProductionHistory, mockPartProduction.length);
    }

    // The pages every user mode opens link to the Pedido de venta
    for (const deliveryNoteId of new Set(sellOrderDeliveryNoteLines.map((line) => line.deliveryNoteId))) {
      await page.goto(`/delivery-note/${deliveryNoteId}`);
      for (const deliveryNoteLine of sellOrderDeliveryNoteLines.filter(
        (line) => line.deliveryNoteId === deliveryNoteId,
      )) {
        const sellOrderReference = getSellOrderReference(deliveryNoteLine.sellOrderLineId!);
        const rowDeliveryNoteLine = getTableRowByTestId(
          page.getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID),
          deliveryNoteLine.id,
        );
        await expect(rowDeliveryNoteLine).toContainText(sellOrderReference);
        await expect(rowDeliveryNoteLine.getByRole("link", { name: sellOrderReference })).toHaveCount(1);
      }
    }

    // Every user mode looks the Albaranes up, but a Máquina cannot create them
    const canCreateDeliveryNotes = userMode !== UserMode.Machine;
    await page.goto("/");
    await expect(page.getByRole("link", { name: TREATMENT_LABEL, exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: DELIVERY_NOTES_LABEL, exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: SERVE_PARTS_LABEL })).toBeVisible({
      visible: canCreateDeliveryNotes,
    });

    await page.goto("/delivery-note");
    for (const deliveryNote of mockDeliveryNotes) {
      await expect(getTableRowByTestId(page.getByTestId(TABLE_DELIVERY_NOTE_TEST_ID), deliveryNote.id)).toBeVisible();
    }
    await expect(page.getByRole("link", { name: DELIVERY_NOTE_CREATE_TITLE })).toBeVisible({
      visible: canCreateDeliveryNotes,
    });
    const isAdmin = userMode === UserMode.Admin;
    await assertTableClientLinks(
      page.getByTestId(TABLE_DELIVERY_NOTE_TEST_ID),
      (id) => getMockDeliveryNoteById(id)!.clientId,
      isAdmin,
    );
    if (isAdmin) {
      await page.goto("/sell-order");
      await assertTableClientLinks(
        page.getByTestId(TABLE_SELL_ORDER_TEST_ID),
        (id) => getMockSellOrderById(id)!.clientId,
        isAdmin,
      );
      await page.goto("/invoicing");
      await assertTableClientLinks(
        page.getByTestId(TABLE_INVOICE_TEST_ID),
        (id) => mockInvoices.find((invoice) => invoice.id === id)!.clientId,
        isAdmin,
      );
    }

    await page.goto("/delivery-note?createDeliveryNote=true");
    await expect(page.getByTestId(DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID)).toBeVisible({
      visible: canCreateDeliveryNotes,
    });

    // Last, as deleting the Cliente changes the pages of its Pedidos de venta
    const clientDeletedSellOrder = mockSellOrders.find((sellOrder) => sellOrder.deletedAt === null)!;
    await db
      .update(dbTableClient)
      .set({ deletedAt: MOCK_INITIAL_DATE })
      .where(eq(dbTableClient.id, clientDeletedSellOrder.clientId));
    await assertSellOrderPage(page, clientDeletedSellOrder.id, userMode);
    await expect(page.getByTestId(BADGE_SELL_ORDER_STATUS_TEST_ID)).toContainText(
      SELL_ORDER_STATUS_CLIENT_DELETED_LABEL,
    );
  });
}

test(
  "only the Administrador session can make admin changes",
  { annotation: TestAnnotations.UserModeNull },
  async ({ page, db, baseURL }) => {
    const accountedInvoice = mockInvoices.find((invoice) => invoice.accounted)!;
    const dialogLogin = page.getByTestId(FORM_LOGIN_TEST_ID);
    const dialogInputAdminPassword = page.getByTestId(FORM_ADMIN_PASSWORD_TEST_ID);
    const inputAdminPassword = getFormInputByLabel(dialogInputAdminPassword, ENTER_PASSWORD_LABEL);

    const getAdminSessionCookie = async () =>
      (await page.context().cookies()).find((cookie) => cookie.name === ADMIN_SESSION_COOKIE_NAME);
    // Replaces the toast of the rejected change, once the page has gone to the login
    const sessionEndedToast = { title: ADMIN_SESSION_ENDED_MESSAGE, type: ToastType.Error };
    // The page only offers the change to the Administrador, so the session changes while its request is on the way
    const assertAdminChangeRejected = async (
      changeSession: () => Promise<void>,
      userConfig: Parameters<typeof clientLogEvent>[2],
      expectedToast: Parameters<typeof workflowUnaccountInvoice>[2] = ADMIN_ONLY_MESSAGE,
    ) => {
      await page.goto("/invoicing");
      await holdRequestAndExpectRejection({
        page,
        procedurePath: "invoice.unaccount",
        send: async () => workflowUnaccountInvoice(page, accountedInvoice.id, expectedToast),
        meanwhile: changeSession,
        code: "FORBIDDEN",
        message: ADMIN_ONLY_MESSAGE,
        serverError: null,
        userConfig,
      });
      expect((await getInvoiceById(accountedInvoice.id))?.accounted).toBe(true);
    };

    await test.step("without a session", async () => {
      await setUserMode(page, UserMode.Admin);
      await assertAdminChangeRejected(async () => page.context().clearCookies(), null);
    });

    await test.step("with the user mode cookie set to Administrador by hand", async () => {
      await setUserMode(page, UserMode.Admin);
      await assertAdminChangeRejected(
        async () => {
          await page.context().clearCookies();
          await page.context().addCookies([AppContextStorage.testCookie(baseURL!, UserMode.Admin)]);
        },
        { userMode: UserMode.Admin },
        sessionEndedToast,
      );

      // The rejection drops that user mode too, so it has to be picked again
      await expect(dialogLogin).toBeVisible();
      await expect(page.getByTestId(SPAN_CURRENT_USER_MODE_TEST_ID)).not.toHaveText(UserMode.Admin);
    });

    await test.step("a session that ended asks for the user mode again", async () => {
      const clearAdminSession = async () => page.context().clearCookies({ name: ADMIN_SESSION_COOKIE_NAME });

      await setUserMode(page, UserMode.Admin);
      await clearAdminSession();
      await page.goto("/");
      await expect(dialogLogin).toBeVisible();

      // While the page stays open, each navigation renews the session, and the one after it ended finds it out
      await setUserMode(page, UserMode.Admin);
      await page.goto("/");
      await expect(page.getByTestId(SPAN_CURRENT_USER_MODE_TEST_ID)).toHaveText(UserMode.Admin);
      const sessionCookie = await getAdminSessionCookie();
      await page.getByRole("link", { name: DELIVERY_NOTES_LABEL, exact: true }).click();
      await expect.poll(async () => (await getAdminSessionCookie())?.expires).toBeGreaterThan(sessionCookie!.expires);
      await clearAdminSession();
      await page.goBack();
      await expectSingleToast(page, sessionEndedToast);
      await expect(dialogLogin).toBeVisible();
      await expect(page.getByTestId(SPAN_CURRENT_USER_MODE_TEST_ID)).not.toHaveText(UserMode.Admin);

      // A change the server rejects for it asks again too, before any navigation
      const coating = mockCoatings.find((mockCoating) => mockCoating.deletedAt === null)!;
      await setUserMode(page, UserMode.Admin);
      await page.goto(`/maintenance?tab=${MaintenanceTab.Coating}`);
      await holdRequestAndExpectRejection({
        page,
        procedurePath: "coating.delete",
        send: async () =>
          openAndConfirmAlertDialog(
            page,
            (await findTableRowByText(page.getByTestId(TABLE_COATING_TEST_ID), coating.name)).getByTestId(
              BUTTON_DELETE_TEST_ID,
            ),
            DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
          ),
        meanwhile: clearAdminSession,
        code: "FORBIDDEN",
        message: ADMIN_ONLY_MESSAGE,
        serverError: null,
        userConfig: { userMode: UserMode.Admin },
      });
      await expectSingleToast(page, sessionEndedToast);
      await expect(dialogLogin).toBeVisible();
      expect((await getCoatingById(coating.id))?.deletedAt).toBeNull();

      // And when the rejection has a message of its own, from a mutation that is not admin-only
      const deliveryNote = mockDeliveryNotes.find((mockDeliveryNote) => mockDeliveryNote.invoiceId === null)!;
      const deliveryNoteLinesCount = (await getDeliveryNoteLinesByDeliveryNoteId(deliveryNote.id)).length;
      await setUserMode(page, UserMode.Admin);
      await workflowOpenEditDeliveryNote(page, deliveryNote.id);
      const buttonSubmitLine = await workflowFillCustomDeliveryNoteLine(page, {
        description: "Portes",
        quantity: 1,
        unitPrice: "5",
      });
      await holdRequestAndExpectRejection({
        page,
        procedurePath: "deliveryNoteLine.create",
        send: async () => buttonSubmitLine.click(),
        meanwhile: clearAdminSession,
        code: "FORBIDDEN",
        message: DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE,
        userConfig: { userMode: UserMode.Admin },
      });
      await expectSingleToast(page, sessionEndedToast);
      await expect(dialogLogin).toBeVisible();
      expect(await getDeliveryNoteLinesByDeliveryNoteId(deliveryNote.id)).toHaveLength(deliveryNoteLinesCount);
    });

    await test.step("leaving the Administrador while a session check is on the way closes the session", async () => {
      // The check is the only server function whose answer renews the session. Answered after the logout, it would
      // bring the session back, so it is held until the logout is answered, or for a while if the logout waits for it
      const LOGOUT_WAIT_MS = 1000;
      let releaseCheck!: () => void;
      const checkReleased = new Promise<void>((resolve) => {
        releaseCheck = resolve;
      });
      let isCheckHeld = false;
      let isCheckAnswered = false;
      const holdCheck = async (route: Route) => {
        if (route.request().method() !== "GET") {
          await route.fallback();
          return;
        }
        // Chromium adds Sec-Fetch-Site after the route sees the request, and the CSRF check of the server functions needs it
        const response = await route.fetch({
          headers: { ...(await route.request().allHeaders()), "sec-fetch-site": "same-origin" },
        });
        const isCheck = response
          .headersArray()
          .some(({ name, value }) => name.toLowerCase() === "set-cookie" && value.includes(ADMIN_SESSION_COOKIE_NAME));
        if (isCheck) {
          isCheckHeld = true;
          await checkReleased;
        }
        await route.fulfill({ response });
        isCheckAnswered ||= isCheck;
      };

      await setUserMode(page, UserMode.Admin);
      await page.goto("/");
      await expect(page.getByTestId(SPAN_CURRENT_USER_MODE_TEST_ID)).toHaveText(UserMode.Admin);
      await page.route(SERVER_FUNCTIONS_URL, holdCheck);
      await page.getByRole("link", { name: DELIVERY_NOTES_LABEL, exact: true }).click();
      await expect.poll(() => isCheckHeld).toBe(true);
      expectAuditLog({ path: ADMIN_SESSION_AUDIT_PATHS.logout, ok: true });
      // The logout is the only server function the page posts without data
      const logoutAnswered = page.waitForResponse(
        (response) => response.request().method() === "POST" && response.request().postData() === null,
      );
      await page.getByTestId(BUTTON_LOGOUT_TEST_ID).click();
      await Promise.race([logoutAnswered, new Promise((resolve) => setTimeout(resolve, LOGOUT_WAIT_MS))]);
      releaseCheck();
      await expect.poll(() => isCheckAnswered).toBe(true);
      await expect(dialogLogin).toBeVisible();
      await page.unroute(SERVER_FUNCTIONS_URL, holdCheck);
      expect(await getAdminSessionCookie()).toBeUndefined();
    });

    await test.step("with a wrong password", async () => {
      await dialogLogin.getByRole("button", { name: UserMode.Admin }).click();
      await inputAdminPassword.fill(`${process.env.ADMIN_PASSWORD}-incorrecta`);
      expectAuditLog({
        path: ADMIN_SESSION_AUDIT_PATHS.login,
        ok: false,
        errorCode: ADMIN_LOGIN_ERROR_CODES.wrongPassword,
      });
      await dialogInputAdminPassword.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expectSingleToast(page, { title: WRONG_PASSWORD_MESSAGE, type: ToastType.Error });
      expectErrorsLog(clientLogEvent(LoggerLevels.emerg, LogMessages.wrongUserModePassword, {}));
      await expect(dialogInputAdminPassword).toBeVisible();
      expect(await getAdminSessionCookie()).toBeUndefined();
    });

    await test.step("with the right password", async () => {
      await inputAdminPassword.fill(process.env.ADMIN_PASSWORD!);
      expectAuditLog({ path: ADMIN_SESSION_AUDIT_PATHS.login, ok: true });
      await dialogInputAdminPassword.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogInputAdminPassword).not.toBeVisible();
      await expect(page.getByTestId(SPAN_CURRENT_USER_MODE_TEST_ID)).toHaveText(UserMode.Admin);

      // The page script cannot read the session, so it cannot be copied to another browser by a script
      const sessionCookie = await getAdminSessionCookie();
      expect(sessionCookie?.httpOnly).toBe(true);
      await page.goto("/invoicing");
      expect((await getAdminSessionCookie())?.expires).toBeGreaterThan(sessionCookie!.expires);
      await workflowUnaccountInvoice(page, accountedInvoice.id);
      expect((await getInvoiceById(accountedInvoice.id))?.accounted).toBe(false);
    });

    await test.step("a request from another page of the same host is rejected even with the session", async () => {
      await db.update(dbTableInvoice).set({ accounted: true }).where(eq(dbTableInvoice.id, accountedInvoice.id));

      // No page of the app sends a request from another site of the host, so it is sent from outside the page, with the
      // session cookie and the header a browser would add
      const unaccountInvoiceFrom = async (fetchSite: string) =>
        page.request.post(`${TRPC_URL}/invoice.unaccount`, {
          data: { id: accountedInvoice.id },
          headers: { "Sec-Fetch-Site": fetchSite },
        });

      const sameSiteResponse = await unaccountInvoiceFrom("same-site");
      expect(sameSiteResponse.status()).toBe(403);
      expect(await sameSiteResponse.text()).toBe("Forbidden");
      expect((await getInvoiceById(accountedInvoice.id))?.accounted).toBe(true);

      const sameOriginResponse = await expectAuditedRequest(
        { path: "invoice.unaccount", ok: true, isAdmin: true, input: { id: accountedInvoice.id } },
        async () => unaccountInvoiceFrom("same-origin"),
      );
      expect(sameOriginResponse.status()).toBe(200);
      expect((await getInvoiceById(accountedInvoice.id))?.accounted).toBe(false);
    });

    await test.step("logging out in another tab closes the session", async () => {
      await db.update(dbTableInvoice).set({ accounted: true }).where(eq(dbTableInvoice.id, accountedInvoice.id));

      await assertAdminChangeRejected(
        async () =>
          inAnotherTab(page, async (anotherPage) => {
            await anotherPage.goto("/");
            expectAuditLog({ path: ADMIN_SESSION_AUDIT_PATHS.logout, ok: true });
            await anotherPage.getByTestId(BUTTON_LOGOUT_TEST_ID).click();
            await expect(anotherPage.getByTestId(FORM_LOGIN_TEST_ID)).toBeVisible();
            await expect.poll(getAdminSessionCookie).toBeUndefined();
          }),
        {},
      );
    });
  },
);
