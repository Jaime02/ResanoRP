import { expect } from "@playwright/test";
import { eq } from "drizzle-orm";

import db from "@/db";
import { DELIVERY_METHOD_NAME_CONSTRAINT, dbTableDeliveryMethod } from "@/db/schema";
import {
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_LINK_DELIVERY_METHODS_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_TRIGGER_TEST_ID,
  DIALOG_CREATE_EDIT_DELIVERY_METHOD_TEST_ID,
  DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  TABLE_DELIVERY_METHOD_TEST_ID,
  TOOLTIP_DELETED_TEST_ID,
} from "@/lib/test-ids";
import { DEFAULT_DELIVERY_METHOD_LABEL } from "@/messages/client";
import { STATUS_DELETED_LABEL, DELIVERY_METHOD_LABEL, NAME_LABEL } from "@/messages/common";
import {
  DELIVERY_METHOD_CREATE_TITLE,
  DELIVERY_METHOD_DELETED_MESSAGE,
  DELIVERY_METHOD_RESTORED_MESSAGE,
  SHOW_DELETED_DELIVERY_METHODS_LABEL,
  DELIVERY_METHOD_CREATED_MESSAGE,
  DELIVERY_METHOD_EDITED_MESSAGE,
  DELIVERY_METHOD_NAME_TAKEN_MESSAGE,
} from "@/messages/delivery-method";
import { mockClients, mockDeliveryMethods, mockDeliveryNotes } from "@/tests/mock-data";
import { closeDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import {
  assertComboboxOptionsCount,
  assertComboboxValue,
  fillComboboxFilter,
  openCombobox,
} from "@/tests/utils/components/combobox";
import { InputElementType, assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import { getPopoverContent } from "@/tests/utils/components/popover";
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
import { workflowOpenEditDeliveryNote } from "@/tests/workflows/delivery-note";
import {
  workflowRejectCreateWithTakenName,
  workflowRejectRenameToTakenName,
  workflowReuseDeletedName,
} from "@/tests/workflows/unique-name";
import { MaintenanceTab } from "@/types";

const MAINTENANCE_DELIVERY_METHOD_URL = `/maintenance?tab=${MaintenanceTab.DeliveryMethod}`;

test("manage the Transportes", async ({ page, db }) => {
  const activeDeliveryMethods = mockDeliveryMethods.filter((deliveryMethod) => deliveryMethod.deletedAt === null);
  const tableDeliveryMethod = page.getByTestId(TABLE_DELIVERY_METHOD_TEST_ID);
  const dialogCreateEditDeliveryMethod = page.getByTestId(DIALOG_CREATE_EDIT_DELIVERY_METHOD_TEST_ID);

  const openCreateDeliveryMethod = async () => {
    await page.getByRole("button", { name: DELIVERY_METHOD_CREATE_TITLE }).click();
    await expect(dialogCreateEditDeliveryMethod).toBeVisible();
  };

  await test.step("rename a Transporte and give it back its name", async () => {
    const deliveryMethod = activeDeliveryMethods[0];
    await page.goto(MAINTENANCE_DELIVERY_METHOD_URL);

    let currentName = deliveryMethod.name;
    for (const name of [`${deliveryMethod.name} editado`, deliveryMethod.name]) {
      await (await findTableRowByText(tableDeliveryMethod, currentName)).getByTestId(BUTTON_EDIT_TEST_ID).click();
      await assertFormLoaded(dialogCreateEditDeliveryMethod);
      await getFormInputByLabel(dialogCreateEditDeliveryMethod, NAME_LABEL).fill(name);
      await dialogCreateEditDeliveryMethod.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogCreateEditDeliveryMethod).not.toBeVisible();
      await expectSingleSuccessToast(page, DELIVERY_METHOD_EDITED_MESSAGE);

      expect((await db.query.dbTableDeliveryMethod.findFirst({ where: { id: deliveryMethod.id } }))?.name).toBe(name);
      await expect(filterByExactText(getTableRows(tableDeliveryMethod), name)).toHaveCount(1);
      currentName = name;
    }
  });

  await test.step("reject a Transporte with the name of any active one", async () => {
    await page.goto(MAINTENANCE_DELIVERY_METHOD_URL);

    await workflowRejectCreateWithTakenName({
      page,
      items: activeDeliveryMethods,
      form: dialogCreateEditDeliveryMethod,
      openCreate: openCreateDeliveryMethod,
      closeCreate: async () => closeDialog(dialogCreateEditDeliveryMethod),
      insertDuplicate: async (name) => db.insert(dbTableDeliveryMethod).values({ name }),
      constraintName: DELIVERY_METHOD_NAME_CONSTRAINT,
      table: dbTableDeliveryMethod,
      errorMessage: DELIVERY_METHOD_NAME_TAKEN_MESSAGE,
    });

    await workflowRejectRenameToTakenName({
      page,
      items: activeDeliveryMethods,
      form: dialogCreateEditDeliveryMethod,
      openEdit: async (deliveryMethod) =>
        (await findTableRowByText(tableDeliveryMethod, deliveryMethod.name)).getByTestId(BUTTON_EDIT_TEST_ID).click(),
      closeEdit: async () => closeDialog(dialogCreateEditDeliveryMethod),
      getName: async (id) => (await db.query.dbTableDeliveryMethod.findFirst({ where: { id } }))?.name,
      table: dbTableDeliveryMethod,
      constraintName: DELIVERY_METHOD_NAME_CONSTRAINT,
      errorMessage: DELIVERY_METHOD_NAME_TAKEN_MESSAGE,
    });

    expect(await db.query.dbTableDeliveryMethod.findMany({ orderBy: { id: "asc" } })).toEqual(mockDeliveryMethods);
  });

  await test.step("deleting every Transporte frees its name and clears it as the default of its Clientes, but keeps it where it was used", async () => {
    expect(
      activeDeliveryMethods.some((deliveryMethod) =>
        mockClients.some((client) => client.defaultDeliveryMethodId === deliveryMethod.id),
      ),
      "Wrong test set up: Some Cliente should have a default Transporte",
    ).toBe(true);

    const deletedDeliveryMethodIds = new Set<number>();
    const dialogCreateEditDeliveryNote = page.getByTestId(DIALOG_CREATE_EDIT_DELIVERY_NOTE_TEST_ID);

    for (const deliveryMethod of activeDeliveryMethods) {
      await page.goto(MAINTENANCE_DELIVERY_METHOD_URL);
      await openAndConfirmAlertDialog(
        page,
        (await findTableRowByText(tableDeliveryMethod, deliveryMethod.name)).getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );
      await expectSingleSuccessToast(page, DELIVERY_METHOD_DELETED_MESSAGE);
      deletedDeliveryMethodIds.add(deliveryMethod.id);

      await expect(filterByExactText(getTableRows(tableDeliveryMethod), deliveryMethod.name)).toHaveCount(0);
      for (const otherDeliveryMethod of activeDeliveryMethods.filter(
        (activeDeliveryMethod) => !deletedDeliveryMethodIds.has(activeDeliveryMethod.id),
      )) {
        await expect(filterByExactText(getTableRows(tableDeliveryMethod), otherDeliveryMethod.name)).toHaveCount(1);
      }

      expect(
        (await db.query.dbTableDeliveryMethod.findFirst({ where: { id: deliveryMethod.id } }))?.deletedAt,
      ).toBeInstanceOf(Date);
      await assertDeletedDefaultsCleared(
        page,
        "defaultDeliveryMethodId",
        DEFAULT_DELIVERY_METHOD_LABEL,
        deletedDeliveryMethodIds,
        deliveryMethod.id,
      );
      expect(
        await db.query.dbTableDeliveryNote.findMany({
          columns: { deliveryMethodId: true, id: true },
          orderBy: { id: "asc" },
        }),
      ).toEqual(
        mockDeliveryNotes.map((deliveryNote) => ({
          deliveryMethodId: deliveryNote.deliveryMethodId,
          id: deliveryNote.id,
        })),
      );

      // The deleted Transporte is still shown in its pending Albaranes, although it can no longer be picked
      for (const deliveryNote of mockDeliveryNotes.filter(
        (mockDeliveryNote) =>
          mockDeliveryNote.invoiceId === null && mockDeliveryNote.deliveryMethodId === deliveryMethod.id,
      )) {
        await workflowOpenEditDeliveryNote(page, deliveryNote.id);
        const comboboxDeliveryMethod = getFormInputByLabel(
          dialogCreateEditDeliveryNote,
          DELIVERY_METHOD_LABEL,
          InputElementType.Combobox,
        );
        await assertComboboxValue(comboboxDeliveryMethod, String(deliveryMethod.id));
        await expect(comboboxDeliveryMethod.getByTestId(BUTTON_TRIGGER_TEST_ID)).toHaveText(deliveryMethod.name);
        await comboboxDeliveryMethod.getByTestId(TOOLTIP_DELETED_TEST_ID).hover();
        const popoverDeleted = getPopoverContent(page);
        await expect(popoverDeleted).toContainText(STATUS_DELETED_LABEL);
        await popoverDeleted.getByTestId(BUTTON_LINK_DELIVERY_METHODS_TEST_ID).click();
        await expect(page).toHaveURL(MAINTENANCE_DELIVERY_METHOD_URL);
        await expect(tableDeliveryMethod).toBeVisible();
        await page.goBack();
        await expect(dialogCreateEditDeliveryNote).toBeVisible();

        await openCombobox(comboboxDeliveryMethod);
        await fillComboboxFilter(page, deliveryMethod.name);
        await assertComboboxOptionsCount(page, 0);
      }

      // Its name can be used again, so the deleted Transporte can no longer be restored
      await page.goto(MAINTENANCE_DELIVERY_METHOD_URL);
      await workflowReuseDeletedName({
        createdToastTitle: DELIVERY_METHOD_CREATED_MESSAGE,
        page,
        item: deliveryMethod,
        form: dialogCreateEditDeliveryMethod,
        openCreate: openCreateDeliveryMethod,
        restoreDeleted: async () =>
          db
            .update(dbTableDeliveryMethod)
            .set({ deletedAt: null })
            .where(eq(dbTableDeliveryMethod.id, deliveryMethod.id)),
        constraintName: DELIVERY_METHOD_NAME_CONSTRAINT,
      });
      await expect(filterByExactText(getTableRows(tableDeliveryMethod), deliveryMethod.name)).toHaveCount(1);
      await workflowRejectRestoreOfTaken({
        ...DELETED_DELIVERY_METHOD_FILTER_PARAMS,
        page,
        id: deliveryMethod.id,
        uniqueViolation: uniqueNameViolation(
          DELIVERY_METHOD_NAME_CONSTRAINT,
          dbTableDeliveryMethod,
          deliveryMethod.name,
        ),
        errorMessage: DELIVERY_METHOD_NAME_TAKEN_MESSAGE,
      });
    }
  });
});

const DELETED_DELIVERY_METHOD_FILTER_PARAMS = {
  url: MAINTENANCE_DELIVERY_METHOD_URL,
  tableTestId: TABLE_DELIVERY_METHOD_TEST_ID,
  filterLabel: SHOW_DELETED_DELIVERY_METHODS_LABEL,
  getDeletedAt: async (id: number) => (await db.query.dbTableDeliveryMethod.findFirst({ where: { id } }))?.deletedAt,
};

test("list the deleted Transportes only when asked for and restore them from the table", async ({ page }) => {
  await workflowDeletedFilterAndRestore({
    ...DELETED_DELIVERY_METHOD_FILTER_PARAMS,
    page,
    ids: mockDeliveryMethods.filter((deliveryMethod) => deliveryMethod.deletedAt === null).map(({ id }) => id),
    editButton: EditButtonVisibility.OnlyActive,
    deletedToastTitle: DELIVERY_METHOD_DELETED_MESSAGE,
    restoredToastTitle: DELIVERY_METHOD_RESTORED_MESSAGE,
  });
});
