import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { eq } from "drizzle-orm";

import { getClientById } from "@/db/functions/client";
import {
  CLIENT_INVOICE_EMAIL_CONSTRAINT,
  CLIENT_NAME_CONSTRAINT,
  dbTableClient,
  dbTableClientInvoiceEmail,
} from "@/db/schema";
import {
  BADGE_CLIENT_DELETED_TEST_ID,
  BADGE_SELL_ORDER_STATUS_TEST_ID,
  BUTTON_ADD_INVOICE_EMAIL_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_TRIGGER_TEST_ID,
  CARD_TABLE_CLIENT_INVOICE_EMAIL_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  DIALOG_CREATE_CLIENT_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  FORM_CLIENT_TEST_ID,
  FORM_PART_TEST_ID,
  FORM_SELL_ORDER_TEST_ID,
  INPUT_ADD_INVOICE_EMAIL_TEST_ID,
  TABLE_CLIENT_TEST_ID,
  TABLE_DELIVERY_NOTE_TEST_ID,
  TABLE_INVOICE_TEST_ID,
  TABLE_PART_PRICES_TEST_ID,
  TABLE_PART_REFERENCES_TEST_ID,
  TABLE_PART_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
  TABLE_SELL_ORDER_TEST_ID,
  TR_NO_DATA_TEST_ID,
  getInputFilterTestId,
} from "@/lib/test-ids";
import {
  CLIENT_CREATE_TITLE,
  CLIENT_DELETED_MESSAGE,
  CLIENT_RESTORED_MESSAGE,
  SHOW_DELETED_CLIENTS_LABEL,
  VIEW_CLIENTS_LABEL,
  DEFAULT_DELIVERY_METHOD_LABEL,
  DEFAULT_PAYMENT_METHOD_LABEL,
  PHONE_LABEL,
  PRISMA_ACCOUNTING_ACCOUNT_LABEL,
  CLIENT_INVOICE_EMAIL_DELETED_CLIENT_MESSAGE,
  CLIENT_INVOICE_EMAIL_TAKEN_MESSAGE,
  CLIENT_EDITED_MESSAGE,
  CLIENT_INVOICE_EMAIL_CREATED_MESSAGE,
  CLIENT_CREATED_MESSAGE,
  INVOICE_EMAIL_DELETED_MESSAGE,
  CLIENT_PRISMA_ACCOUNT_ERROR_MESSAGE,
  CLIENT_NAME_TAKEN_MESSAGE,
} from "@/messages/client";
import {
  STATUS_DELETED_LABEL,
  ADDRESS_LABEL,
  CITY_LABEL,
  CLIENT_LABEL,
  LEGAL_NAME_LABEL,
  NAME_LABEL,
  POSTAL_CODE_LABEL,
  TAX_ID_LABEL,
} from "@/messages/common";
import { SELL_ORDER_STATUS_CLIENT_DELETED_LABEL } from "@/messages/sell-order";
import { SellOrderStatus } from "@/schemas/sell-order";
import {
  mockClientInvoiceEmails,
  mockClients,
  mockDeliveryMethods,
  mockDeliveryNotes,
  mockInvoices,
  mockPartPrices,
  mockPartReferences,
  mockParts,
  mockPaymentMethods,
  mockSellOrders,
} from "@/tests/mock-data";
import { closeDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import {
  assertComboboxOptionTexts,
  assertComboboxOptionsCount,
  assertComboboxValue,
  clickInComboboxOption,
  fillComboboxFilter,
  getClearComboboxButton,
  openCombobox,
  selectComboboxOption,
} from "@/tests/utils/components/combobox";
import { InputElementType, assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import {
  assertTableRowCount,
  filterByExactText,
  findTableRowByText,
  getTableHeaderCells,
  getTableNoDataRow,
  getTableResizeHandles,
  getTableRowByTestId,
  getTableRows,
} from "@/tests/utils/components/table";
import { expectSingleToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { expectUniqueViolation } from "@/tests/utils/db";
import {
  expectUniqueViolationRejected,
  uniqueColumnsViolation,
  uniqueNameViolation,
  expectRejectedToast,
} from "@/tests/utils/errors-log";
import { TestAnnotations, inAnotherTab, test } from "@/tests/utils/fixtures";
import { getMockPartReferenceById, getMockSellOrderLines } from "@/tests/utils/mock-data-utils";
import { holdRequestWhile } from "@/tests/utils/trpc";
import { workflowAssertClientFormData, workflowDeleteClient } from "@/tests/workflows/client";
import {
  EditButtonVisibility,
  workflowDeletedFilterAndRestore,
  workflowRejectRestoreOfTaken,
} from "@/tests/workflows/deleted-filter";
import { workflowRejectCreateWithTakenName, workflowRejectRenameToTakenName } from "@/tests/workflows/unique-name";
import { MaintenanceTab, PartTab } from "@/types";
import type { BaseClient } from "@/types/client";

const activeClients = mockClients.filter((client) => client.deletedAt === null);
const activeDeliveryMethods = mockDeliveryMethods.filter((deliveryMethod) => deliveryMethod.deletedAt === null);
const activePaymentMethods = mockPaymentMethods.filter((paymentMethod) => paymentMethod.deletedAt === null);
const NEW_CLIENT_ID = Math.max(...mockClients.map((client) => client.id)) + 1;

let tableMaintenanceClient: Locator;
let dialogCreateClient: Locator;
let formClient: Locator;

test.beforeEach(({ page }) => {
  tableMaintenanceClient = page.getByTestId(TABLE_CLIENT_TEST_ID);
  dialogCreateClient = page.getByTestId(DIALOG_CREATE_CLIENT_TEST_ID);
  formClient = page.getByTestId(FORM_CLIENT_TEST_ID);
});

type TRequiredClientFields = Pick<BaseClient, "name" | "legalName" | "address" | "city" | "postalCode" | "taxId">;

const getRequiredClientFields = ({ address, city, legalName, name, postalCode, taxId }: TRequiredClientFields) => ({
  address,
  city,
  legalName,
  name,
  postalCode,
  taxId,
});

async function fillRequiredClientFields(form: Locator, client: TRequiredClientFields) {
  await getFormInputByLabel(form, NAME_LABEL).fill(client.name);
  await getFormInputByLabel(form, LEGAL_NAME_LABEL).fill(client.legalName);
  await getFormInputByLabel(form, ADDRESS_LABEL).fill(client.address);
  await getFormInputByLabel(form, CITY_LABEL).fill(client.city);
  await getFormInputByLabel(form, POSTAL_CODE_LABEL).fill(client.postalCode);
  await getFormInputByLabel(form, TAX_ID_LABEL).fill(client.taxId);
}

function getClientRows(name: string): Locator {
  return filterByExactText(getTableRows(tableMaintenanceClient), name);
}

// A read only Cliente lists its invoice emails, but they cannot be added nor removed
async function assertInvoiceEmailsCard({ isReadOnly, emails }: { isReadOnly: boolean; emails: Array<string> }) {
  const cardInvoiceEmails = formClient.getByTestId(CARD_TABLE_CLIENT_INVOICE_EMAIL_TEST_ID);
  await expect(cardInvoiceEmails).toBeVisible();
  await expect(cardInvoiceEmails.getByTestId(INPUT_ADD_INVOICE_EMAIL_TEST_ID)).toHaveCount(isReadOnly ? 0 : 1);
  await expect(cardInvoiceEmails.getByTestId(BUTTON_ADD_INVOICE_EMAIL_TEST_ID)).toHaveCount(isReadOnly ? 0 : 1);
  await expect(cardInvoiceEmails.getByTestId(TR_NO_DATA_TEST_ID)).toHaveCount(emails.length === 0 ? 1 : 0);
  for (const email of emails) {
    await expect(cardInvoiceEmails.getByText(email, { exact: true })).toBeVisible();
  }
  await expect(cardInvoiceEmails.getByTestId(BUTTON_DELETE_TEST_ID)).toHaveCount(isReadOnly ? 0 : emails.length);
}

test("set and remove the default delivery method of every client", async ({ page }) => {
  for (const client of activeClients) {
    await page.goto(`/client/${client.id}`);
    await workflowAssertClientFormData(formClient, client);
    const comboboxDeliveryMethod = getFormInputByLabel(
      formClient,
      DEFAULT_DELIVERY_METHOD_LABEL,
      InputElementType.Combobox,
    );

    for (const deliveryMethod of activeDeliveryMethods) {
      await selectComboboxOption(page, comboboxDeliveryMethod, deliveryMethod.name);

      // Picking the default it already has leaves nothing to save
      if ((await getClientById(client.id))?.defaultDeliveryMethodId === deliveryMethod.id) {
        await expect(formClient.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
        continue;
      }
      await formClient.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expectSingleSuccessToast(page, CLIENT_EDITED_MESSAGE);
      expect((await getClientById(client.id))?.defaultDeliveryMethodId).toBe(deliveryMethod.id);
      await page.reload();
      await workflowAssertClientFormData(formClient, { ...client, defaultDeliveryMethodId: deliveryMethod.id });
    }

    await getClearComboboxButton(comboboxDeliveryMethod).click();
    await formClient.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

    await expectSingleSuccessToast(page, CLIENT_EDITED_MESSAGE);
    expect((await getClientById(client.id))?.defaultDeliveryMethodId).toBeNull();
    await page.reload();
    await workflowAssertClientFormData(formClient, { ...client, defaultDeliveryMethodId: null });
  }
});

test("manage the clients", { annotation: TestAnnotations.ResetSellOrders }, async ({ page, db }) => {
  const newClient = {
    address: "Test Address",
    city: "Test City",
    legalName: "New Test Client - Full legal name",
    // Sorts before the mock clients, which come first by id, so the name order of the client combobox shows
    name: "Another Test Client",
    phone: "555123456",
    postalCode: "31000",
    taxId: "X12345678",
  };

  await test.step("render the client form at /client/$id", async () => {
    for (const client of mockClients) {
      await page.goto(`/client/${client.id}`);
      await workflowAssertClientFormData(formClient, client);
    }
  });

  await test.step("render the clients table at /maintenance", async () => {
    await page.goto("/maintenance");

    for (const client of activeClients) {
      await expect(getClientRows(client.name)).toHaveCount(1);
      for (const email of mockClientInvoiceEmails.filter((clientEmail) => clientEmail.clientId === client.id)) {
        await expect(getClientRows(client.name).getByText(email.email, { exact: true })).toBeVisible();
      }
    }
  });

  await test.step("filter clients by name", async () => {
    await page.goto("/maintenance");
    const inputFilterName = tableMaintenanceClient.getByTestId(getInputFilterTestId("name"));

    for (const client of activeClients) {
      await inputFilterName.fill(client.name);

      for (const otherClient of activeClients) {
        await expect(getClientRows(otherClient.name)).toHaveCount(
          otherClient.name.toLowerCase().includes(client.name.toLowerCase()) ? 1 : 0,
        );
      }
    }

    const resizeHandles = getTableResizeHandles(tableMaintenanceClient);
    const sizedHeaderCells = getTableHeaderCells(tableMaintenanceClient).and(page.locator("[style*='width']"));
    await expect(resizeHandles).not.toHaveCount(0);
    await expect(sizedHeaderCells).not.toHaveCount(0);

    // An empty table drops the column sizes and the resize handles, so its columns fit the header text
    await inputFilterName.fill(`${activeClients[0].name}x`);
    await expect(getTableNoDataRow(tableMaintenanceClient)).toBeVisible();
    await expect(resizeHandles).toHaveCount(0);
    await expect(sizedHeaderCells).toHaveCount(0);

    await inputFilterName.clear();
    await expect(getClientRows(activeClients[0].name)).toHaveCount(1);
    await expect(resizeHandles).not.toHaveCount(0);
    await expect(sizedHeaderCells).not.toHaveCount(0);
  });

  await test.step("go back to the clients table from the client route", async () => {
    for (const client of activeClients) {
      await page.goto(`/client/${client.id}`);

      await assertFormLoaded(formClient);
      await formClient.getByRole("button", { name: VIEW_CLIENTS_LABEL }).click();

      await expect(page).toHaveURL(`/maintenance?tab=${MaintenanceTab.Client}`);
      await expect(getClientRows(client.name)).toHaveCount(1);
    }
  });

  await test.step("change and remove the default payment method of every client", async () => {
    const comboboxPaymentMethod = getFormInputByLabel(
      formClient,
      DEFAULT_PAYMENT_METHOD_LABEL,
      InputElementType.Combobox,
    );

    for (const client of activeClients) {
      expect((await getClientById(client.id))?.defaultPaymentMethodId).toBe(client.defaultPaymentMethodId);
      await page.goto("/maintenance");
      await (await findTableRowByText(tableMaintenanceClient, client.name)).getByTestId(BUTTON_EDIT_TEST_ID).click();

      await expect(page).toHaveURL(`/client/${client.id}`);
      await assertFormLoaded(formClient);
      await assertComboboxValue(
        comboboxPaymentMethod,
        client.defaultPaymentMethodId === null ? null : String(client.defaultPaymentMethodId),
      );

      for (const paymentMethod of activePaymentMethods) {
        await openCombobox(comboboxPaymentMethod);
        await assertComboboxOptionsCount(page, activePaymentMethods.length);
        await fillComboboxFilter(page, paymentMethod.name);
        await assertComboboxOptionsCount(page, 1);
        await clickInComboboxOption(page, paymentMethod.name);
        await expect(getClearComboboxButton(comboboxPaymentMethod)).toBeVisible();

        await formClient.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

        await expectSingleSuccessToast(page, CLIENT_EDITED_MESSAGE);
        expect((await getClientById(client.id))?.defaultPaymentMethodId).toBe(paymentMethod.id);

        await page.reload();
        await assertFormLoaded(formClient);
        await expect(comboboxPaymentMethod).toHaveText(paymentMethod.name);
      }

      // Clearing the combobox removes the default payment method
      const buttonClearCombobox = getClearComboboxButton(comboboxPaymentMethod);
      await buttonClearCombobox.click();
      await expect(buttonClearCombobox).not.toBeVisible();

      await formClient.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expectSingleSuccessToast(page, CLIENT_EDITED_MESSAGE);

      await page.reload();
      await assertFormLoaded(formClient);
      await assertComboboxValue(comboboxPaymentMethod, null);
      expect((await getClientById(client.id))?.defaultPaymentMethodId).toBeNull();
    }
  });

  await test.step("add the same invoice email to every client, but only once to each", async () => {
    const newEmail = "newclientemail@test.com";
    const inputAddEmail = formClient.getByTestId(INPUT_ADD_INVOICE_EMAIL_TEST_ID);
    const buttonAddEmail = formClient.getByTestId(BUTTON_ADD_INVOICE_EMAIL_TEST_ID);

    for (const [index, client] of activeClients.entries()) {
      await page.goto(`/client/${client.id}`);
      await assertFormLoaded(formClient);

      // An invalid email cannot be added
      await inputAddEmail.fill("invalid-email");
      await expect(buttonAddEmail).toBeDisabled();

      // ...and a Cliente can use an email of another one
      await inputAddEmail.fill(newEmail);
      await buttonAddEmail.click();

      await expectSingleSuccessToast(page, CLIENT_INVOICE_EMAIL_CREATED_MESSAGE);
      await expect(formClient.getByText(newEmail, { exact: true })).toBeVisible();
      await expect(inputAddEmail).toHaveValue("");
      expect(
        await db.query.dbTableClientInvoiceEmail.findMany({ where: { clientId: client.id, email: newEmail } }),
      ).toHaveLength(1);
      expect(await db.query.dbTableClientInvoiceEmail.findMany({ where: { email: newEmail } })).toHaveLength(index + 1);

      // The same Cliente cannot hold the email twice
      await inputAddEmail.fill(newEmail);
      await buttonAddEmail.click();

      await expectSingleToast(page, CLIENT_INVOICE_EMAIL_TAKEN_MESSAGE);
      expectUniqueViolationRejected(
        uniqueColumnsViolation(CLIENT_INVOICE_EMAIL_CONSTRAINT, dbTableClientInvoiceEmail, [
          [dbTableClientInvoiceEmail.clientId, client.id],
          [dbTableClientInvoiceEmail.email, newEmail],
        ]),
        CLIENT_INVOICE_EMAIL_TAKEN_MESSAGE,
      );

      await expectUniqueViolation(
        db.insert(dbTableClientInvoiceEmail).values({ clientId: client.id, email: newEmail }),
        CLIENT_INVOICE_EMAIL_CONSTRAINT,
      );
    }
  });

  await test.step("keep the unsaved changes of every client while its invoice emails change", async () => {
    const unsavedPhone = "600000000";
    const unsavedEmail = "unsavedemail@test.com";
    const syncedCity = "Synced City";
    const inputPhone = getFormInputByLabel(formClient, PHONE_LABEL);
    const inputAddEmail = formClient.getByTestId(INPUT_ADD_INVOICE_EMAIL_TEST_ID);

    for (const client of activeClients) {
      const syncedEmail = `syncedemail-${client.id}@test.com`;

      await page.goto(`/client/${client.id}`);
      await assertFormLoaded(formClient);
      await inputPhone.fill(unsavedPhone);
      await inputAddEmail.fill(unsavedEmail);

      await db.insert(dbTableClientInvoiceEmail).values({ clientId: client.id, email: syncedEmail });
      await expect(formClient.getByText(syncedEmail, { exact: true })).toBeVisible();
      await expect(inputPhone).toHaveValue(unsavedPhone);
      await expect(inputAddEmail).toHaveValue(unsavedEmail);

      // ...but a change of the Cliente itself reloads the form
      await db.update(dbTableClient).set({ city: syncedCity }).where(eq(dbTableClient.id, client.id));
      await expect(getFormInputByLabel(formClient, CITY_LABEL)).toHaveValue(syncedCity);
      await expect(inputPhone).toHaveValue(client.phone ?? "");
      await expect(inputAddEmail).toHaveValue(unsavedEmail);
    }
  });

  await test.step("update the information of every client", async () => {
    for (const [index, client] of activeClients.entries()) {
      const currentClient = (await getClientById(client.id))!;
      const updatedName = `${client.name} actualizado`;
      const updatedCity = `${client.city} actualizada`;
      const updatedAccountingAccountId = `43099${index}`;

      await page.goto("/maintenance");
      await (
        await findTableRowByText(tableMaintenanceClient, currentClient.name)
      )
        .getByTestId(BUTTON_EDIT_TEST_ID)
        .click();

      await expect(page).toHaveURL(`/client/${client.id}`);
      await assertFormLoaded(formClient);

      await getFormInputByLabel(formClient, NAME_LABEL).fill(updatedName);
      await getFormInputByLabel(formClient, CITY_LABEL).fill(updatedCity);

      // The account goes into the 430 group and the exported invoices only have room for 9 digits
      const inputAccountingAccountId = getFormInputByLabel(formClient, PRISMA_ACCOUNTING_ACCOUNT_LABEL);
      for (const invalidAccountingAccountId of ["7050001", "4300000001"]) {
        await inputAccountingAccountId.fill(invalidAccountingAccountId);
        await expect(formClient.getByText(CLIENT_PRISMA_ACCOUNT_ERROR_MESSAGE)).toBeVisible();
        await expect(formClient.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
      }
      expect(await getClientById(client.id)).toEqual(currentClient);

      await inputAccountingAccountId.fill(updatedAccountingAccountId);
      await formClient.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expectSingleSuccessToast(page, CLIENT_EDITED_MESSAGE);

      expect(await getClientById(client.id)).toEqual({
        ...currentClient,
        city: updatedCity,
        name: updatedName,
        prismaAccountingAccountId: updatedAccountingAccountId,
      });

      await formClient.getByRole("button", { name: VIEW_CLIENTS_LABEL }).click();

      const updatedClientRow = await findTableRowByText(tableMaintenanceClient, updatedName);
      await expect(updatedClientRow.getByText(updatedCity, { exact: true })).toBeVisible();
      await expect(tableMaintenanceClient.getByText(updatedAccountingAccountId)).toHaveCount(0);
      await expect(getClientRows(client.name)).toHaveCount(0);
    }
  });

  await test.step("create a new client", async () => {
    await page.goto("/maintenance");
    await assertTableRowCount(tableMaintenanceClient, activeClients.length);

    await page.getByRole("button", { name: CLIENT_CREATE_TITLE }).click();

    await expect(dialogCreateClient).toBeVisible();
    await expect(page).toHaveURL("/maintenance?createClient=true");

    // The accounting account is only filled in from the route of the Cliente
    await expect(getFormInputByLabel(dialogCreateClient, PRISMA_ACCOUNTING_ACCOUNT_LABEL)).toHaveCount(0);

    await getFormInputByLabel(dialogCreateClient, NAME_LABEL).fill(newClient.name);
    await getFormInputByLabel(dialogCreateClient, LEGAL_NAME_LABEL).fill(newClient.legalName);
    await getFormInputByLabel(dialogCreateClient, CITY_LABEL).fill(newClient.city);
    await getFormInputByLabel(dialogCreateClient, PHONE_LABEL).fill(newClient.phone);

    // The address, postal code and CIF are required to account the invoices of the Cliente
    await expect(dialogCreateClient.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
    await expect(dialogCreateClient).toBeVisible();
    expect(await getClientById(NEW_CLIENT_ID)).toBeUndefined();

    await getFormInputByLabel(dialogCreateClient, ADDRESS_LABEL).fill(newClient.address);
    await getFormInputByLabel(dialogCreateClient, POSTAL_CODE_LABEL).fill(newClient.postalCode);
    await getFormInputByLabel(dialogCreateClient, TAX_ID_LABEL).fill(newClient.taxId);

    await dialogCreateClient.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

    await expect(page).toHaveURL(`/client/${NEW_CLIENT_ID}`);
    await expectSingleSuccessToast(page, CLIENT_CREATED_MESSAGE);
    await assertFormLoaded(formClient);
    await expect(getFormInputByLabel(formClient, NAME_LABEL)).toHaveValue(newClient.name);
    await expect(formClient.getByTestId(CARD_TABLE_CLIENT_INVOICE_EMAIL_TEST_ID)).not.toHaveAttribute("inert");

    expect(await getClientById(NEW_CLIENT_ID)).toMatchObject({ ...newClient, prismaAccountingAccountId: null });
    await expect(getFormInputByLabel(formClient, PRISMA_ACCOUNTING_ACCOUNT_LABEL)).toHaveValue("");

    await formClient.getByRole("button", { name: VIEW_CLIENTS_LABEL }).click();

    const newClientRow = await findTableRowByText(tableMaintenanceClient, newClient.name);
    await expect(newClientRow.getByText(newClient.city, { exact: true })).toBeVisible();
    await expect(newClientRow.getByText(newClient.phone, { exact: true })).toBeVisible();
  });

  await test.step("list the clients by name in the client combobox", async () => {
    const clients = await db.query.dbTableClient.findMany({ where: { deletedAt: { isNull: true } } });

    await page.goto("/create-delivery-note");
    await openCombobox(page.getByTestId(COMBOBOX_CLIENT_TEST_ID));
    await assertComboboxOptionTexts(
      page,
      clients.map((client) => client.name).sort((a, b) => a.localeCompare(b)),
    );
  });
});

test("remove every client invoice email", async ({ page, db }) => {
  const removedEmailIds = new Set<number>();

  for (const emailToDelete of mockClientInvoiceEmails) {
    const getRemainingClientEmails = () =>
      mockClientInvoiceEmails
        .filter((email) => email.clientId === emailToDelete.clientId && !removedEmailIds.has(email.id))
        .map((email) => email.email);

    await page.goto(`/client/${emailToDelete.clientId}`);
    await assertFormLoaded(formClient);
    // The emails of the previous test can still be synced in right after the database reset
    await assertInvoiceEmailsCard({ isReadOnly: false, emails: getRemainingClientEmails() });

    const emailRow = filterByExactText(formClient.getByRole("row"), emailToDelete.email);
    await openAndConfirmAlertDialog(
      page,
      emailRow.getByTestId(BUTTON_DELETE_TEST_ID),
      DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
    );
    await expectSingleSuccessToast(page, INVOICE_EMAIL_DELETED_MESSAGE);
    removedEmailIds.add(emailToDelete.id);

    await expect(formClient.getByText(emailToDelete.email, { exact: true })).not.toBeVisible();
    await assertInvoiceEmailsCard({ isReadOnly: false, emails: getRemainingClientEmails() });

    expect(await db.query.dbTableClientInvoiceEmail.findMany({ orderBy: { id: "asc" } })).toEqual(
      mockClientInvoiceEmails.filter((email) => !removedEmailIds.has(email.id)),
    );
  }
});

test(
  "delete every client when confirmed and restore it, and keep its name unique while it is not deleted",
  { annotation: TestAnnotations.ResetSellOrders },
  async ({ page, db }) => {
    await test.step("delete every client when confirmed and restore it", async () => {
      expect(
        activeClients.some((client) => mockClientInvoiceEmails.some((email) => email.clientId === client.id)),
        "Wrong test set up: Some Cliente should have invoice emails",
      ).toBe(true);
      const deletedClientIds = new Set<number>();

      for (const client of activeClients) {
        await page.goto("/maintenance");
        expect((await getClientById(client.id))?.deletedAt).toBeNull();

        await openAndConfirmAlertDialog(
          page,
          (await findTableRowByText(tableMaintenanceClient, client.name)).getByTestId(BUTTON_DELETE_TEST_ID),
          DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
        );
        await expectSingleSuccessToast(page, CLIENT_DELETED_MESSAGE);
        deletedClientIds.add(client.id);

        await expect(getClientRows(client.name)).toHaveCount(0);
        for (const otherClient of activeClients.filter(({ id }) => !deletedClientIds.has(id))) {
          await expect(getClientRows(otherClient.name)).toHaveCount(1);
        }
        expect((await getClientById(client.id))?.deletedAt).toBeInstanceOf(Date);

        // Its invoice emails are deleted, the ones of the other Clientes are kept
        expect(await db.query.dbTableClientInvoiceEmail.findMany({ orderBy: { id: "asc" } })).toEqual(
          mockClientInvoiceEmails.filter((email) => !deletedClientIds.has(email.clientId)),
        );

        await page.goto(`/client/${client.id}`);
        await assertFormLoaded(formClient);

        // A deleted client is read only until it is restored
        await expect(formClient.getByTestId(BADGE_CLIENT_DELETED_TEST_ID)).toBeVisible();
        await expect(formClient.getByTestId(BUTTON_SUBMIT_TEST_ID)).toHaveCount(0);
        await assertInvoiceEmailsCard({ isReadOnly: true, emails: [] });

        await openAndConfirmAlertDialog(
          page,
          formClient.getByTestId(BUTTON_RESTORE_TEST_ID),
          DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
        );
        await expectSingleSuccessToast(page, CLIENT_RESTORED_MESSAGE);

        await expect(formClient.getByTestId(BADGE_CLIENT_DELETED_TEST_ID)).not.toBeVisible();
        await expect(formClient.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeVisible();
        expect((await getClientById(client.id))?.deletedAt).toBeNull();

        // Restoring the Cliente does not bring its invoice emails back, but new ones can be added again
        expect(await db.query.dbTableClientInvoiceEmail.findMany({ where: { clientId: client.id } })).toHaveLength(0);
        await assertInvoiceEmailsCard({ isReadOnly: false, emails: [] });
      }
    });

    await test.step("keep the name of a Cliente unique while it is not deleted", async () => {
      const openCreateClient = async () => {
        await page.getByRole("button", { name: CLIENT_CREATE_TITLE }).click();
        await expect(dialogCreateClient).toBeVisible();
      };

      await page.goto("/maintenance");
      await workflowRejectCreateWithTakenName({
        page,
        items: activeClients,
        form: dialogCreateClient,
        openCreate: openCreateClient,
        closeCreate: async () => {
          await closeDialog(dialogCreateClient);
        },
        fill: async (client, name) => fillRequiredClientFields(dialogCreateClient, { ...client, name }),
        insertDuplicate: async (name) =>
          db.insert(dbTableClient).values({ ...getRequiredClientFields(activeClients[0]), name }),
        constraintName: CLIENT_NAME_CONSTRAINT,
        table: dbTableClient,
        errorMessage: CLIENT_NAME_TAKEN_MESSAGE,
      });

      await workflowRejectRenameToTakenName({
        page,
        items: activeClients,
        form: formClient,
        openEdit: async (client) => {
          await page.goto(`/client/${client.id}`);
        },
        getName: async (id) => (await getClientById(id))?.name,
        table: dbTableClient,
        constraintName: CLIENT_NAME_CONSTRAINT,
        errorMessage: CLIENT_NAME_TAKEN_MESSAGE,
      });

      for (const client of activeClients) {
        // Deleting a Cliente frees its name, also typed with spaces around it...
        await workflowDeleteClient(page, client);
        await expect(getClientRows(client.name)).toHaveCount(0);

        await openCreateClient();
        await fillRequiredClientFields(dialogCreateClient, { ...client, name: `  ${client.name}  ` });
        await dialogCreateClient.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

        await expect(dialogCreateClient).not.toBeVisible();
        await expectSingleSuccessToast(page, CLIENT_CREATED_MESSAGE);
        await assertFormLoaded(formClient);
        await expect(getFormInputByLabel(formClient, NAME_LABEL)).toHaveValue(client.name);

        // ...so the deleted Cliente can no longer be restored
        await page.goto(`/client/${client.id}`);
        await assertFormLoaded(formClient);
        await openAndConfirmAlertDialog(
          page,
          formClient.getByTestId(BUTTON_RESTORE_TEST_ID),
          DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
        );
        await expectSingleToast(page, CLIENT_NAME_TAKEN_MESSAGE);
        expectUniqueViolationRejected(
          uniqueNameViolation(CLIENT_NAME_CONSTRAINT, dbTableClient, client.name),
          CLIENT_NAME_TAKEN_MESSAGE,
        );

        expect((await getClientById(client.id))?.deletedAt).toBeInstanceOf(Date);
      }
    });

    await test.step("a deleted client cannot be restored from the table while another one has its name", async () => {
      await page.goto(DELETED_CLIENT_FILTER_PARAMS.url);
      await workflowRejectRestoreOfTaken({
        ...DELETED_CLIENT_FILTER_PARAMS,
        page,
        id: activeClients[0].id,
        uniqueViolation: uniqueNameViolation(CLIENT_NAME_CONSTRAINT, dbTableClient, activeClients[0].name),
        errorMessage: CLIENT_NAME_TAKEN_MESSAGE,
      });
    });
  },
);

test("no invoice email can be added to a client deleted in another tab meanwhile", async ({ page, db }) => {
  for (const client of activeClients) {
    await page.goto(`/client/${client.id}`);
    await assertFormLoaded(formClient);
    await formClient.getByTestId(INPUT_ADD_INVOICE_EMAIL_TEST_ID).fill(`deleted-client-${client.id}@example.com`);

    await holdRequestWhile({
      page,
      procedurePath: "clientInvoiceEmail.create",
      send: async () => formClient.getByTestId(BUTTON_ADD_INVOICE_EMAIL_TEST_ID).click(),
      meanwhile: async () => inAnotherTab(page, async (anotherPage) => workflowDeleteClient(anotherPage, client)),
    });

    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: CLIENT_INVOICE_EMAIL_DELETED_CLIENT_MESSAGE,
      procedurePath: "clientInvoiceEmail.create",
    });

    await assertInvoiceEmailsCard({ isReadOnly: true, emails: [] });
    expect(await db.query.dbTableClientInvoiceEmail.findMany({ where: { clientId: client.id } })).toHaveLength(0);
  }
});

test(
  "a user sees the invoice emails of every client read only",
  { annotation: TestAnnotations.UserModeUser },
  async ({ page }) => {
    expect(
      activeClients.some((client) => mockClientInvoiceEmails.some((email) => email.clientId === client.id)),
      "Wrong test set up: Some Cliente should have invoice emails",
    ).toBe(true);

    for (const client of activeClients) {
      await page.goto(`/client/${client.id}`);
      await assertFormLoaded(formClient);
      await expect(formClient.getByTestId(BUTTON_SUBMIT_TEST_ID)).toHaveCount(0);
      await assertInvoiceEmailsCard({
        isReadOnly: true,
        emails: mockClientInvoiceEmails.filter((email) => email.clientId === client.id).map(({ email }) => email),
      });
    }
  },
);

const DELETED_CLIENT_FILTER_PARAMS = {
  url: "/maintenance",
  tableTestId: TABLE_CLIENT_TEST_ID,
  filterLabel: SHOW_DELETED_CLIENTS_LABEL,
  getDeletedAt: async (id: number) => (await getClientById(id))?.deletedAt,
};

test("list the deleted clients only when asked for and restore them from the table", async ({ page }) => {
  await workflowDeletedFilterAndRestore({
    ...DELETED_CLIENT_FILTER_PARAMS,
    page,
    ids: activeClients.map(({ id }) => id),
    // The page of a deleted Cliente shows it read only, with its own restore button
    editButton: EditButtonVisibility.Always,
    deletedToastTitle: CLIENT_DELETED_MESSAGE,
    restoredToastTitle: CLIENT_RESTORED_MESSAGE,
  });
});

test("a deleted client keeps its history, but its references and prices are hidden", async ({ page }) => {
  expect(
    mockParts.some((part) =>
      activeClients.every(
        (client) =>
          mockPartReferences.some(
            (partReference) =>
              partReference.partId === part.id &&
              partReference.clientId === client.id &&
              partReference.deletedAt === null,
          ) && mockPartPrices.some((partPrice) => partPrice.partId === part.id && partPrice.clientId === client.id),
      ),
    ),
    "Wrong test set up: Some Artículo should have References and Prices of every Cliente",
  ).toBe(true);

  const deletedClientIds = new Set(mockClients.filter((client) => client.deletedAt !== null).map(({ id }) => id));
  const isOfDeletedClient = ({ clientId }: { clientId: number | null }) =>
    clientId !== null && deletedClientIds.has(clientId);
  const tableSellOrder = page.getByTestId(TABLE_SELL_ORDER_TEST_ID);
  const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
  const formPart = page.getByTestId(FORM_PART_TEST_ID);
  const clientDeletedState = { filters: [{ id: "statuses", value: [SellOrderStatus.ClientDeleted] }] };

  for (const client of activeClients) {
    await workflowDeleteClient(page, client);
    await expect(getClientRows(client.name)).toHaveCount(0);
    deletedClientIds.add(client.id);

    // The Pedidos de venta of the deleted Clientes are kept, but no action can be done on them
    await page.goto("/sell-order");
    for (const sellOrder of mockSellOrders) {
      const cellStatus = getTableRowByTestId(tableSellOrder, sellOrder.id).getByTestId("status");
      if (sellOrder.deletedAt !== null) {
        await expect(cellStatus).toHaveText(STATUS_DELETED_LABEL);
      } else if (isOfDeletedClient(sellOrder)) {
        await expect(cellStatus).toHaveText(SELL_ORDER_STATUS_CLIENT_DELETED_LABEL);
      } else {
        await expect(cellStatus).not.toHaveText(SELL_ORDER_STATUS_CLIENT_DELETED_LABEL);
      }
    }

    const clientDeletedSellOrders = mockSellOrders.filter(
      (sellOrder) => sellOrder.deletedAt === null && isOfDeletedClient(sellOrder),
    );
    await page.goto(
      `/sell-order?${new URLSearchParams({ [TABLE_SELL_ORDER_TEST_ID]: JSON.stringify(clientDeletedState) })}`,
    );
    await assertTableRowCount(tableSellOrder, clientDeletedSellOrders.length);

    for (const sellOrder of clientDeletedSellOrders.filter(
      (clientDeletedSellOrder) => clientDeletedSellOrder.clientId === client.id,
    )) {
      await page.goto(`/sell-order/${sellOrder.id}`);
      await assertFormLoaded(formSellOrder);
      await expect(formSellOrder.getByTestId(BADGE_SELL_ORDER_STATUS_TEST_ID)).toContainText(
        SELL_ORDER_STATUS_CLIENT_DELETED_LABEL,
      );
      await expect(formSellOrder.getByTestId(BUTTON_SUBMIT_FORM_SELL_ORDER_TEST_ID)).toHaveCount(0);
      const comboboxClient = getFormInputByLabel(formSellOrder, CLIENT_LABEL, InputElementType.Combobox);
      await assertComboboxValue(comboboxClient, String(client.id));
      await expect(comboboxClient.getByTestId(BUTTON_TRIGGER_TEST_ID)).toHaveText(client.name);

      // Its Lines still show the References of the deleted Cliente
      const tableSellOrderLine = formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID);
      for (const sellOrderLine of getMockSellOrderLines(sellOrder.id)) {
        await expect(getTableRowByTestId(tableSellOrderLine, sellOrderLine.id).getByTestId("part")).toContainText(
          getMockPartReferenceById(sellOrderLine.partReferenceId)!.reference,
        );
      }
    }

    // Its Albaranes and Facturas are kept
    await page.goto("/delivery-note");
    for (const deliveryNote of mockDeliveryNotes.filter(
      (mockDeliveryNote) => mockDeliveryNote.clientId === client.id,
    )) {
      await expect(
        getTableRowByTestId(page.getByTestId(TABLE_DELIVERY_NOTE_TEST_ID), deliveryNote.id).getByTestId("client"),
      ).toHaveText(client.name);
    }
    await page.goto("/invoicing");
    for (const invoice of mockInvoices.filter((mockInvoice) => mockInvoice.clientId === client.id)) {
      await expect(
        getTableRowByTestId(page.getByTestId(TABLE_INVOICE_TEST_ID), invoice.id).getByTestId("client"),
      ).toHaveText(client.name);
    }

    // The References and Prices of the deleted Clientes are hidden
    const activeParts = mockParts.filter((part) => part.deletedAt === null);
    await page.goto("/part");
    for (const part of activeParts) {
      const cellPartReferences = getTableRowByTestId(page.getByTestId(TABLE_PART_TEST_ID), part.id).getByTestId(
        "reference",
      );
      for (const partReference of mockPartReferences.filter(
        (mockPartReference) => mockPartReference.partId === part.id && mockPartReference.deletedAt === null,
      )) {
        await (isOfDeletedClient(partReference)
          ? expect(cellPartReferences).not.toContainText(partReference.reference)
          : expect(cellPartReferences).toContainText(partReference.reference));
      }
    }

    // The part form also lists the deleted References, so they can be restored
    for (const part of activeParts) {
      const visiblePartReferences = mockPartReferences.filter(
        (partReference) => partReference.partId === part.id && !isOfDeletedClient(partReference),
      );
      await page.goto(`/part/${part.id}`);
      await assertFormLoaded(formPart);
      const tablePartReferences = formPart.getByTestId(TABLE_PART_REFERENCES_TEST_ID);
      await assertTableRowCount(tablePartReferences, visiblePartReferences.length);
      for (const partReference of visiblePartReferences) {
        await expect(getTableRowByTestId(tablePartReferences, partReference.id)).toBeVisible();
      }

      const partPrices = mockPartPrices.filter((partPrice) => partPrice.partId === part.id);
      const visiblePartPrices = partPrices.filter((partPrice) => !isOfDeletedClient(partPrice));
      await page.goto(`/part/${part.id}?tab=${PartTab.Prices}`);
      await assertFormLoaded(formPart);
      const tablePartPrices = formPart.getByTestId(TABLE_PART_PRICES_TEST_ID);
      await assertTableRowCount(tablePartPrices, visiblePartPrices.length);
      for (const partPrice of partPrices) {
        await expect(getTableRowByTestId(tablePartPrices, partPrice.id)).toHaveCount(
          isOfDeletedClient(partPrice) ? 0 : 1,
        );
      }
    }
  }
});

test.describe("at a fractional zoom level", () => {
  test.use({ deviceScaleFactor: 1.25 });

  test("the clients table does not scroll while all its rows fit", async ({ page }) => {
    await page.goto("/maintenance");
    await assertTableRowCount(tableMaintenanceClient, activeClients.length);
    expect(await tableMaintenanceClient.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(false);
  });
});
