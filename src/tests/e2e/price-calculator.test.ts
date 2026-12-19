import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { eq } from "drizzle-orm";

import { dbTableMaterial, dbTablePartPriceEstimator } from "@/db/schema";
import { formatMillimeters, formatPrice, formatPricePerKilo } from "@/lib/formatters";
import type { EstimatorMaterial, EstimatorValues } from "@/lib/part-price-estimator";
import { DEFAULT_ESTIMATION_QUANTITIES, getEstimation, roundPrice } from "@/lib/part-price-estimator";
import {
  BUTTON_CREATE_PART_COMPONENT_TEST_ID,
  BUTTON_CREATE_PART_FEATURE_TEST_ID,
  BUTTON_LINK_CALCULATE_PART_PRICE_TEST_ID,
  BUTTON_LINK_CALCULATE_PRICE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  CARD_CREATE_PART_PRICE_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  COMBOBOX_ESTIMATOR_MATERIAL_TEST_ID,
  CUSTOM_TEST_ID,
  DIALOG_CREATE_PART_COMPONENT_TEST_ID,
  DIALOG_CREATE_PART_FEATURE_TEST_ID,
  FORM_PART_PRICE_ESTIMATOR_TEST_ID,
  FORM_PART_TEST_ID,
  INPUT_ESTIMATOR_COATING_COST_TEST_ID,
  INPUT_ESTIMATOR_PARTS_PER_HOUR_TEST_ID,
  INPUT_ESTIMATOR_PART_LENGTH_TEST_ID,
  INPUT_ESTIMATOR_PRICE_PER_HOUR_TEST_ID,
  INPUT_ESTIMATOR_QUANTITY_TEST_ID,
  INPUT_ESTIMATOR_SECOND_OPERATION_COST_TEST_ID,
  INPUT_ESTIMATOR_SETUP_TIME_TEST_ID,
  INPUT_ESTIMATOR_TRANSPORT_PERCENTAGE_TEST_ID,
  INPUT_ESTIMATOR_UNEXPECTED_PERCENTAGE_TEST_ID,
  INPUT_ESTIMATOR_WASTE_PERCENTAGE_TEST_ID,
  TABLE_ESTIMATOR_MATERIAL_TEST_ID,
  TABLE_ESTIMATOR_PENDING_PART_PRICES_TEST_ID,
  TABLE_ESTIMATOR_SALE_PRICES_TEST_ID,
  TABLE_PART_PRICES_TEST_ID,
  TABLE_PENDING_PART_PRICE_TEST_ID,
} from "@/lib/test-ids";
import { INACTIVE_MATERIAL_DELETED_MESSAGE } from "@/messages/material";
import {
  ESTIMATOR_MACHINE_SETUP_LABEL,
  SAVE_NEW_PRICE_LABEL,
  SAVE_PENDING_PRICE_LABEL,
  SELECT_MATERIAL_MESSAGE,
  PRICE_SAVED_MESSAGE,
} from "@/messages/part-price";
import {
  mockClients,
  mockCoatings,
  mockMaterials,
  mockPartPriceEstimators,
  mockPartPrices,
  mockParts,
  mockRawMaterials,
  mockShapes,
} from "@/tests/mock-data";
import { assertComboboxValue, selectComboboxOption } from "@/tests/utils/components/combobox";
import { assertFormLoaded, getInvalidFields } from "@/tests/utils/components/form";
import {
  assertTableRowCount,
  getTableNoDataRow,
  getTableRowByTestId,
  getTableRows,
} from "@/tests/utils/components/table";
import { expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { getPartPriceById, getPartPriceEstimatorByPartId, getPartPricesByPartId } from "@/tests/utils/db-readers";
import { expectRejectedToast } from "@/tests/utils/errors-log";
import { test } from "@/tests/utils/fixtures";
import { holdRequestWhile } from "@/tests/utils/trpc";
import { getMockPartMaterials } from "@/tests/workflows/material";
import { deleteDbMaterialLots } from "@/tests/workflows/material-lot";
import { PartTab } from "@/types";
import type { BasePart } from "@/types/part";

const activeParts = mockParts.filter((part) => part.deletedAt === null);
const getPendingPartPrices = (part: BasePart) =>
  mockPartPrices.filter((partPrice) => partPrice.partId === part.id && partPrice.price === null);

let formEstimator: Locator;
let tableSalePrices: Locator;
let tableEstimatorPendingPartPrices: Locator;

test.beforeEach(({ page }) => {
  formEstimator = page.getByTestId(FORM_PART_PRICE_ESTIMATOR_TEST_ID);
  tableSalePrices = formEstimator.getByTestId(TABLE_ESTIMATOR_SALE_PRICES_TEST_ID);
  tableEstimatorPendingPartPrices = formEstimator.getByTestId(TABLE_ESTIMATOR_PENDING_PART_PRICES_TEST_ID);
});

async function fillPercentage(input: Locator, value: string) {
  await input.clear();
  await input.pressSequentially(value);
}

function getSalePriceRow(testId: string): Locator {
  return tableSalePrices.locator(`tr[data-testid='${testId}']`);
}

async function expectInputValue(input: Locator, value: string | number | null, suffix?: string) {
  if (value === null) {
    await expect(input).toHaveValue("");
    return;
  }
  const formattedValue = String(value).replace(".", ",");
  await expect(input).toHaveValue(
    suffix === undefined ? formattedValue : new RegExp(`^${formattedValue}\\s${suffix}$`),
  );
}

function getMockEstimator(part: BasePart) {
  const estimator = mockPartPriceEstimators.find((mockEstimator) => mockEstimator.partId === part.id)!;
  const material = mockMaterials.find((mockMaterial) => mockMaterial.id === estimator.materialId);
  const rawMaterial = mockRawMaterials.find((mockRawMaterial) => mockRawMaterial.id === material?.rawMaterialId);
  const shape = mockShapes.find((mockShape) => mockShape.id === material?.shapeId);
  const estimatorMaterial: EstimatorMaterial | undefined =
    material && rawMaterial && shape
      ? {
          rawMaterial: { density: rawMaterial.density, price: rawMaterial.price },
          shape: { name: shape.name },
          width: material.width,
        }
      : undefined;
  const values: EstimatorValues = {
    coatingCost: estimator.coatingCost,
    machinePricePerHour: estimator.machinePricePerHour,
    machineSetupTimeMinutes: estimator.machineSetupTimeMinutes,
    materialCost: estimator.materialCost,
    otherCost: estimator.otherCost,
    partLength: estimator.partLength,
    partsPerHour: estimator.partsPerHour,
    secondOperationCost: estimator.secondOperationCost,
    transportPercentage: estimator.transportPercentage,
    unexpectedPercentage: estimator.unexpectedPercentage,
    wastePercentage: estimator.wastePercentage,
  };
  return { estimator, estimatorMaterial, material, rawMaterial, shape, values };
}

async function expectSalePriceRow(
  testId: string,
  quantity: number,
  values: EstimatorValues,
  estimatorMaterial: EstimatorMaterial | undefined,
) {
  const { materialCost, productionCost, othersCost, basePrice } = getEstimation(values, estimatorMaterial, quantity);
  const formatOptionalPrice = (price: number | null) => (price === null ? "" : formatPrice(price));
  const cells = getSalePriceRow(testId).getByRole("cell");
  await expect(cells.nth(1)).toHaveText(formatOptionalPrice(materialCost));
  await expect(cells.nth(2)).toHaveText(formatOptionalPrice(productionCost));
  await expect(cells.nth(3)).toHaveText(formatPrice(othersCost));
  await expect(cells.nth(4)).toHaveText(formatOptionalPrice(basePrice));
  await expect(cells.nth(6)).toHaveText(formatOptionalPrice(basePrice === null ? null : basePrice * 1.21));
  return basePrice;
}

test("list the parts with pending prices and open the calculator from there", async ({ page }) => {
  const partsWithPendingPrices = activeParts.filter((part) => getPendingPartPrices(part).length > 0);
  expect(partsWithPendingPrices.length, "Wrong test set up: Some Artículo should have pending prices").toBeGreaterThan(
    0,
  );
  expect(partsWithPendingPrices.length, "Wrong test set up: Some Artículo should have no pending prices").toBeLessThan(
    activeParts.length,
  );
  const tablePendingPartPrice = page.getByTestId(TABLE_PENDING_PART_PRICE_TEST_ID);

  for (const part of partsWithPendingPrices) {
    await page.goto("/price-calculator");
    await assertTableRowCount(tablePendingPartPrice, partsWithPendingPrices.length);
    // Artículos whose prices are all calculated or that have none are not listed
    for (const otherPart of mockParts) {
      await expect(getTableRowByTestId(tablePendingPartPrice, otherPart.id)).toHaveCount(
        partsWithPendingPrices.includes(otherPart) ? 1 : 0,
      );
    }

    await getTableRowByTestId(tablePendingPartPrice, part.id)
      .getByTestId(BUTTON_LINK_CALCULATE_PART_PRICE_TEST_ID)
      .click();

    await expect(page).toHaveURL(`/price-calculator/${part.id}`);
    await assertFormLoaded(formEstimator);
    await assertTableRowCount(tableEstimatorPendingPartPrices, getPendingPartPrices(part).length);
  }
});

for (const part of activeParts.filter((activePart) =>
  mockPartPriceEstimators.some((estimator) => estimator.partId === activePart.id),
)) {
  test(`the price calculator of the Artículo ${part.id}`, async ({ page, toasts }) => {
    const { estimator, estimatorMaterial, material, rawMaterial, shape, values } = getMockEstimator(part);
    const coating = mockCoatings.find((mockCoating) => mockCoating.id === part.coatingId);
    const pendingPartPrices = getPendingPartPrices(part);

    await page.goto(`/price-calculator/${part.id}`);
    await assertFormLoaded(formEstimator);

    await test.step("the estimator is filled with the saved values", async () => {
      await expectInputValue(page.locator(`#${INPUT_ESTIMATOR_PART_LENGTH_TEST_ID}`), estimator.partLength, "mm");
      await expectInputValue(
        page.locator(`#${INPUT_ESTIMATOR_WASTE_PERCENTAGE_TEST_ID}`),
        estimator.wastePercentage,
        "%",
      );
      await expectInputValue(
        page.locator(`#${INPUT_ESTIMATOR_SETUP_TIME_TEST_ID}`),
        estimator.machineSetupTimeMinutes,
        "min",
      );
      await expectInputValue(page.locator(`#${INPUT_ESTIMATOR_PARTS_PER_HOUR_TEST_ID}`), estimator.partsPerHour);
      await expectInputValue(
        page.locator(`#${INPUT_ESTIMATOR_UNEXPECTED_PERCENTAGE_TEST_ID}`),
        estimator.unexpectedPercentage,
        "%",
      );
      await expectInputValue(
        page.locator(`#${INPUT_ESTIMATOR_TRANSPORT_PERCENTAGE_TEST_ID}`),
        estimator.transportPercentage,
        "%",
      );
      await expectInputValue(page.locator(`#${INPUT_ESTIMATOR_COATING_COST_TEST_ID}`), estimator.coatingCost, "€");
      await expectInputValue(
        page.locator(`#${INPUT_ESTIMATOR_PRICE_PER_HOUR_TEST_ID}`),
        estimator.machinePricePerHour,
        "€",
      );
    });

    await test.step("the material details are shown in a table", async () => {
      const tableMaterial = formEstimator.getByTestId(TABLE_ESTIMATOR_MATERIAL_TEST_ID);
      if (material === undefined) {
        await expect(getTableNoDataRow(tableMaterial)).toHaveText(SELECT_MATERIAL_MESSAGE);
        return;
      }
      const cells = getTableRows(tableMaterial).first().getByRole("cell");
      await expect(cells.nth(0)).toHaveText(rawMaterial!.name);
      await expect(cells.nth(1)).toHaveText(shape!.name);
      await expect(cells.nth(2)).toHaveText(formatMillimeters(material.width));
      await expect(cells.nth(3)).toHaveText(formatPricePerKilo(rawMaterial!.price));
    });

    await test.step("the coating is shown next to the other costs", async () => {
      await (coating === undefined
        ? expect(formEstimator).not.toContainText("Recubrimiento: ")
        : expect(formEstimator).toContainText(`Recubrimiento: ${coating.name}`));
      await expect(formEstimator.locator("label:text-is('Recubrimiento')")).toBeVisible();
    });

    await test.step("unexpected, transport and machine setup times are not required", async () => {
      await expect(formEstimator.locator("label:text-is('Imprevistos') svg")).toHaveCount(0);
      await expect(formEstimator.locator("label:text-is('Transporte') svg")).toHaveCount(0);
      await expect(formEstimator.locator(`label:text-is('${ESTIMATOR_MACHINE_SETUP_LABEL}') svg`)).toHaveCount(0);
      await expect(formEstimator.locator("label:text-is('Desperdicio') svg")).toHaveCount(1);
    });

    await test.step("the sale prices are calculated for the default quantities", async () => {
      for (const quantity of DEFAULT_ESTIMATION_QUANTITIES) {
        await expectSalePriceRow(String(quantity), quantity, values, estimatorMaterial);
      }
    });

    await test.step("typing the quantity of every pending part price selects it", async () => {
      const inputQuantity = getSalePriceRow(CUSTOM_TEST_ID).locator(`#${INPUT_ESTIMATOR_QUANTITY_TEST_ID}`);
      for (const pendingPartPrice of pendingPartPrices) {
        const expectedPartPrice = pendingPartPrices.find(({ quantity }) => quantity === pendingPartPrice.quantity)!;
        await inputQuantity.clear();
        await inputQuantity.pressSequentially(String(pendingPartPrice.quantity));

        await expect(
          getTableRowByTestId(tableEstimatorPendingPartPrices, expectedPartPrice.id).getByRole("radio"),
        ).toBeChecked();
        await expect(tableEstimatorPendingPartPrices.getByRole("radio", { checked: true })).toHaveCount(1);
        await expect(formEstimator.getByTestId(BUTTON_SUBMIT_TEST_ID)).toHaveText(SAVE_PENDING_PRICE_LABEL);
      }
    });

    await test.step("the prices tab does not offer to calculate or create prices", async () => {
      await page.goto(`/price-calculator/${part.id}?tab=${PartTab.Prices}`);

      const formPart = page.getByTestId(FORM_PART_TEST_ID);
      await assertFormLoaded(formPart);

      await expect(formPart.getByTestId(TABLE_PART_PRICES_TEST_ID)).toBeVisible();
      await expect(formPart.getByTestId(BUTTON_LINK_CALCULATE_PRICE_TEST_ID)).toHaveCount(0);
      await expect(formPart.getByTestId(CARD_CREATE_PART_PRICE_TEST_ID)).toHaveCount(0);
    });

    await test.step("features and components can be added to the part", async () => {
      for (const [tab, buttonTestId, dialogTestId] of [
        [PartTab.Blueprints, BUTTON_CREATE_PART_FEATURE_TEST_ID, DIALOG_CREATE_PART_FEATURE_TEST_ID],
        [PartTab.Components, BUTTON_CREATE_PART_COMPONENT_TEST_ID, DIALOG_CREATE_PART_COMPONENT_TEST_ID],
      ]) {
        await page.goto(`/price-calculator/${part.id}?tab=${tab}`);
        await page.getByTestId(FORM_PART_TEST_ID).getByTestId(buttonTestId).click();
        await expect(page.getByTestId(dialogTestId)).toBeVisible();
      }
    });

    // Without a base price, as for a Material whose cost cannot be calculated, no price can be saved
    const assertPriceCannotBeSaved = async () => {
      await expect(formEstimator.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
      expect(await getPartPricesByPartId(part.id)).toEqual(partPricesBefore);
    };
    let partPricesBefore = await getPartPricesByPartId(part.id);

    await test.step("save every pending part price", async () => {
      let savedPartPriceCount = 0;
      for (const pendingPartPrice of pendingPartPrices) {
        await page.goto(`/price-calculator/${part.id}`);
        await assertFormLoaded(formEstimator);
        await assertTableRowCount(tableEstimatorPendingPartPrices, pendingPartPrices.length - savedPartPriceCount);

        await getTableRowByTestId(tableEstimatorPendingPartPrices, pendingPartPrice.id).getByRole("radio").click();
        const customRow = getSalePriceRow(CUSTOM_TEST_ID);
        await expect(customRow.locator(`#${INPUT_ESTIMATOR_QUANTITY_TEST_ID}`)).toHaveValue(
          String(pendingPartPrice.quantity),
        );

        const basePrice = await expectSalePriceRow(
          CUSTOM_TEST_ID,
          pendingPartPrice.quantity!,
          values,
          estimatorMaterial,
        );
        partPricesBefore = await getPartPricesByPartId(part.id);
        if (basePrice === null) {
          await assertPriceCannotBeSaved();
          continue;
        }

        await formEstimator.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
        savedPartPriceCount++;

        await expectSingleSuccessToast(page, PRICE_SAVED_MESSAGE);

        expect(await getPartPriceById(pendingPartPrice.id)).toMatchObject({
          clientId: pendingPartPrice.clientId,
          price: roundPrice(basePrice),
          quantity: pendingPartPrice.quantity,
        });
        expect(await getPartPricesByPartId(part.id)).toHaveLength(
          mockPartPrices.filter((partPrice) => partPrice.partId === part.id).length,
        );

        const dbEstimator = await getPartPriceEstimatorByPartId(part.id);
        expect(dbEstimator?.machinePricePerHour).toBe(estimator.machinePricePerHour);
        expect(dbEstimator?.wastePercentage).toBe(estimator.wastePercentage);
      }
    });

    await test.step("save a new part price for every client", async () => {
      let createdPartPriceCount = 0;

      for (const [index, client] of mockClients.filter((mockClient) => mockClient.deletedAt === null).entries()) {
        const newQuantity = 25 + index;

        await page.goto(`/price-calculator/${part.id}`);
        await assertFormLoaded(formEstimator);

        const inputQuantity = getSalePriceRow(CUSTOM_TEST_ID).locator(`#${INPUT_ESTIMATOR_QUANTITY_TEST_ID}`);
        await inputQuantity.clear();
        await inputQuantity.pressSequentially(String(newQuantity));
        const basePrice = await expectSalePriceRow(CUSTOM_TEST_ID, newQuantity, values, estimatorMaterial);
        await expect(tableEstimatorPendingPartPrices.getByRole("radio", { checked: true })).toHaveCount(0);
        await expect(formEstimator.getByTestId(BUTTON_SUBMIT_TEST_ID)).toHaveText(SAVE_NEW_PRICE_LABEL);

        const comboboxClient = formEstimator.getByTestId(COMBOBOX_CLIENT_TEST_ID);
        await selectComboboxOption(page, comboboxClient, client.name);
        partPricesBefore = await getPartPricesByPartId(part.id);
        if (basePrice === null) {
          await assertPriceCannotBeSaved();
          continue;
        }

        await formEstimator.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
        createdPartPriceCount++;

        await expectSingleSuccessToast(page, PRICE_SAVED_MESSAGE);

        const dbPartPrices = await getPartPricesByPartId(part.id);
        expect(dbPartPrices).toHaveLength(
          mockPartPrices.filter((partPrice) => partPrice.partId === part.id).length + createdPartPriceCount,
        );
        expect(dbPartPrices.find((partPrice) => partPrice.quantity === newQuantity)).toMatchObject({
          clientId: client.id,
          price: roundPrice(basePrice),
        });
      }
    });

    await test.step("the estimator is saved when a field is blurred, without saving a price", async () => {
      await page.goto(`/price-calculator/${part.id}`);
      await assertFormLoaded(formEstimator);
      const partPricesBeforeBlur = await getPartPricesByPartId(part.id);

      const inputUnexpectedPercentage = page.locator(`#${INPUT_ESTIMATOR_UNEXPECTED_PERCENTAGE_TEST_ID}`);
      await inputUnexpectedPercentage.clear();
      await inputUnexpectedPercentage.blur();
      await expect.poll(async () => (await getPartPriceEstimatorByPartId(part.id))?.unexpectedPercentage).toBeNull();

      const inputTransportPercentage = page.locator(`#${INPUT_ESTIMATOR_TRANSPORT_PERCENTAGE_TEST_ID}`);
      await inputTransportPercentage.clear();
      await inputTransportPercentage.blur();
      await expect.poll(async () => (await getPartPriceEstimatorByPartId(part.id))?.transportPercentage).toBeNull();

      await expect(toasts).toHaveCount(0);
      expect(await getPartPricesByPartId(part.id)).toEqual(partPricesBeforeBlur);

      // The sale prices are calculated with empty unexpected and transport percentages
      const blurredValues = { ...values, transportPercentage: null, unexpectedPercentage: null };
      const basePrice = await expectSalePriceRow("10", 10, blurredValues, estimatorMaterial);

      // ...and a price can still be saved, if it can be calculated
      const inputQuantity = getSalePriceRow(CUSTOM_TEST_ID).locator(`#${INPUT_ESTIMATOR_QUANTITY_TEST_ID}`);
      await inputQuantity.clear();
      await inputQuantity.pressSequentially("10");
      await expectSalePriceRow(CUSTOM_TEST_ID, 10, blurredValues, estimatorMaterial);
      await (basePrice === null
        ? expect(formEstimator.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled()
        : expect(formEstimator.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeEnabled());
    });

    await test.step("an empty machine setup time is saved as empty, and the setup is not counted", async () => {
      const inputSetupTime = page.locator(`#${INPUT_ESTIMATOR_SETUP_TIME_TEST_ID}`);
      await inputSetupTime.clear();
      await inputSetupTime.blur();
      await expect.poll(async () => (await getPartPriceEstimatorByPartId(part.id))?.machineSetupTimeMinutes).toBeNull();
      await expectSalePriceRow(
        "10",
        10,
        { ...values, machineSetupTimeMinutes: null, transportPercentage: null, unexpectedPercentage: null },
        estimatorMaterial,
      );

      await inputSetupTime.pressSequentially(String(estimator.machineSetupTimeMinutes));
      await inputSetupTime.blur();
      await expect
        .poll(async () => (await getPartPriceEstimatorByPartId(part.id))?.machineSetupTimeMinutes)
        .toBe(estimator.machineSetupTimeMinutes);
    });

    await test.step("the sale prices are recalculated when the percentages change", async () => {
      await fillPercentage(page.locator(`#${INPUT_ESTIMATOR_WASTE_PERCENTAGE_TEST_ID}`), "10");
      await fillPercentage(page.locator(`#${INPUT_ESTIMATOR_UNEXPECTED_PERCENTAGE_TEST_ID}`), "20");
      await fillPercentage(page.locator(`#${INPUT_ESTIMATOR_TRANSPORT_PERCENTAGE_TEST_ID}`), "5");

      await expectSalePriceRow(
        "10",
        10,
        { ...values, transportPercentage: "5", unexpectedPercentage: "20", wastePercentage: "10" },
        estimatorMaterial,
      );
    });

    await test.step("a decimal separator typed before its digits is not an error", async () => {
      const inputSecondOperation = page.locator(`#${INPUT_ESTIMATOR_SECOND_OPERATION_COST_TEST_ID}`);
      await inputSecondOperation.clear();
      await inputSecondOperation.pressSequentially("0,");
      await expect(getInvalidFields(formEstimator)).toHaveCount(0);
      await inputSecondOperation.pressSequentially("5");
      await inputSecondOperation.blur();
      await expect.poll(async () => (await getPartPriceEstimatorByPartId(part.id))?.secondOperationCost).toBe("0.5");
    });
  });
}

test("only an active Material is picked in the calculator, but a saved one deleted since keeps it editable", async ({
  page,
  db,
}) => {
  const part = activeParts.find(
    (activePart) =>
      mockPartPriceEstimators.some((estimator) => estimator.partId === activePart.id) &&
      getMockPartMaterials(activePart).length > 1,
  )!;
  expect(part, "Wrong test set up: Some Artículo with an estimator should have several Materiales").toBeDefined();
  const { estimator } = getMockEstimator(part);
  const otherMaterial = getMockPartMaterials(part).find((material) => material.id !== estimator.materialId)!;
  const setMaterialDeletedAt = async (materialId: number, deletedAt: Date | null) => {
    await db.update(dbTableMaterial).set({ deletedAt }).where(eq(dbTableMaterial.id, materialId));
  };
  // Another admin can only delete a Material once its Lotes are used up
  await deleteDbMaterialLots(db);

  await test.step("a Material deleted meanwhile is not saved", async () => {
    await page.goto(`/price-calculator/${part.id}`);
    await assertFormLoaded(formEstimator);
    await holdRequestWhile({
      page,
      procedurePath: "partPriceEstimator.update",
      send: async () =>
        selectComboboxOption(
          page,
          formEstimator.getByTestId(COMBOBOX_ESTIMATOR_MATERIAL_TEST_ID),
          formatMillimeters(otherMaterial.width),
        ),
      meanwhile: async () => setMaterialDeletedAt(otherMaterial.id, new Date()),
    });
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: INACTIVE_MATERIAL_DELETED_MESSAGE,
      procedurePath: "partPriceEstimator.update",
    });
    expect((await getPartPriceEstimatorByPartId(part.id))?.materialId).toBe(estimator.materialId);
  });

  await test.step("the saved Material deleted since does not keep the other fields from being saved", async () => {
    await setMaterialDeletedAt(estimator.materialId!, new Date());
    await page.goto(`/price-calculator/${part.id}`);
    await assertFormLoaded(formEstimator);
    const inputUnexpectedPercentage = page.locator(`#${INPUT_ESTIMATOR_UNEXPECTED_PERCENTAGE_TEST_ID}`);
    await inputUnexpectedPercentage.clear();
    await inputUnexpectedPercentage.blur();
    await expect.poll(async () => (await getPartPriceEstimatorByPartId(part.id))?.unexpectedPercentage).toBeNull();
    expect((await getPartPriceEstimatorByPartId(part.id))?.materialId).toBe(estimator.materialId);
  });

  await test.step("without an estimator it starts from the first active Material of the Artículo", async () => {
    await setMaterialDeletedAt(otherMaterial.id, null);
    await db.delete(dbTablePartPriceEstimator).where(eq(dbTablePartPriceEstimator.partId, part.id));
    await page.goto(`/price-calculator/${part.id}`);
    await assertFormLoaded(formEstimator);
    await assertComboboxValue(formEstimator.getByTestId(COMBOBOX_ESTIMATOR_MATERIAL_TEST_ID), String(otherMaterial.id));
  });
});
