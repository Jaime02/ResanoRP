import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  CHECKBOX_FILTER_DELETED_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  POPOVER_DELETED_FILTER_TEST_ID,
  POPOVER_TRIGGER_TEST_ID,
} from "@/lib/test-ids";
import { expectAllDisabled } from "@/tests/utils/components";
import { closeDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { getPopoverContent } from "@/tests/utils/components/popover";
import { assertTableRowCount, findTableRow, getTableRowByTestId, getTableRows } from "@/tests/utils/components/table";
import { expectSingleSuccessToast, expectSingleToast } from "@/tests/utils/components/toast";
import { expectUniqueViolationRejected, type TUniqueViolation } from "@/tests/utils/errors-log";
import { holdRequestWhile, type TDeletableRouter } from "@/tests/utils/trpc";

export enum EditButtonVisibility {
  Always = "always",
  OnlyActive = "onlyActive",
  Never = "never",
}

const RowAction = {
  Delete: BUTTON_DELETE_TEST_ID,
  Restore: BUTTON_RESTORE_TEST_ID,
  Edit: BUTTON_EDIT_TEST_ID,
} as const;

type TRowActions = Record<(typeof RowAction)[keyof typeof RowAction], number>;

// A single call reads the actions of every row, as one assertion per row and action made the loops of the tests slow
async function readRowActions(table: Locator): Promise<Record<string, TRowActions>> {
  return Object.fromEntries(
    await getTableRows(table).evaluateAll(
      (rows, actions) =>
        rows.map((row) => [
          row.dataset.testid,
          Object.fromEntries(
            actions.map((action) => [action, row.querySelectorAll(`[data-testid='${action}']`).length]),
          ),
        ]),
      Object.values(RowAction),
    ),
  );
}

interface DeletedFilterTableParams {
  page: Page;
  url: string;
  tableTestId: string;
  filterLabel: string;
  getDeletedAt: (id: number) => Promise<Date | null | undefined>;
}

interface WorkflowDeletedFilterAndRestoreParams extends DeletedFilterTableParams {
  router: TDeletableRouter;
  ids: Array<number>;
  editButton: EditButtonVisibility;
  deletedToastTitle: string;
  restoredToastTitle: string;
  assertRow?: (row: Locator, isDeleted: boolean) => Promise<void>;
}

interface WorkflowRejectRestoreOfTakenParams extends Omit<DeletedFilterTableParams, "url"> {
  id: number;
  uniqueViolation: TUniqueViolation;
  errorMessage: string;
}

interface WorkflowRestoreTakenParams extends DeletedFilterTableParams, WorkflowRejectRestoreOfTakenParams {
  insertDuplicate: () => Promise<unknown>;
  deletedToastTitle: string;
}

async function openDeletedFilter(page: Page, table: Locator, filterLabel: string, isChecked: boolean) {
  await table.getByTestId(POPOVER_DELETED_FILTER_TEST_ID).getByTestId(POPOVER_TRIGGER_TEST_ID).click();
  const popoverContent = getPopoverContent(page);
  await expect(popoverContent).toContainText(filterLabel);
  const checkbox = popoverContent.getByTestId(CHECKBOX_FILTER_DELETED_TEST_ID);
  await (isChecked ? expect(checkbox).toBeChecked() : expect(checkbox).not.toBeChecked());
  return checkbox;
}

async function closeDeletedFilter(page: Page) {
  await page.keyboard.press("Escape");
  await expect(getPopoverContent(page)).toBeHidden();
}

export async function toggleDeletedFilter(page: Page, table: Locator, filterLabel: string, showDeleted: boolean) {
  const checkbox = await openDeletedFilter(page, table, filterLabel, !showDeleted);
  await checkbox.click();
  await (showDeleted ? expect(checkbox).toBeChecked() : expect(checkbox).not.toBeChecked());
  // Changing the filter does not close the popover
  await expect(getPopoverContent(page)).toBeVisible();
  await closeDeletedFilter(page);
}

// The dialog closes on confirm, so until the server answers only the disabled actions of the row keep the same change
// from being confirmed again
async function confirmWhileRowActionsDisabled(
  page: Page,
  row: Locator,
  procedurePath: `${TDeletableRouter}.${"delete" | "restore"}`,
  action: typeof RowAction.Delete | typeof RowAction.Restore,
  dialogContentId: string,
) {
  await holdRequestWhile({
    page,
    procedurePath,
    send: async () => openAndConfirmAlertDialog(page, row.getByTestId(action), dialogContentId),
    meanwhile: async () => expectAllDisabled(row.getByTestId(action).or(row.getByTestId(RowAction.Edit))),
  });
}

export async function workflowDeletedFilterAndRestore({
  page,
  router,
  url,
  tableTestId,
  filterLabel,
  getDeletedAt,
  ids,
  editButton,
  deletedToastTitle,
  restoredToastTitle,
  assertRow,
}: WorkflowDeletedFilterAndRestoreParams) {
  expect(ids.length, "Wrong test set up: Some model should be active").toBeGreaterThan(0);
  const table = page.getByTestId(tableTestId);
  const deletedIds = new Set<number>();

  // Every row shows the actions of its state, and the deleted ones are only listed when asked for
  const assertRows = async (showDeleted: boolean) => {
    const shownIds = ids.filter((id) => showDeleted || !deletedIds.has(id));
    const expectedRowActions = Object.fromEntries(
      shownIds.map((id): [string, TRowActions] => {
        const isDeleted = deletedIds.has(id);
        const hasEditButton =
          editButton === EditButtonVisibility.Always || (editButton === EditButtonVisibility.OnlyActive && !isDeleted);
        return [
          String(id),
          {
            [RowAction.Delete]: isDeleted ? 0 : 1,
            [RowAction.Restore]: isDeleted ? 1 : 0,
            [RowAction.Edit]: hasEditButton ? 1 : 0,
          },
        ];
      }),
    );
    await expect
      .poll(async () => readRowActions(table), { message: "Every row should have the actions of its state" })
      .toEqual(expectedRowActions);
    for (const id of shownIds) {
      await assertRow?.(getTableRowByTestId(table, id), deletedIds.has(id));
    }
    await assertTableRowCount(table, shownIds.length);
  };

  for (const id of ids) {
    const row = getTableRowByTestId(table, id);
    await page.goto(url);
    await assertRows(false);

    await confirmWhileRowActionsDisabled(
      page,
      row,
      `${router}.delete`,
      RowAction.Delete,
      DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
    );
    await expectSingleSuccessToast(page, deletedToastTitle);
    deletedIds.add(id);
    await assertRows(false);
    expect(await getDeletedAt(id)).toBeInstanceOf(Date);

    await toggleDeletedFilter(page, table, filterLabel, true);
    await assertRows(true);

    // The filter is kept in the URL
    await page.reload();
    await openDeletedFilter(page, table, filterLabel, true);
    await closeDeletedFilter(page);
    await assertRows(true);

    // Cancelling the restore keeps it deleted
    await row.getByTestId(RowAction.Restore).click();
    const dialogRestore = page.getByTestId(DIALOG_RESTORE_MODEL_CONTENT_TEST_ID);
    await expect(dialogRestore).toBeVisible();
    await closeDialog(dialogRestore);
    await assertRows(true);
    expect(await getDeletedAt(id)).toBeInstanceOf(Date);

    await confirmWhileRowActionsDisabled(
      page,
      row,
      `${router}.restore`,
      RowAction.Restore,
      DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
    );
    await expectSingleSuccessToast(page, restoredToastTitle);
    deletedIds.delete(id);
    await assertRows(true);
    expect(await getDeletedAt(id)).toBeNull();

    // Deleting it while the deleted ones are listed keeps its row, which can be restored again
    await openAndConfirmAlertDialog(page, row.getByTestId(RowAction.Delete), DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
    await expectSingleSuccessToast(page, deletedToastTitle);
    deletedIds.add(id);
    await assertRows(true);
    expect(await getDeletedAt(id)).toBeInstanceOf(Date);

    await toggleDeletedFilter(page, table, filterLabel, false);
    await assertRows(false);
  }
}

export async function workflowRestoreTaken({
  page,
  url,
  tableTestId,
  filterLabel,
  getDeletedAt,
  id,
  insertDuplicate,
  uniqueViolation,
  errorMessage,
  deletedToastTitle,
}: WorkflowRestoreTakenParams) {
  const table = page.getByTestId(tableTestId);
  const row = getTableRowByTestId(table, id);

  await page.goto(url);
  await openAndConfirmAlertDialog(page, row.getByTestId(RowAction.Delete), DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
  await expectSingleSuccessToast(page, deletedToastTitle);
  await expect(row).toHaveCount(0);

  await insertDuplicate();
  await workflowRejectRestoreOfTaken({
    page,
    tableTestId,
    filterLabel,
    getDeletedAt,
    id,
    uniqueViolation,
    errorMessage,
  });
}

// The page shows the table, with the item deleted and another active one with its name
export async function workflowRejectRestoreOfTaken({
  page,
  tableTestId,
  filterLabel,
  getDeletedAt,
  id,
  uniqueViolation,
  errorMessage,
}: WorkflowRejectRestoreOfTakenParams) {
  const table = page.getByTestId(tableTestId);
  await toggleDeletedFilter(page, table, filterLabel, true);
  const row = await findTableRow(table, getTableRowByTestId(table, id));

  await openAndConfirmAlertDialog(page, row.getByTestId(RowAction.Restore), DIALOG_RESTORE_MODEL_CONTENT_TEST_ID);
  await expectSingleToast(page, errorMessage);
  expectUniqueViolationRejected(uniqueViolation, errorMessage);

  await expect(row.getByTestId(RowAction.Restore)).toBeVisible();
  await expect(row.getByTestId(RowAction.Delete)).toHaveCount(0);
  expect(await getDeletedAt(id)).toBeInstanceOf(Date);
}
