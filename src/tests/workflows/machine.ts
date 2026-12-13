import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import { getMachineById } from "@/db/functions/machine";
import {
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  DIALOG_CREATE_MACHINE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  FORM_MACHINE_TEST_ID,
  TABLE_MACHINE_TEST_ID,
} from "@/lib/test-ids";
import { NAME_LABEL } from "@/messages/common";
import {
  MACHINE_CREATED_MESSAGE,
  MACHINE_CREATE_TITLE,
  MACHINE_DELETED_MESSAGE,
  MACHINE_EDITED_MESSAGE,
  MACHINE_MIN_DIAMETER_LABEL,
} from "@/messages/machine";
import { PRODUCTION_HISTORY_PAGE_TITLE } from "@/messages/production-order";
import { expectAllDisabled } from "@/tests/utils/components";
import { openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import { findTableRowByText } from "@/tests/utils/components/table";
import { expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { holdRequestWhile } from "@/tests/utils/trpc";
import { MaintenanceTab } from "@/types";

export async function workflowOpenMachineProductionHistory(page: Page) {
  await page.getByTestId(FORM_MACHINE_TEST_ID).getByRole("button", { name: PRODUCTION_HISTORY_PAGE_TITLE }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/production-history");
}

export async function workflowCreateMachine(page: Page, machineId: number, machineName: string, minDiameter?: number) {
  const tableMaintenanceMachine = page.getByTestId(TABLE_MACHINE_TEST_ID);
  const dialogCreateMachine = page.getByTestId(DIALOG_CREATE_MACHINE_TEST_ID);

  await page.goto(`/maintenance?tab=${MaintenanceTab.Machine}`);

  expect(await getMachineById(machineId)).toBeUndefined();

  await page.getByRole("button", { name: MACHINE_CREATE_TITLE }).click();

  await expect(page).toHaveURL(`/maintenance?tab=${MaintenanceTab.Machine}&createMachine=true`);
  await expect(dialogCreateMachine).toBeVisible();

  await getFormInputByLabel(dialogCreateMachine, NAME_LABEL).fill(machineName);
  if (minDiameter !== undefined) {
    await getFormInputByLabel(dialogCreateMachine, MACHINE_MIN_DIAMETER_LABEL).fill(String(minDiameter));
  }
  const buttonSubmit = dialogCreateMachine.getByTestId(BUTTON_SUBMIT_TEST_ID);
  await holdRequestWhile({
    page,
    procedurePath: "machine.create",
    send: async () => buttonSubmit.click(),
    meanwhile: async () => expectAllDisabled(buttonSubmit),
  });

  await expect(dialogCreateMachine).not.toBeVisible();
  await expectSingleSuccessToast(page, MACHINE_CREATED_MESSAGE);
  await expect(tableMaintenanceMachine.getByText(machineName, { exact: true })).toBeVisible();

  expect(await getMachineById(machineId)).toMatchObject({
    maxDiameter: null,
    minDiameter: minDiameter ?? null,
    name: machineName,
  });
}

export async function workflowEditMachine(page: Page, machineId: number, currentName: string, updatedName: string) {
  const tableMaintenanceMachine = page.getByTestId(TABLE_MACHINE_TEST_ID);
  const formMachine = page.getByTestId(FORM_MACHINE_TEST_ID);

  await page.goto(`/maintenance?tab=${MaintenanceTab.Machine}`);

  await (await findTableRowByText(tableMaintenanceMachine, currentName)).getByTestId(BUTTON_EDIT_TEST_ID).click();

  await expect(page).toHaveURL(`/machine/${machineId}`);
  await expect(formMachine).toBeVisible();
  await assertFormLoaded(formMachine);

  await formMachine.locator(`input[value="${currentName}"]`).fill(updatedName);
  await formMachine.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

  await expectSingleSuccessToast(page, MACHINE_EDITED_MESSAGE);

  const dbMachine = await getMachineById(machineId);
  expect(dbMachine).toBeDefined();
  expect(dbMachine!.name).toBe(updatedName);
}

export async function workflowDeleteMachine(page: Page, machineId: number, machineName: string) {
  const tableMaintenanceMachine = page.getByTestId(TABLE_MACHINE_TEST_ID);

  await page.goto(`/maintenance?tab=${MaintenanceTab.Machine}`);

  await expect(tableMaintenanceMachine.getByText(machineName, { exact: true })).toBeVisible();

  const existingMachine = await getMachineById(machineId);
  expect(existingMachine).toBeDefined();
  expect(existingMachine!.deletedAt).toBeNull();

  await openAndConfirmAlertDialog(
    page,
    (await findTableRowByText(tableMaintenanceMachine, machineName)).getByTestId(BUTTON_DELETE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );

  await expectSingleSuccessToast(page, MACHINE_DELETED_MESSAGE);
  await expect(tableMaintenanceMachine.getByText(machineName, { exact: true })).not.toBeVisible();

  expect((await getMachineById(machineId))?.deletedAt).toBeInstanceOf(Date);
}
