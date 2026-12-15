import { expect } from "@playwright/test";
import { eq } from "drizzle-orm";

import { getCoatingById } from "@/db/functions/coating";
import { getPartById } from "@/db/functions/part";
import { COATING_NAME_CONSTRAINT, dbTableCoating } from "@/db/schema";
import {
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  DIALOG_CREATE_EDIT_COATING_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  FORM_PART_TEST_ID,
  TABLE_COATING_TEST_ID,
  TABLE_PART_TEST_ID,
} from "@/lib/test-ids";
import {
  COATING_CREATED_MESSAGE,
  COATING_CREATE_TITLE,
  COATING_DELETED_MESSAGE,
  COATING_EDITED_MESSAGE,
  COATING_RESTORED_MESSAGE,
  SHOW_DELETED_COATINGS_LABEL,
  COATING_NAME_TAKEN_MESSAGE,
  DELETED_COATING_NOT_ASSIGNABLE_MESSAGE,
} from "@/messages/coating";
import { COATING_LABEL, DESCRIPTION_LABEL, NAME_LABEL } from "@/messages/common";
import { mockCoatings, mockParts, mockProductionOrders } from "@/tests/mock-data";
import { closeDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { assertComboboxValue } from "@/tests/utils/components/combobox";
import { InputElementType, assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import {
  filterByExactText,
  findTableRowByText,
  getTableRowByTestId,
  getTableRows,
} from "@/tests/utils/components/table";
import { expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { expectRejectedToast, uniqueNameViolation } from "@/tests/utils/errors-log";
import { test } from "@/tests/utils/fixtures";
import { holdRequestWhile } from "@/tests/utils/trpc";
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
import type { BasePart } from "@/types/part";

const MAINTENANCE_COATING_URL = `/maintenance?tab=${MaintenanceTab.Coating}`;

test("manage the Tratamientos", async ({ page, db }) => {
  const activeCoatings = mockCoatings.filter((coating) => coating.deletedAt === null);
  const tableCoating = page.getByTestId(TABLE_COATING_TEST_ID);
  const dialogCreateEditCoating = page.getByTestId(DIALOG_CREATE_EDIT_COATING_TEST_ID);

  const openCreateCoating = async () => {
    await page.getByRole("button", { name: COATING_CREATE_TITLE }).click();
    await expect(dialogCreateEditCoating).toBeVisible();
  };

  await test.step("rename a Tratamiento and give it back its name", async () => {
    const coating = activeCoatings[0];
    await page.goto(MAINTENANCE_COATING_URL);

    let currentName = coating.name;
    for (const name of [`${coating.name} editado`, coating.name]) {
      await (await findTableRowByText(tableCoating, currentName)).getByTestId(BUTTON_EDIT_TEST_ID).click();
      await assertFormLoaded(dialogCreateEditCoating);
      await getFormInputByLabel(dialogCreateEditCoating, NAME_LABEL).fill(name);
      await dialogCreateEditCoating.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogCreateEditCoating).not.toBeVisible();
      await expectSingleSuccessToast(page, COATING_EDITED_MESSAGE);

      expect((await getCoatingById(coating.id))?.name).toBe(name);
      await expect(filterByExactText(getTableRows(tableCoating), name)).toHaveCount(1);
      currentName = name;
    }
  });

  await test.step("reject a Tratamiento with the name of any active one", async () => {
    await page.goto(MAINTENANCE_COATING_URL);

    await workflowRejectCreateWithTakenName({
      page,
      items: activeCoatings,
      form: dialogCreateEditCoating,
      openCreate: openCreateCoating,
      closeCreate: async () => closeDialog(dialogCreateEditCoating),
      insertDuplicate: async (name) => db.insert(dbTableCoating).values({ name }),
      constraintName: COATING_NAME_CONSTRAINT,
      table: dbTableCoating,
      errorMessage: COATING_NAME_TAKEN_MESSAGE,
    });

    // A cancelled draft is discarded
    await openCreateCoating();
    await expect(getFormInputByLabel(dialogCreateEditCoating, NAME_LABEL)).toHaveValue("");
    await closeDialog(dialogCreateEditCoating);

    await workflowRejectRenameToTakenName({
      page,
      items: activeCoatings,
      form: dialogCreateEditCoating,
      openEdit: async (coating) =>
        (await findTableRowByText(tableCoating, coating.name)).getByTestId(BUTTON_EDIT_TEST_ID).click(),
      closeEdit: async () => closeDialog(dialogCreateEditCoating),
      getName: async (id) => (await getCoatingById(id))?.name,
      table: dbTableCoating,
      constraintName: COATING_NAME_CONSTRAINT,
      errorMessage: COATING_NAME_TAKEN_MESSAGE,
    });
  });

  await test.step("deleting every Tratamiento frees its name and removes it from its Artículos", async () => {
    // Deleting a Tratamiento shared by several Artículos clears all of them
    expect(
      activeCoatings.some((coating) => mockParts.filter((part) => part.coatingId === coating.id).length > 1),
      "Wrong test set up: Some Tratamiento should be used by several Artículos",
    ).toBe(true);

    const deletedCoatingIds = new Set<number>();
    const getExpectedCoatingId = (part: BasePart) =>
      part.coatingId !== null && deletedCoatingIds.has(part.coatingId) ? null : part.coatingId;
    const tablePart = page.getByTestId(TABLE_PART_TEST_ID);
    const formPart = page.getByTestId(FORM_PART_TEST_ID);

    for (const coating of activeCoatings) {
      await page.goto(MAINTENANCE_COATING_URL);
      await openAndConfirmAlertDialog(
        page,
        (await findTableRowByText(tableCoating, coating.name)).getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );
      await expectSingleSuccessToast(page, COATING_DELETED_MESSAGE);
      deletedCoatingIds.add(coating.id);

      await expect(filterByExactText(getTableRows(tableCoating), coating.name)).toHaveCount(0);
      for (const otherCoating of activeCoatings.filter((activeCoating) => !deletedCoatingIds.has(activeCoating.id))) {
        await expect(filterByExactText(getTableRows(tableCoating), otherCoating.name)).toHaveCount(1);
      }
      expect((await getCoatingById(coating.id))?.deletedAt).toBeInstanceOf(Date);

      // Only the Artículos of the deleted Tratamientos lose theirs, including the deleted Artículos
      expect(
        await db.query.dbTablePart.findMany({ columns: { coatingId: true, id: true }, orderBy: { id: "asc" } }),
      ).toEqual(mockParts.map((part) => ({ coatingId: getExpectedCoatingId(part), id: part.id })));
      // ...and their Órdenes de producción are no longer sent to the treatment
      expect(
        await db.query.dbTableProductionOrder.findMany({
          columns: { id: true, needsTreatment: true },
          orderBy: { id: "asc" },
        }),
      ).toEqual(
        mockProductionOrders.map(({ id, partId }) => ({
          id,
          needsTreatment: getExpectedCoatingId(mockParts.find((part) => part.id === partId)!) !== null,
        })),
      );

      // Its name can be used again, so the deleted Tratamiento can no longer be restored
      await workflowReuseDeletedName({
        createdToastTitle: COATING_CREATED_MESSAGE,
        page,
        item: coating,
        form: dialogCreateEditCoating,
        openCreate: openCreateCoating,
        restoreDeleted: async () =>
          db.update(dbTableCoating).set({ deletedAt: null }).where(eq(dbTableCoating.id, coating.id)),
        constraintName: COATING_NAME_CONSTRAINT,
      });
      await expect(filterByExactText(getTableRows(tableCoating), coating.name)).toHaveCount(1);
      await workflowRejectRestoreOfTaken({
        ...DELETED_COATING_FILTER_PARAMS,
        page,
        id: coating.id,
        uniqueViolation: uniqueNameViolation(COATING_NAME_CONSTRAINT, dbTableCoating, coating.name),
        errorMessage: COATING_NAME_TAKEN_MESSAGE,
      });

      // The create dialog starts empty after a Tratamiento is created
      await openCreateCoating();
      await expect(getFormInputByLabel(dialogCreateEditCoating, NAME_LABEL)).toHaveValue("");
      await closeDialog(dialogCreateEditCoating);

      await page.goto("/part");
      for (const part of mockParts.filter((mockPart) => mockPart.deletedAt === null)) {
        const expectedCoatingId = getExpectedCoatingId(part);
        const cellCoating = getTableRowByTestId(tablePart, part.id).getByTestId("coating");
        await (expectedCoatingId === null
          ? expect(cellCoating).toBeEmpty()
          : expect(cellCoating).toHaveText(
              mockCoatings.find((mockCoating) => mockCoating.id === expectedCoatingId)!.name,
            ));
      }

      for (const part of mockParts.filter(
        (mockPart) => mockPart.deletedAt === null && mockPart.coatingId === coating.id,
      )) {
        await page.goto(`/part/${part.id}`);
        await assertFormLoaded(formPart);
        await assertComboboxValue(getFormInputByLabel(formPart, COATING_LABEL, InputElementType.Combobox), null);
      }
    }
  });
});

const DELETED_COATING_FILTER_PARAMS = {
  url: MAINTENANCE_COATING_URL,
  tableTestId: TABLE_COATING_TEST_ID,
  filterLabel: SHOW_DELETED_COATINGS_LABEL,
  getDeletedAt: async (id: number) => (await getCoatingById(id))?.deletedAt,
};

test("a Tratamiento deleted meanwhile cannot be given to the Artículo saved", async ({ page, db }) => {
  const coating = mockCoatings.find(
    (mockCoating) =>
      mockCoating.deletedAt === null &&
      mockParts.some((part) => part.deletedAt === null && part.coatingId === mockCoating.id),
  )!;
  const part = mockParts.find((mockPart) => mockPart.deletedAt === null && mockPart.coatingId === coating.id)!;
  const formPart = page.getByTestId(FORM_PART_TEST_ID);
  await page.goto(`/part/${part.id}`);
  await assertFormLoaded(formPart);
  await getFormInputByLabel(formPart, DESCRIPTION_LABEL).fill(`${part.description} editado`);

  await holdRequestWhile({
    page,
    procedurePath: "part.update",
    send: async () => formPart.getByTestId(BUTTON_SUBMIT_TEST_ID).click(),
    meanwhile: async () => {
      await db.update(dbTableCoating).set({ deletedAt: new Date() }).where(eq(dbTableCoating.id, coating.id));
    },
  });
  await expectRejectedToast(page, {
    procedurePath: "part.update",
    code: "BAD_REQUEST",
    message: DELETED_COATING_NOT_ASSIGNABLE_MESSAGE(coating.name),
  });
  expect((await getPartById(part.id))?.coatingId).toBe(coating.id);
});

test("list the deleted Tratamientos only when asked for and restore them from the table", async ({ page }) => {
  await workflowDeletedFilterAndRestore({
    ...DELETED_COATING_FILTER_PARAMS,
    page,
    router: "coating",
    ids: mockCoatings.filter((coating) => coating.deletedAt === null).map(({ id }) => id),
    editButton: EditButtonVisibility.OnlyActive,
    deletedToastTitle: COATING_DELETED_MESSAGE,
    restoredToastTitle: COATING_RESTORED_MESSAGE,
  });
});
