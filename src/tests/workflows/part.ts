import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { getPartById } from "@/db/functions/part";
import {
  BUTTON_CREATE_PART_COMPONENT_TEST_ID,
  BUTTON_CREATE_PART_FEATURE_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  DIALOG_CREATE_PART_COMPONENT_TEST_ID,
  DIALOG_CREATE_PART_FEATURE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_EDIT_PART_PRICE_TEST_ID,
  FORM_PART_TEST_ID,
  INPUT_CREATE_PART_COMPONENT_QUANTITY_TEST_ID,
  PICKER_CREATE_PART_COMPONENT_TEST_ID,
  TABLE_PART_COMPONENTS_TEST_ID,
  TABLE_PART_FEATURES_TEST_ID,
  TABLE_PART_TEST_ID,
} from "@/lib/test-ids";
import {
  PART_COMPONENT_CREATED_MESSAGE,
  PART_COMPONENT_DELETED_MESSAGE,
  PART_DELETED_MESSAGE,
  PART_FEATURE_CREATED_MESSAGE,
  PART_FEATURE_DELETED_MESSAGE,
  PART_FEATURE_FORM_LABEL,
} from "@/messages/part";
import { closeDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import { openPartPicker } from "@/tests/utils/components/picker";
import { getEditableCellById, getTableRowByTestId } from "@/tests/utils/components/table";
import { expectSingleSuccessOrErrorToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { getPartComponentsOfPart, getPartFeaturesOfPart } from "@/tests/utils/db-readers";
import { expectRejectedToast } from "@/tests/utils/errors-log";
import { getMockActivePartSetsOfPart } from "@/tests/utils/mock-data-utils";
import { PartTab } from "@/types";

export async function workflowDeletePart(
  page: Page,
  partId: number,
  expectedErrorMessage?: string,
  { isPageOpen = false } = {},
) {
  const rowPart = getTableRowByTestId(page.getByTestId(TABLE_PART_TEST_ID), partId);
  if (!isPageOpen) await page.goto("/part");
  await expect(rowPart).toBeVisible();
  expect((await getPartById(partId))?.deletedAt).toBeNull();

  await openAndConfirmAlertDialog(
    page,
    rowPart.getByTestId(BUTTON_DELETE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );

  if (expectedErrorMessage !== undefined) {
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: expectedErrorMessage,
      procedurePath: "part.delete",
    });
    await expect(rowPart).toBeVisible();
    expect((await getPartById(partId))?.deletedAt).toBeNull();
    return;
  }
  await expectSingleSuccessToast(page, PART_DELETED_MESSAGE);
  await expect(rowPart).not.toBeVisible();
  expect((await getPartById(partId))?.deletedAt).toBeInstanceOf(Date);
}

export async function workflowOpenAndCloseEditPartPrice(page: Page, tablePartPrices: Locator, partPriceId: number) {
  const dialogEditPartPrice = page.getByTestId(DIALOG_EDIT_PART_PRICE_TEST_ID);
  await getTableRowByTestId(tablePartPrices, partPriceId).getByTestId(BUTTON_EDIT_TEST_ID).click();
  await expect(dialogEditPartPrice).toBeVisible();
  await closeDialog(dialogEditPartPrice);
}

export async function gotoPartComponents(page: Page, partId: number) {
  await page.goto(`/part/${partId}?tab=${PartTab.Components}`);
  const formPart = page.getByTestId(FORM_PART_TEST_ID);
  await assertFormLoaded(formPart);
  return formPart.getByTestId(TABLE_PART_COMPONENTS_TEST_ID);
}

export async function getPartComponentQuantity(parentPartId: number, componentPartId: number) {
  return (await getPartComponentsOfPart(parentPartId)).find(
    (partComponent) => partComponent.componentPartId === componentPartId,
  )?.quantity;
}

type TPartComponentInput = { parentPartId: number; componentPartId: number; quantity: number };

export async function workflowSubmitPartComponent(
  page: Page,
  { parentPartId, componentPartId, quantity }: TPartComponentInput,
) {
  const tablePartComponents = await gotoPartComponents(page, parentPartId);
  await page.getByTestId(FORM_PART_TEST_ID).getByTestId(BUTTON_CREATE_PART_COMPONENT_TEST_ID).click();
  const dialog = page.getByTestId(DIALOG_CREATE_PART_COMPONENT_TEST_ID);
  await expect(dialog).toBeVisible();
  const { dialogPickerPartContent, tablePickerPart } = await openPartPicker(
    page,
    dialog.getByTestId(PICKER_CREATE_PART_COMPONENT_TEST_ID),
  );
  await getTableRowByTestId(tablePickerPart, componentPartId).getByTestId(BUTTON_SUCCESS_TEST_ID).click();
  await expect(dialogPickerPartContent).not.toBeVisible();
  await dialog.getByTestId(INPUT_CREATE_PART_COMPONENT_QUANTITY_TEST_ID).pressSequentially(String(quantity));
  await dialog.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
  return { dialog, tablePartComponents };
}

export async function workflowCreatePartComponent(
  page: Page,
  partComponent: TPartComponentInput,
  expectedErrorMessage?: string,
) {
  const { parentPartId, componentPartId, quantity } = partComponent;
  const previousQuantity = await getPartComponentQuantity(parentPartId, componentPartId);
  const { dialog, tablePartComponents } = await workflowSubmitPartComponent(page, partComponent);
  await expectSingleSuccessOrErrorToast(page, PART_COMPONENT_CREATED_MESSAGE, expectedErrorMessage);

  if (expectedErrorMessage !== undefined) {
    await expect(dialog).toBeVisible();
    expect(await getPartComponentQuantity(parentPartId, componentPartId)).toBe(previousQuantity);
    return;
  }
  await expect(dialog).toBeHidden();
  await expect(getEditableCellById(getTableRowByTestId(tablePartComponents, componentPartId), "quantity")).toHaveValue(
    String(quantity),
  );
  expect(await getPartComponentQuantity(parentPartId, componentPartId)).toBe(quantity);
}

export async function workflowDeletePartComponent(page: Page, parentPartId: number, componentPartId: number) {
  const tablePartComponents = await gotoPartComponents(page, parentPartId);
  const rowPartComponent = getTableRowByTestId(tablePartComponents, componentPartId);
  await openAndConfirmAlertDialog(
    page,
    rowPartComponent.getByTestId(BUTTON_DELETE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );
  await expectSingleSuccessToast(page, PART_COMPONENT_DELETED_MESSAGE);
  await expect(rowPartComponent).toHaveCount(0);
  expect(await getPartComponentQuantity(parentPartId, componentPartId)).toBeUndefined();
}

// A component of an active set cannot be deleted, so it is taken out of the sets of the mock data first
export async function workflowRemovePartFromActiveSets(page: Page, partId: number) {
  for (const partSet of getMockActivePartSetsOfPart(partId)) {
    await workflowDeletePartComponent(page, partSet.id, partId);
  }
}

async function gotoPartFeatures(page: Page, partId: number) {
  await page.goto(`/part/${partId}?tab=${PartTab.Blueprints}`);
  const formPart = page.getByTestId(FORM_PART_TEST_ID);
  await assertFormLoaded(formPart);
  return formPart.getByTestId(TABLE_PART_FEATURES_TEST_ID);
}

export async function workflowCreatePartFeature(page: Page, partId: number, feature: string) {
  await gotoPartFeatures(page, partId);
  await page.getByTestId(FORM_PART_TEST_ID).getByTestId(BUTTON_CREATE_PART_FEATURE_TEST_ID).click();
  const dialogCreatePartFeature = page.getByTestId(DIALOG_CREATE_PART_FEATURE_TEST_ID);
  await expect(dialogCreatePartFeature).toBeVisible();
  await getFormInputByLabel(dialogCreatePartFeature, PART_FEATURE_FORM_LABEL).fill(feature);
  await dialogCreatePartFeature.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
  await expect(dialogCreatePartFeature).toBeHidden();
  await expectSingleSuccessToast(page, PART_FEATURE_CREATED_MESSAGE);
  const createdFeature = (await getPartFeaturesOfPart(partId)).find((partFeature) => partFeature.feature === feature);
  expect(createdFeature).toBeDefined();
  return createdFeature!;
}

export async function workflowDeletePartFeature(
  page: Page,
  partId: number,
  partFeatureId: number,
  expectedErrorMessage?: string,
) {
  const tablePartFeatures = await gotoPartFeatures(page, partId);
  await openAndConfirmAlertDialog(
    page,
    getTableRowByTestId(tablePartFeatures, partFeatureId).getByTestId(BUTTON_DELETE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );
  await expectSingleSuccessOrErrorToast(page, PART_FEATURE_DELETED_MESSAGE, expectedErrorMessage);
  const isDeleted = (await getPartFeaturesOfPart(partId)).every((partFeature) => partFeature.id !== partFeatureId);
  expect(isDeleted).toBe(expectedErrorMessage === undefined);
  await expect(getTableRowByTestId(tablePartFeatures, partFeatureId)).toHaveCount(
    expectedErrorMessage === undefined ? 0 : 1,
  );
}
