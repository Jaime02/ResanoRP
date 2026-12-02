import { expect } from "@playwright/test";
import { eq } from "drizzle-orm";

import db from "@/db";
import { PAYMENT_METHOD_NAME_CONSTRAINT, dbTablePaymentMethod } from "@/db/schema";
import {
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_TRIGGER_TEST_ID,
  CHECKBOX_GENERATES_RECEIPT_TEST_ID,
  DIALOG_CREATE_EDIT_PAYMENT_METHOD_GENERATES_RECEIPT_TEST_ID,
  DIALOG_CREATE_EDIT_PAYMENT_METHOD_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  FORM_SELL_ORDER_TEST_ID,
  TABLE_PAYMENT_METHOD_TEST_ID,
} from "@/lib/test-ids";
import { DEFAULT_PAYMENT_METHOD_LABEL } from "@/messages/client";
import { NAME_LABEL, PAYMENT_METHOD_LABEL } from "@/messages/common";
import {
  PAYMENT_METHOD_CREATE_TITLE,
  PAYMENT_METHOD_DELETED_MESSAGE,
  PAYMENT_METHOD_RESTORED_MESSAGE,
  SHOW_DELETED_PAYMENT_METHODS_LABEL,
  PAYMENT_METHOD_DUE_DAYS_LABEL,
  PAYMENT_METHOD_CREATED_MESSAGE,
  PAYMENT_METHOD_EDITED_MESSAGE,
  PAYMENT_METHOD_NAME_TAKEN_MESSAGE,
} from "@/messages/payment-method";
import { mockClients, mockInvoices, mockPaymentMethods, mockSellOrders } from "@/tests/mock-data";
import { closeDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import {
  assertComboboxOptionsCount,
  assertComboboxValue,
  fillComboboxFilter,
  openCombobox,
} from "@/tests/utils/components/combobox";
import { InputElementType, assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import { filterByExactText, findTableRowByText, getTableRows } from "@/tests/utils/components/table";
import { expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { uniqueNameViolation } from "@/tests/utils/errors-log";
import { test } from "@/tests/utils/fixtures";
import { assertDeletedDefaultsCleared } from "@/tests/workflows/client";
import {
  EditButtonVisibility,
  workflowDeletedFilterAndRestore,
  workflowRejectRestoreOfTaken,
} from "@/tests/workflows/deleted-filter";
import {
  workflowRejectCreateWithTakenName,
  workflowRejectRenameToTakenName,
  workflowReuseDeletedName,
} from "@/tests/workflows/unique-name";
import { MaintenanceTab } from "@/types";

const MAINTENANCE_PAYMENT_METHOD_URL = `/maintenance?tab=${MaintenanceTab.PaymentMethod}`;

test("manage the Formas de pago", async ({ page, db }) => {
  const activePaymentMethods = mockPaymentMethods.filter((paymentMethod) => paymentMethod.deletedAt === null);
  const tablePaymentMethod = page.getByTestId(TABLE_PAYMENT_METHOD_TEST_ID);
  const dialogCreateEditPaymentMethod = page.getByTestId(DIALOG_CREATE_EDIT_PAYMENT_METHOD_TEST_ID);
  const openCreatePaymentMethod = async () => {
    await page.getByRole("button", { name: PAYMENT_METHOD_CREATE_TITLE }).click();
    await expect(dialogCreateEditPaymentMethod).toBeVisible();
  };
  const checkboxGeneratesReceipt = dialogCreateEditPaymentMethod.getByTestId(
    DIALOG_CREATE_EDIT_PAYMENT_METHOD_GENERATES_RECEIPT_TEST_ID,
  );

  await test.step("create and edit whether a Forma de pago generates receipts", async () => {
    expect(
      [true, false].every((generatesReceipt) =>
        activePaymentMethods.some((paymentMethod) => paymentMethod.generatesReceipt === generatesReceipt),
      ),
      "Wrong test set up: Some Formas de pago should generate receipts and some should not",
    ).toBe(true);

    await page.goto(MAINTENANCE_PAYMENT_METHOD_URL);

    for (const paymentMethod of activePaymentMethods) {
      const checkbox = (await findTableRowByText(tablePaymentMethod, paymentMethod.name)).getByTestId(
        CHECKBOX_GENERATES_RECEIPT_TEST_ID,
      );
      await (paymentMethod.generatesReceipt ? expect(checkbox).toBeChecked() : expect(checkbox).not.toBeChecked());
    }

    // A new Forma de pago does not generate receipts unless it is checked
    const newPaymentMethodName = "Giro a 60 días";
    await page.getByRole("button", { name: PAYMENT_METHOD_CREATE_TITLE }).click();
    await expect(dialogCreateEditPaymentMethod).toBeVisible();
    await expect(checkboxGeneratesReceipt).not.toBeChecked();
    await getFormInputByLabel(dialogCreateEditPaymentMethod, NAME_LABEL).fill(newPaymentMethodName);
    await checkboxGeneratesReceipt.click();
    await expect(checkboxGeneratesReceipt).toBeChecked();
    await dialogCreateEditPaymentMethod.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

    await expect(dialogCreateEditPaymentMethod).not.toBeVisible();
    await expectSingleSuccessToast(page, PAYMENT_METHOD_CREATED_MESSAGE);

    const newPaymentMethod = await db.query.dbTablePaymentMethod.findFirst({ where: { name: newPaymentMethodName } });
    expect(newPaymentMethod?.generatesReceipt).toBe(true);
    await expect(
      (await findTableRowByText(tablePaymentMethod, newPaymentMethodName)).getByTestId(
        CHECKBOX_GENERATES_RECEIPT_TEST_ID,
      ),
    ).toBeChecked();

    // Editing them keeps every field, not only the name
    for (const [index, paymentMethod] of activePaymentMethods.entries()) {
      const paymentDeadlineDays = 60 + index;
      await (await findTableRowByText(tablePaymentMethod, paymentMethod.name)).getByTestId(BUTTON_EDIT_TEST_ID).click();
      await expect(dialogCreateEditPaymentMethod).toBeVisible();
      await assertFormLoaded(dialogCreateEditPaymentMethod);
      const inputPaymentDeadlineDays = getFormInputByLabel(
        dialogCreateEditPaymentMethod,
        PAYMENT_METHOD_DUE_DAYS_LABEL,
      );
      await expect(getFormInputByLabel(dialogCreateEditPaymentMethod, NAME_LABEL)).toHaveValue(paymentMethod.name);
      await expect(inputPaymentDeadlineDays).toHaveValue(
        paymentMethod.paymentDeadlineDays === null ? "" : `${paymentMethod.paymentDeadlineDays} días`,
      );
      await (paymentMethod.generatesReceipt
        ? expect(checkboxGeneratesReceipt).toBeChecked()
        : expect(checkboxGeneratesReceipt).not.toBeChecked());
      await checkboxGeneratesReceipt.click();
      await inputPaymentDeadlineDays.fill(String(paymentDeadlineDays));
      await expect(inputPaymentDeadlineDays).toHaveValue(`${paymentDeadlineDays} días`);
      await expect(checkboxGeneratesReceipt).toBeChecked({ checked: !paymentMethod.generatesReceipt });
      await dialogCreateEditPaymentMethod.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expect(dialogCreateEditPaymentMethod).not.toBeVisible();
      await expectSingleSuccessToast(page, PAYMENT_METHOD_EDITED_MESSAGE);

      expect(await db.query.dbTablePaymentMethod.findFirst({ where: { id: paymentMethod.id } })).toEqual({
        ...paymentMethod,
        generatesReceipt: !paymentMethod.generatesReceipt,
        paymentDeadlineDays,
      });
      const checkbox = (await findTableRowByText(tablePaymentMethod, paymentMethod.name)).getByTestId(
        CHECKBOX_GENERATES_RECEIPT_TEST_ID,
      );
      await (paymentMethod.generatesReceipt ? expect(checkbox).not.toBeChecked() : expect(checkbox).toBeChecked());
    }
  });

  await test.step("reject a Forma de pago with the name of any active one", async () => {
    await page.goto(MAINTENANCE_PAYMENT_METHOD_URL);

    await workflowRejectCreateWithTakenName({
      page,
      items: activePaymentMethods,
      form: dialogCreateEditPaymentMethod,
      openCreate: openCreatePaymentMethod,
      closeCreate: async () => closeDialog(dialogCreateEditPaymentMethod),
      insertDuplicate: async (name) => db.insert(dbTablePaymentMethod).values({ name }),
      constraintName: PAYMENT_METHOD_NAME_CONSTRAINT,
      table: dbTablePaymentMethod,
      errorMessage: PAYMENT_METHOD_NAME_TAKEN_MESSAGE,
    });

    await workflowRejectRenameToTakenName({
      page,
      items: activePaymentMethods,
      form: dialogCreateEditPaymentMethod,
      openEdit: async (paymentMethod) =>
        (await findTableRowByText(tablePaymentMethod, paymentMethod.name)).getByTestId(BUTTON_EDIT_TEST_ID).click(),
      closeEdit: async () => closeDialog(dialogCreateEditPaymentMethod),
      getName: async (id) => (await db.query.dbTablePaymentMethod.findFirst({ where: { id } }))?.name,
      table: dbTablePaymentMethod,
      constraintName: PAYMENT_METHOD_NAME_CONSTRAINT,
      errorMessage: PAYMENT_METHOD_NAME_TAKEN_MESSAGE,
    });
  });

  await test.step("deleting every Forma de pago frees its name and clears it as the default of its Clientes, but keeps it where it was used", async () => {
    expect(
      activePaymentMethods.some((paymentMethod) =>
        mockClients.some((client) => client.defaultPaymentMethodId === paymentMethod.id),
      ),
      "Wrong test set up: Some Cliente should have a default Forma de pago",
    ).toBe(true);
    expect(
      activePaymentMethods.some(
        (paymentMethod) =>
          mockSellOrders.some((sellOrder) => sellOrder.paymentMethodId === paymentMethod.id) &&
          mockInvoices.some((invoice) => invoice.paymentMethodId === paymentMethod.id),
      ),
      "Wrong test set up: Some Forma de pago should be used by Pedidos de venta and Facturas",
    ).toBe(true);

    const deletedPaymentMethodIds = new Set<number>();
    const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);

    for (const paymentMethod of activePaymentMethods) {
      await page.goto(MAINTENANCE_PAYMENT_METHOD_URL);
      await openAndConfirmAlertDialog(
        page,
        (await findTableRowByText(tablePaymentMethod, paymentMethod.name)).getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );
      await expectSingleSuccessToast(page, PAYMENT_METHOD_DELETED_MESSAGE);
      deletedPaymentMethodIds.add(paymentMethod.id);

      await expect(filterByExactText(getTableRows(tablePaymentMethod), paymentMethod.name)).toHaveCount(0);
      for (const otherPaymentMethod of activePaymentMethods.filter(
        (activePaymentMethod) => !deletedPaymentMethodIds.has(activePaymentMethod.id),
      )) {
        await expect(filterByExactText(getTableRows(tablePaymentMethod), otherPaymentMethod.name)).toHaveCount(1);
      }

      expect(
        (await db.query.dbTablePaymentMethod.findFirst({ where: { id: paymentMethod.id } }))?.deletedAt,
      ).toBeInstanceOf(Date);
      await assertDeletedDefaultsCleared(
        page,
        "defaultPaymentMethodId",
        DEFAULT_PAYMENT_METHOD_LABEL,
        deletedPaymentMethodIds,
        paymentMethod.id,
      );
      expect(
        await db.query.dbTableSellOrder.findMany({
          columns: { id: true, paymentMethodId: true },
          orderBy: { id: "asc" },
        }),
      ).toEqual(mockSellOrders.map(({ id, paymentMethodId }) => ({ id, paymentMethodId })));
      expect(
        await db.query.dbTableInvoice.findMany({
          columns: { id: true, paymentMethodId: true },
          orderBy: { id: "asc" },
        }),
      ).toEqual(mockInvoices.map(({ id, paymentMethodId }) => ({ id, paymentMethodId })));

      // The deleted Forma de pago is still shown in its Pedidos de venta, although it can no longer be picked
      for (const sellOrder of mockSellOrders.filter(
        (mockSellOrder) => mockSellOrder.deletedAt === null && mockSellOrder.paymentMethodId === paymentMethod.id,
      )) {
        await page.goto(`/sell-order/${sellOrder.id}`);
        await assertFormLoaded(formSellOrder);
        const comboboxPaymentMethod = getFormInputByLabel(
          formSellOrder,
          PAYMENT_METHOD_LABEL,
          InputElementType.Combobox,
        );
        await assertComboboxValue(comboboxPaymentMethod, String(paymentMethod.id));
        await expect(comboboxPaymentMethod.getByTestId(BUTTON_TRIGGER_TEST_ID)).toHaveText(paymentMethod.name);

        await openCombobox(comboboxPaymentMethod);
        await fillComboboxFilter(page, paymentMethod.name);
        await assertComboboxOptionsCount(page, 0);
      }

      // Its name can be used again, so the deleted Forma de pago can no longer be restored
      await page.goto(MAINTENANCE_PAYMENT_METHOD_URL);
      await workflowReuseDeletedName({
        createdToastTitle: PAYMENT_METHOD_CREATED_MESSAGE,
        page,
        item: paymentMethod,
        form: dialogCreateEditPaymentMethod,
        openCreate: openCreatePaymentMethod,
        restoreDeleted: async () =>
          db.update(dbTablePaymentMethod).set({ deletedAt: null }).where(eq(dbTablePaymentMethod.id, paymentMethod.id)),
        constraintName: PAYMENT_METHOD_NAME_CONSTRAINT,
      });
      await expect(filterByExactText(getTableRows(tablePaymentMethod), paymentMethod.name)).toHaveCount(1);
      await workflowRejectRestoreOfTaken({
        ...DELETED_PAYMENT_METHOD_FILTER_PARAMS,
        page,
        id: paymentMethod.id,
        uniqueViolation: uniqueNameViolation(PAYMENT_METHOD_NAME_CONSTRAINT, dbTablePaymentMethod, paymentMethod.name),
        errorMessage: PAYMENT_METHOD_NAME_TAKEN_MESSAGE,
      });
    }
  });
});

const DELETED_PAYMENT_METHOD_FILTER_PARAMS = {
  url: MAINTENANCE_PAYMENT_METHOD_URL,
  tableTestId: TABLE_PAYMENT_METHOD_TEST_ID,
  filterLabel: SHOW_DELETED_PAYMENT_METHODS_LABEL,
  getDeletedAt: async (id: number) => (await db.query.dbTablePaymentMethod.findFirst({ where: { id } }))?.deletedAt,
};

test("list the deleted Formas de pago only when asked for and restore them from the table", async ({ page }) => {
  await workflowDeletedFilterAndRestore({
    ...DELETED_PAYMENT_METHOD_FILTER_PARAMS,
    page,
    ids: mockPaymentMethods.filter((paymentMethod) => paymentMethod.deletedAt === null).map(({ id }) => id),
    editButton: EditButtonVisibility.OnlyActive,
    deletedToastTitle: PAYMENT_METHOD_DELETED_MESSAGE,
    restoredToastTitle: PAYMENT_METHOD_RESTORED_MESSAGE,
  });
});
