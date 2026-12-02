import { expect } from "@playwright/test";

import { UserMode } from "@/contexts/app-context";
import { getMachineById } from "@/db/functions/machine";
import { getProductionOrderById } from "@/db/functions/production-order";
import { dbTableQualityCheck } from "@/db/schema";
import {
  BUTTON_START_PRODUCTION_ORDER_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  FORM_MACHINE_PRODUCTION_ORDER_TEST_ID,
  TABLE_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  TR_NO_DATA_TEST_ID,
} from "@/lib/test-ids";
import { NOTES_LABEL } from "@/messages/common";
import { PART_FEATURE_CHECKED_DELETE_ERROR_MESSAGE } from "@/messages/part";
import {
  PRODUCTION_ORDER_ASSIGNED_MESSAGE,
  PRODUCTION_ORDER_EDITED_MESSAGE,
  QUALITY_CHECK_SAVED_MESSAGE,
} from "@/messages/production-order";
import { ProductionOrderStatus } from "@/schemas/production-order";
import { DAY_IN_MS } from "@/tests/mock-data";
import { InputElementType, getFormInputByLabel } from "@/tests/utils/components/form";
import { getTableRowByTestId } from "@/tests/utils/components/table";
import { expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { getMachineProductionOrderQueue } from "@/tests/utils/db-readers";
import { expectRejectedMutation } from "@/tests/utils/errors-log";
import { test } from "@/tests/utils/fixtures";
import { workflowCreatePartFeature, workflowDeletePartFeature } from "@/tests/workflows/part";
import {
  gotoProductionOrdersWithStatuses,
  workflowDeleteProductionOrder,
  workflowOpenProduction,
  workflowRestoreProductionOrder,
  workflowRunProductionOrderOnMachines,
  workflowStartProductionOrderFromQueue,
  workflowStopActiveProductionOrder,
} from "@/tests/workflows/production";
import {
  assertQualityControlTable,
  getDbQualityControl,
  getMockQualityControl,
  getQualityControlLocators,
  gotoQualityControl,
  groupChecksByDate,
  otherMachine,
  qualityControlMachine,
  qualityControlProductionOrder,
  queuedProductionOrderWithoutFeatures,
  workflowCreateQualityCheck,
  workflowFillQualityCheck,
} from "@/tests/workflows/quality-control";

const { id: productionOrderId, partId } = qualityControlProductionOrder;
const { features } = getMockQualityControl(productionOrderId);
const [firstFeature] = features;

test("a machine that loses its active production order to an administrator picks the next one clean", async ({
  page,
  openPage,
}) => {
  const adminPage = await openPage({ userMode: UserMode.Admin });
  const { buttonCreate, table } = getQualityControlLocators(page);
  const dialogQueue = page.getByTestId(DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID);
  await workflowOpenProduction(page, qualityControlMachine);
  await workflowFillQualityCheck(page, 7);

  await gotoProductionOrdersWithStatuses(adminPage, [
    ProductionOrderStatus.Pending,
    ProductionOrderStatus.InProduction,
  ]);
  await workflowDeleteProductionOrder(adminPage, productionOrderId);

  await expect(table).toHaveCount(0);
  await expect(dialogQueue).toBeVisible();
  await getTableRowByTestId(
    dialogQueue.getByTestId(TABLE_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID),
    queuedProductionOrderWithoutFeatures.id,
  )
    .getByTestId(BUTTON_START_PRODUCTION_ORDER_TEST_ID)
    .click();
  await expectSingleSuccessToast(page, PRODUCTION_ORDER_ASSIGNED_MESSAGE);
  await expect(table.getByTestId(TR_NO_DATA_TEST_ID)).toBeVisible();
  await expect(buttonCreate).toBeDisabled();
  expect((await getMachineById(qualityControlMachine.id))?.activeProductionOrderId).toBe(
    queuedProductionOrderWithoutFeatures.id,
  );

  // Restoring the order does not queue it again, so the machine keeps working on the other one
  await workflowRestoreProductionOrder(adminPage, productionOrderId);
  expect((await getMachineProductionOrderQueue(qualityControlMachine.id)).map((po) => po.id)).toEqual([
    queuedProductionOrderWithoutFeatures.id,
  ]);
  await expect(table.getByTestId(TR_NO_DATA_TEST_ID)).toBeVisible();
  await expect(buttonCreate).toBeDisabled();
});

test("what a machine has filled in survives an administrator editing its active production order", async ({
  page,
  openPage,
}) => {
  const adminPage = await openPage({ userMode: UserMode.Admin });
  const { buttonConfirm, inputQuantity } = getQualityControlLocators(page);
  const newNotes = "Notas editadas por el administrador";
  await workflowOpenProduction(page, qualityControlMachine);
  await workflowFillQualityCheck(page, 7);

  await adminPage.goto(`/production-order/${productionOrderId}`);
  const inputNotes = getFormInputByLabel(adminPage, NOTES_LABEL, InputElementType.Textarea);
  await inputNotes.fill(newNotes);
  await adminPage.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
  await expectSingleSuccessToast(adminPage, PRODUCTION_ORDER_EDITED_MESSAGE);
  expect((await getProductionOrderById(productionOrderId))?.notes).toBe(newNotes);

  await expect(
    getFormInputByLabel(
      page.getByTestId(FORM_MACHINE_PRODUCTION_ORDER_TEST_ID),
      NOTES_LABEL,
      InputElementType.Textarea,
    ),
  ).toHaveValue(newNotes);
  await expect(inputQuantity).toHaveValue("7");

  await buttonConfirm.click();
  await expectSingleSuccessToast(page, QUALITY_CHECK_SAVED_MESSAGE);
  const { checks } = await getDbQualityControl(productionOrderId);
  expect(checks.slice(-features.length).map(({ ok, partFeatureId }) => ({ ok, partFeatureId }))).toEqual(
    features.map((feature) => ({ ok: true, partFeatureId: feature.id })),
  );
});

test("a machine and an administrator see the checks another machine registers as they happen", async ({
  page,
  openPage,
}) => {
  const adminPage = await openPage({ userMode: UserMode.Admin });
  const machinePage = await openPage({ userMode: UserMode.Admin });
  await workflowRunProductionOrderOnMachines(machinePage, productionOrderId, [otherMachine]);
  await workflowOpenProduction(page, qualityControlMachine);
  await gotoQualityControl(adminPage, productionOrderId);
  await assertQualityControlTable(adminPage, getMockQualityControl(productionOrderId), { editable: false });

  await workflowCreateQualityCheck(machinePage, 11);
  const afterRemoteIssue = await getDbQualityControl(productionOrderId);
  await assertQualityControlTable(page, afterRemoteIssue, { editable: true });
  await assertQualityControlTable(adminPage, afterRemoteIssue, { editable: false });

  await workflowCreateQualityCheck(page, 3);
  const afterBothChecks = await getDbQualityControl(productionOrderId);
  const newBatches = groupChecksByDate(
    afterBothChecks.checks.slice(getMockQualityControl(productionOrderId).checks.length),
  );
  expect(newBatches.map(({ producedQuantity }) => producedQuantity)).toEqual([11, 3]);
  expect(newBatches.map(({ results }) => [...results.values()].map(({ ok }) => ok))).toEqual([
    features.map(() => true),
    features.map(() => true),
  ]);
  for (const anyPage of [page, machinePage, adminPage]) {
    await assertQualityControlTable(anyPage, afterBothChecks, { editable: anyPage !== adminPage });
  }
});

test("two machines registering a check of the same production order at the same time keep both", async ({
  db,
  page,
  openPage,
}) => {
  // Dated ahead of the clock, so both saves are dated after it and would share a date unless they take turns
  const latestCheckedAt = new Date(Date.now() + DAY_IN_MS);
  await db.insert(dbTableQualityCheck).values(
    features.map((feature) => ({
      checkedAt: latestCheckedAt,
      ok: true,
      partFeatureId: feature.id,
      producedQuantity: 1,
      productionOrderId,
    })),
  );
  const machinePage = await openPage({ userMode: UserMode.Admin });
  await workflowRunProductionOrderOnMachines(machinePage, productionOrderId, [otherMachine]);
  await workflowOpenProduction(page, qualityControlMachine);
  const { checks: checksBefore } = await getDbQualityControl(productionOrderId);

  await Promise.all([workflowCreateQualityCheck(page, 3), workflowCreateQualityCheck(machinePage, 11)]);

  const afterChecks = await getDbQualityControl(productionOrderId);
  const newBatches = groupChecksByDate(afterChecks.checks.slice(checksBefore.length));
  expect(newBatches.map(({ producedQuantity }) => producedQuantity).sort((a, b) => a - b)).toEqual([3, 11]);
  for (const batch of newBatches) {
    expect([...batch.results.keys()].sort((a, b) => a - b)).toEqual(features.map((feature) => feature.id));
  }
  for (const anyPage of [page, machinePage]) {
    await assertQualityControlTable(anyPage, afterChecks, { editable: true });
  }
});

test("a machine keeps its table and its open dialog when another machine stops the same production order", async ({
  page,
  openPage,
}) => {
  const machinePage = await openPage({ userMode: UserMode.Admin });
  const { buttonConfirm, inputQuantity } = getQualityControlLocators(page);
  await workflowRunProductionOrderOnMachines(machinePage, productionOrderId, [otherMachine]);
  await workflowOpenProduction(page, qualityControlMachine);
  await workflowFillQualityCheck(page, 4);

  await workflowStopActiveProductionOrder(machinePage, {
    expectedStatus: ProductionOrderStatus.InProduction,
    machine: otherMachine,
    producedQuantity: 0,
  });

  expect((await getMachineById(qualityControlMachine.id))?.activeProductionOrderId).toBe(productionOrderId);
  // The open dialog hides the table from the accessibility tree, so it is checked once the check is saved
  await expect(inputQuantity).toHaveValue("4");
  await buttonConfirm.click();
  await expectSingleSuccessToast(page, QUALITY_CHECK_SAVED_MESSAGE);
  await assertQualityControlTable(page, await getDbQualityControl(productionOrderId), { editable: true });
});

test("a machine follows the features an administrator adds and removes while it checks", async ({ page, openPage }) => {
  const adminPage = await openPage({ userMode: UserMode.Admin });
  await workflowOpenProduction(page, qualityControlMachine);

  const createdFeature = await workflowCreatePartFeature(adminPage, partId, "Característica remota");
  await assertQualityControlTable(page, await getDbQualityControl(productionOrderId), { editable: true });

  await workflowDeletePartFeature(adminPage, partId, createdFeature.id);
  await assertQualityControlTable(page, await getDbQualityControl(productionOrderId), { editable: true });

  await workflowCreateQualityCheck(page, 5);
  const { checks } = await getDbQualityControl(productionOrderId);
  expect(checks.slice(getMockQualityControl(productionOrderId).checks.length)).toEqual(
    features.map((feature) =>
      expect.objectContaining({ ok: true, partFeatureId: feature.id, producedQuantity: 5, productionOrderId }),
    ),
  );
});

test("an administrator cannot remove a feature that has checks, and the machine keeps seeing it", async ({
  page,
  openPage,
}) => {
  const adminPage = await openPage({ userMode: UserMode.Admin });
  await workflowOpenProduction(page, qualityControlMachine);

  await workflowDeletePartFeature(adminPage, partId, firstFeature.id, PART_FEATURE_CHECKED_DELETE_ERROR_MESSAGE);
  expectRejectedMutation({
    code: "BAD_REQUEST",
    message: PART_FEATURE_CHECKED_DELETE_ERROR_MESSAGE,
    procedurePath: "partFeature.delete",
  });

  await assertQualityControlTable(page, getMockQualityControl(productionOrderId), { editable: true });
  await workflowCreateQualityCheck(page, 5);
});

test("a machine open in two places follows the production orders started from the other one", async ({
  page,
  openPage,
}) => {
  const otherPlace = await openPage({ userMode: UserMode.Machine });
  const { buttonCreate, table } = getQualityControlLocators(page);
  await workflowOpenProduction(page, qualityControlMachine);

  await workflowStopActiveProductionOrder(otherPlace, {
    expectedStatus: ProductionOrderStatus.Pending,
    machine: qualityControlMachine,
    producedQuantity: 0,
  });
  await expect(table).toHaveCount(0);
  await expect(page.getByTestId(DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID)).toBeVisible();

  await workflowStartProductionOrderFromQueue(
    otherPlace,
    qualityControlMachine,
    queuedProductionOrderWithoutFeatures.id,
  );
  await expect(page.getByTestId(DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID)).toBeHidden();
  await expect(table.getByTestId(TR_NO_DATA_TEST_ID)).toBeVisible();
  await expect(buttonCreate).toBeDisabled();

  await workflowStopActiveProductionOrder(otherPlace, {
    expectedStatus: ProductionOrderStatus.Pending,
    machine: qualityControlMachine,
    producedQuantity: 0,
  });
  await workflowStartProductionOrderFromQueue(otherPlace, qualityControlMachine, productionOrderId);
  await assertQualityControlTable(page, getMockQualityControl(productionOrderId), { editable: true });
});
