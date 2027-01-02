import fs from "node:fs";
import path from "node:path";

import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";

import { AppContextStorage, UserMode } from "@/contexts/app-context";
import { getBlueprintById } from "@/db/functions/blueprint";
import { getPartById } from "@/db/functions/part";
import { getPartReferenceById, getPartReferencesByPartId } from "@/db/functions/part-reference";
import { dbGetProductionOrderStatus, getProductionOrderById } from "@/db/functions/production-order";
import {
  PART_COMPONENT_CONSTRAINT,
  PART_COMPONENT_NOT_SELF_CONSTRAINT,
  PART_COMPONENT_QUANTITY_CONSTRAINT,
  PART_FEATURE_CONSTRAINT,
  PART_REFERENCE_CONSTRAINT,
  dbTableClient,
  dbTableMaterial,
  dbTablePart,
  dbTablePartComponent,
  dbTablePartFeature,
  dbTablePartMaterial,
  dbTablePartPrice,
  dbTablePartProduction,
  dbTablePartReference,
  dbTableProductionOrder,
  dbTableRawMaterial,
  dbTableSellOrder,
  dbTableSellOrderLine,
  dbTableShape,
} from "@/db/schema";
import { getBlueprintPath } from "@/files/blueprint";
import { formatMillimeters, formatPrice } from "@/lib/formatters";
import {
  BADGE_PART_DELETED_TEST_ID,
  BADGE_PART_SET_NODE_DELETED_TEST_ID,
  BUTTON_ADD_BLUEPRINT_TEST_ID,
  BUTTON_ADD_REFERENCE_TEST_ID,
  BUTTON_CLEAR_FILTERS_TEST_ID,
  BUTTON_CLEAR_TEST_ID,
  BUTTON_COPY_PARTS_TEST_ID,
  BUTTON_CREATE_PART_COMPONENT_TEST_ID,
  BUTTON_CREATE_PART_FEATURE_TEST_ID,
  BUTTON_CREATE_PART_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_LINK_CALCULATE_PRICE_TEST_ID,
  BUTTON_LINK_PART_SET_NODE_TEST_ID,
  BUTTON_NEXT_FILE_TEST_ID,
  BUTTON_OPEN_BLUEPRINTS_TEST_ID,
  BUTTON_PART_SET_NODE_BLUEPRINTS_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  CARD_CREATE_PART_PRICE_TEST_ID,
  CARD_CREATE_PART_REFERENCE_TEST_ID,
  CHECKBOX_FILTER_DELETED_PARTS_TEST_ID,
  CHECKBOX_ONLY_COMPATIBLE_MATERIALS_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  COMBOBOX_FILTER_COATING_TEST_ID,
  COMBOBOX_FILTER_MATERIAL_RAW_MATERIAL_TEST_ID,
  COMBOBOX_FILTER_MATERIAL_SHAPE_TEST_ID,
  COMBOBOX_FILTER_SHAPE_TEST_ID,
  COMBOBOX_RAW_MATERIAL_TEST_ID,
  COMBOBOX_SHAPE_TEST_ID,
  DIALOG_CREATE_BLUEPRINT_TEST_ID,
  DIALOG_CREATE_EDIT_PART_REFERENCE_TEST_ID,
  DIALOG_CREATE_PART_COMPONENT_TEST_ID,
  DIALOG_CREATE_PART_FEATURE_TEST_ID,
  DIALOG_CREATE_PART_PRICE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_EDIT_BLUEPRINT_TEST_ID,
  DIALOG_EDIT_PART_PRICE_TEST_ID,
  DIALOG_ERROR_GET_PART_BY_ID_QUERY_TEST_ID,
  DIALOG_ERROR_GET_PART_REFERENCE_BY_ID_QUERY_TEST_ID,
  DIALOG_PART_COMPONENT_BLUEPRINTS_TEST_ID,
  DIALOG_PART_SET_BLUEPRINTS_TEST_ID,
  DIALOG_PART_STOCK_TEST_ID,
  DIALOG_PART_STOCK_TRIGGER_TEST_ID,
  DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  EDITABLE_CELL_INPUT_TEST_ID,
  FORM_PART_TEST_ID,
  FORM_SELL_ORDER_TEST_ID,
  INPUT_CREATE_PART_COMPONENT_QUANTITY_TEST_ID,
  INPUT_FILTER_MATERIAL_WIDTH_TEST_ID,
  INPUT_FILTER_WIDTH_TEST_ID,
  INPUT_LENGTH_TEST_ID,
  INPUT_MAX_VALUE_TEST_ID,
  INPUT_MIN_VALUE_TEST_ID,
  INPUT_WIDTH_TEST_ID,
  PART_SET_NODE_LABEL_TEST_ID,
  PART_SET_NODE_ROW_TEST_ID,
  PART_SET_TREE_TEST_ID,
  PICKER_CREATE_PART_COMPONENT_TEST_ID,
  POPOVER_PART_FILTERS_TEST_ID,
  POPOVER_PART_MATERIAL_FILTERS_TEST_ID,
  POPOVER_TRIGGER_TEST_ID,
  TABLE_COMPATIBLE_PART_MATERIALS_TEST_ID,
  TABLE_DELIVERY_NOTE_LINE_TEST_ID,
  TABLE_PART_COMPONENTS_TEST_ID,
  TABLE_PART_FEATURES_TEST_ID,
  TABLE_PART_MATERIALS_TEST_ID,
  TABLE_PART_PRICES_TEST_ID,
  TABLE_PART_PRODUCTION_HISTORY_TEST_ID,
  TABLE_PART_REFERENCES_TEST_ID,
  TABLE_PART_TEST_ID,
  TABLE_PENDING_PART_PRICE_TEST_ID,
  TABLE_PRODUCTION_ORDER_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
  TOOLTIP_DELETED_TEST_ID,
  TOOLTIP_PART_NOTES_TEST_ID,
  TOOLTIP_PART_SET_TEST_ID,
  TOOLTIP_UNFIT_MATERIAL_TEST_ID,
  getCardBlueprintTestId,
  getInputFilterTestId,
} from "@/lib/test-ids";
import { translatedEnums } from "@/lib/translations";
import {
  BLUEPRINTS_TITLE,
  BLUEPRINT_DELETED_DESCRIPTION,
  BLUEPRINT_DELETED_MESSAGE,
  BLUEPRINT_FILE_NAME_TAKEN_MESSAGE,
  BLUEPRINT_LABEL,
  BLUEPRINT_CREATED_MESSAGE,
} from "@/messages/blueprint";
import {
  ACTIONS_LABEL,
  COATING_LABEL,
  NEXT_PAGE_LABEL,
  PREVIOUS_PAGE_LABEL,
  DESCRIPTION_LABEL,
  NAME_LABEL,
  NOTES_LABEL,
  PRICE_LABEL,
  QUANTITY_LABEL,
  DROP_FILE_PLACEHOLDER,
  REFERENCE_LABEL,
  CLIENT_LABEL,
  REQUIRED_FIELD_MESSAGE,
  FILE_NAME_EMPTY_MESSAGE,
  PAGE_OF_MESSAGE,
} from "@/messages/common";
import { INACTIVE_MATERIAL_DELETED_MESSAGE, MATERIALS_LABEL, MATERIAL_DELETED_MESSAGE } from "@/messages/material";
import {
  GENERAL_LABEL,
  NO_COMPATIBLE_MATERIALS_MESSAGE,
  PART_MATERIAL_OTHER_SHAPE_MESSAGE,
  PART_MATERIAL_SMALLER_MESSAGE,
  PART_SELECT_SHAPE_AND_SIZE_MESSAGE,
  CLIENT_REFERENCE_DESCRIPTION_LABEL,
  PART_FEATURE_CHECKED_DELETE_ERROR_MESSAGE,
  PART_FEATURE_CHECKED_RANGE_ERROR_MESSAGE,
  PART_COMPONENT_DELETED_ERROR_MESSAGE,
  PART_FEATURE_EDIT_VALIDATION_ERROR_MESSAGE,
  PART_SET_DELETED_ERROR_MESSAGE,
  PART_COMPONENT_CYCLE_ERROR_MESSAGE,
  PART_COMPONENT_DUPLICATED_ERROR_MESSAGE,
  PART_COMPONENT_EDIT_VALIDATION_ERROR_MESSAGE,
  PART_COMPONENT_SELF_ERROR_MESSAGE,
  PART_FEATURE_FORM_LABEL,
  PART_REFERENCE_DELETED_TOOLTIP_MESSAGE,
  PART_STOCK_UPDATE_QUANTITY_LABEL,
  PART_FEATURE_CREATED_MESSAGE,
  PART_EDITED_MESSAGE,
  PART_MATERIAL_ASSIGNED_MESSAGE,
  PART_FEATURE_EDITED_MESSAGE,
  PART_RESTORED_MESSAGE,
  PART_REFERENCE_CREATED_MESSAGE,
  PART_REFERENCE_DELETED_MESSAGE,
  PART_COMPONENT_EDITED_MESSAGE,
  PART_REFERENCE_TAKEN_MESSAGE,
  PART_FEATURE_NAME_TAKEN_MESSAGE,
  PARTS_COPIED_MESSAGE,
  STOCK_LABEL,
} from "@/messages/part";
import {
  ADD_PRICE_LABEL,
  PRICES_TITLE,
  PART_PRICE_EDITED_MESSAGE,
  PART_PRICE_DELETED_MESSAGE,
  PART_PRICE_CREATED_MESSAGE,
} from "@/messages/part-price";
import { ORDER_LABEL } from "@/messages/production-order";
import type { TTablePartState } from "@/schemas/part";
import { ProductionOrderStatus } from "@/schemas/production-order";
import { sanitizePath } from "@/schemas/utils";
import {
  DAY_IN_MS,
  MOCK_DATA_PATH,
  MOCK_INITIAL_DATE,
  mockBlueprints,
  mockClients,
  mockCoatings,
  mockDeliveryNoteLines,
  mockMachines,
  mockMaterials,
  mockPartComponents,
  mockPartFeatures,
  mockPartMaterials,
  mockPartPrices,
  mockPartProduction,
  mockPartReferences,
  mockPartStock,
  mockParts,
  mockProductionOrders,
  mockQualityChecks,
  mockRawMaterials,
  mockSellOrderLines,
  mockSellOrders,
  mockShapes,
} from "@/tests/mock-data";
import { countTestIdInsertions, expectAllDisabled } from "@/tests/utils/components";
import {
  closeDialog,
  closeDialogKeepingItsContents,
  openAndConfirmAlertDialog,
} from "@/tests/utils/components/alert-dialog";
import { assertComboboxValue, getClearComboboxButton, selectComboboxOption } from "@/tests/utils/components/combobox";
import { setInputFiles } from "@/tests/utils/components/file-input";
import {
  InputElementType,
  assertFormLoaded,
  getFormInputByLabel,
  getInvalidFields,
} from "@/tests/utils/components/form";
import { openPartPicker } from "@/tests/utils/components/picker";
import { closePopover, getPopoverContent, openPopover } from "@/tests/utils/components/popover";
import {
  assertTableRowCount,
  expectFilterFindsRow,
  getEditableCellById,
  getTableNoDataRow,
  getTableRowByPosition,
  filterByExactText,
  getTableRowByTestId,
  getTablePagerButton,
  getTableRows,
} from "@/tests/utils/components/table";
import { clearToasts, expectSingleToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { expectCheckViolation, expectUniqueViolation } from "@/tests/utils/db";
import {
  getBlueprintsByPartId,
  getLatestPartStockTransactionByPartId,
  getPartComponentsOfPart,
  getPartPriceById,
  getPartPricesByPartId,
} from "@/tests/utils/db-readers";
import {
  expectRejectedMutation,
  expectUniqueViolationRejected,
  uniqueColumnsViolation,
  expectRejectedToast,
} from "@/tests/utils/errors-log";
import { TestAnnotations, inAnotherTab, setUserMode, test } from "@/tests/utils/fixtures";
import {
  getMockClientById,
  getMockClientParts,
  getMockActivePartSetsOfPart,
  getMockDeliveryNoteById,
  getMockPartReferences,
  getMockPartComponentsOfPart,
  getPartInActiveSetsErrorMessage,
  getMockDeletedComponentsOfPart,
  getPartSetHoldsDeletedPartsErrorMessage,
  getMockSellOrderById,
} from "@/tests/utils/mock-data-utils";
import { holdRequestWhile } from "@/tests/utils/trpc";
import { workflowOpenEditDeliveryNote } from "@/tests/workflows/delivery-note";
import { getMockPartMaterials } from "@/tests/workflows/material";
import { deleteDbMaterialLots } from "@/tests/workflows/material-lot";
import {
  getPartComponentQuantity,
  gotoPartComponents,
  workflowCreatePartComponent,
  workflowSubmitPartComponent,
  workflowDeletePart,
  workflowDeletePartComponent,
  workflowRemovePartFromActiveSets,
} from "@/tests/workflows/part";
import { gotoProductionOrdersWithStatuses } from "@/tests/workflows/production";
import { workflowOpenSellOrderLinePartPicker } from "@/tests/workflows/sell-order";
import { PartTab } from "@/types";
import type { BaseMaterial } from "@/types/material";
import { COMPATIBLE_MATERIALS_PAGE_SIZE } from "@/types/material";
import type { BasePart } from "@/types/part";
import { PART_PRODUCTION_HISTORY_PAGE_SIZE } from "@/types/part-production";
import { ToastType } from "@/types/toast";

const activeParts = mockParts.filter((part) => part.deletedAt === null);
const deletedParts = mockParts.filter((part) => part.deletedAt !== null);
const activeClients = mockClients.filter((client) => client.deletedAt === null);
const activePartReferences = mockPartReferences.filter(
  (partReference) => partReference.deletedAt === null && activeParts.some((part) => part.id === partReference.partId),
);
const NEW_PART_ID = Math.max(...mockParts.map((part) => part.id)) + 1;

const expectReferenceTaken = (clientId: number, reference: string) =>
  expectUniqueViolationRejected(
    uniqueColumnsViolation(PART_REFERENCE_CONSTRAINT, dbTablePartReference, [
      [dbTablePartReference.clientId, clientId],
      [dbTablePartReference.reference, reference],
    ]),
    PART_REFERENCE_TAKEN_MESSAGE,
  );

// The part form also lists the deleted Referencias, so they can be restored
function getFormPartReferences(partId: number) {
  return mockPartReferences.filter(
    (partReference) =>
      partReference.partId === partId &&
      (partReference.clientId === null || activeClients.some((client) => client.id === partReference.clientId)),
  );
}

let tablePart: Locator;
let formPart: Locator;
let cardCreatePartReference: Locator;
let dialogEditPartPrice: Locator;
let dialogCreateEditPartReference: Locator;
let tablePartMaterials: Locator;
let tableCompatiblePartMaterials: Locator;
let tablePartPrices: Locator;
let tablePartReferences: Locator;

test.beforeEach(({ page }) => {
  tablePart = page.getByTestId(TABLE_PART_TEST_ID);
  formPart = page.getByTestId(FORM_PART_TEST_ID);
  cardCreatePartReference = formPart.getByTestId(CARD_CREATE_PART_REFERENCE_TEST_ID);
  dialogEditPartPrice = page.getByTestId(DIALOG_EDIT_PART_PRICE_TEST_ID);
  dialogCreateEditPartReference = page.getByTestId(DIALOG_CREATE_EDIT_PART_REFERENCE_TEST_ID);
  tablePartMaterials = formPart.getByTestId(TABLE_PART_MATERIALS_TEST_ID);
  tableCompatiblePartMaterials = formPart.getByTestId(TABLE_COMPATIBLE_PART_MATERIALS_TEST_ID);
  tablePartPrices = formPart.getByTestId(TABLE_PART_PRICES_TEST_ID);
  tablePartReferences = formPart.getByTestId(TABLE_PART_REFERENCES_TEST_ID);
});

// The Pedido de venta whose Lines can be added, so its part picker can be opened
function getMockEditableSellOrder(clientId: number) {
  return mockSellOrders.find((sellOrder) => sellOrder.clientId === clientId && sellOrder.deletedAt === null);
}

function expectArchivedBlueprintFile(blueprintPath: string, fileName: string) {
  const archivedFileNames = fs
    .readdirSync(path.dirname(blueprintPath))
    .filter((entryName) => entryName.startsWith("DELETED_") && entryName.endsWith(`_${fileName}.pdf`));
  expect(archivedFileNames, `The file of the Plano "${fileName}" should be kept, renamed as deleted`).toHaveLength(1);
}

function getPartIdsWithMaterial(matchesMaterial: (material: BaseMaterial) => boolean) {
  return [
    ...new Set(
      mockPartMaterials
        .filter((partMaterial) =>
          matchesMaterial(mockMaterials.find((material) => material.id === partMaterial.materialId)!),
        )
        .map((partMaterial) => partMaterial.partId),
    ),
  ].filter((partId) => activeParts.some((part) => part.id === partId));
}

function getCompatibleMaterials(part: BasePart, assignedMaterialIds: Set<number>) {
  return mockMaterials.filter(
    (material) =>
      material.deletedAt === null &&
      mockRawMaterials.find((rawMaterial) => rawMaterial.id === material.rawMaterialId)?.deletedAt === null &&
      material.shapeId === part.shapeId &&
      part.width !== null &&
      Number(material.width) >= Number(part.width) &&
      !assignedMaterialIds.has(material.id),
  );
}

test("manage the parts", { annotation: TestAnnotations.ResetBlueprints }, async ({ page, db }) => {
  async function expectVisibleParts(partIds: Array<number>) {
    await assertTableRowCount(tablePart, partIds.length);
    for (const partId of partIds) {
      await expect(getTableRowByTestId(tablePart, partId)).toBeVisible();
    }
  }

  await test.step("show query error dialog when navigating to unexisting part", async () => {
    await page.goto(`/part/${NEW_PART_ID}`);

    const dialogGetPartByIdQueryError = page.getByTestId(DIALOG_ERROR_GET_PART_BY_ID_QUERY_TEST_ID);
    await expect(dialogGetPartByIdQueryError).toBeVisible();
    await closeDialog(dialogGetPartByIdQueryError);
    await expect(page).toHaveURL("/part");
  });

  await test.step("filter parts by the description of every part", async () => {
    await page.goto("/part");
    // Deleted Artículos are not listed
    await expectVisibleParts(activeParts.map((part) => part.id));

    const inputDescriptionFilter = tablePart.getByTestId(getInputFilterTestId("description"));
    for (const part of activeParts) {
      await inputDescriptionFilter.fill(part.description);
      await expectVisibleParts(
        activeParts
          .filter((activePart) => activePart.description.toLowerCase().includes(part.description.toLowerCase()))
          .map((activePart) => activePart.id),
      );
    }

    await inputDescriptionFilter.clear();
    await expectVisibleParts(activeParts.map((part) => part.id));
  });

  await test.step("copy the listed parts, with the filters applied, to the clipboard", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const copiedPart = activeParts[0];
    const inputDescriptionFilter = tablePart.getByTestId(getInputFilterTestId("description"));
    await inputDescriptionFilter.fill(copiedPart.description);
    const listedParts = activeParts.filter((part) =>
      part.description.toLowerCase().includes(copiedPart.description.toLowerCase()),
    );
    await expectVisibleParts(listedParts.map((part) => part.id));

    await page.getByTestId(BUTTON_COPY_PARTS_TEST_ID).click();
    await expect(page.getByText(PARTS_COPIED_MESSAGE)).toBeVisible();
    const [header, ...rows] = (await page.evaluate(async () => navigator.clipboard.readText())).split(/\r?\n/);
    expect(header).toBe([REFERENCE_LABEL, DESCRIPTION_LABEL, MATERIALS_LABEL, COATING_LABEL, STOCK_LABEL].join("\t"));
    expect(rows.map((row) => row.split("\t")[1]).sort()).toEqual(listedParts.map((part) => part.description).sort());

    await inputDescriptionFilter.clear();
  });

  await test.step("show the notes of every part in a tooltip next to its description", async () => {
    expect(
      activeParts.some((part) => part.notes === null),
      "Wrong test set up: Some Artículo should have no notes",
    ).toBe(true);
    // The rows grow when their Referencias arrive, which would move an icon away from the mouse hovering it
    for (const partReference of activePartReferences) {
      await expect(getTableRowByTestId(tablePart, partReference.partId).getByTestId("reference")).toContainText(
        partReference.reference,
      );
    }
    for (const part of activeParts) {
      const tooltipPartNotes = getTableRowByTestId(tablePart, part.id).getByTestId(TOOLTIP_PART_NOTES_TEST_ID);
      if (part.notes === null) {
        await expect(tooltipPartNotes).toBeHidden();
        continue;
      }
      await tooltipPartNotes.hover();
      await expect(getPopoverContent(page)).toHaveText(part.notes);
      await page.mouse.move(0, 0);
      await expect(getPopoverContent(page)).toHaveCount(0);
    }
  });

  await test.step("filter parts by every material and coating", async () => {
    // An Artículo with two Materiales of the same Materia prima must not be listed twice when filtering by it
    expect(
      activeParts.some((part) =>
        getMockPartMaterials(part).some((material, index, partMaterials) =>
          partMaterials.some(
            (otherMaterial, otherIndex) =>
              otherIndex !== index && otherMaterial.rawMaterialId === material.rawMaterialId,
          ),
        ),
      ),
      "Wrong test set up: Some Artículo should have two Materiales of the same Materia prima",
    ).toBe(true);

    await page.goto("/part");
    const popoverMaterialFilters = tablePart.getByTestId(POPOVER_PART_MATERIAL_FILTERS_TEST_ID);
    const comboboxCoatingFilter = tablePart.getByTestId(COMBOBOX_FILTER_COATING_TEST_ID);

    for (const material of mockMaterials.filter((mockMaterial) => mockMaterial.deletedAt === null)) {
      const rawMaterialName = mockRawMaterials.find((rawMaterial) => rawMaterial.id === material.rawMaterialId)!.name;
      const shapeName = mockShapes.find((shape) => shape.id === material.shapeId)!.name;

      await popoverMaterialFilters.getByTestId(POPOVER_TRIGGER_TEST_ID).click();

      await selectComboboxOption(
        page,
        page.getByTestId(COMBOBOX_FILTER_MATERIAL_RAW_MATERIAL_TEST_ID),
        rawMaterialName,
      );
      await expectVisibleParts(
        getPartIdsWithMaterial((partMaterial) => partMaterial.rawMaterialId === material.rawMaterialId),
      );

      await page.getByTestId(INPUT_FILTER_MATERIAL_WIDTH_TEST_ID).pressSequentially(material.width);
      await expectVisibleParts(
        getPartIdsWithMaterial(
          (partMaterial) =>
            partMaterial.rawMaterialId === material.rawMaterialId &&
            Number(partMaterial.width) === Number(material.width),
        ),
      );

      await selectComboboxOption(page, page.getByTestId(COMBOBOX_FILTER_MATERIAL_SHAPE_TEST_ID), shapeName);
      const materialPartIds = getPartIdsWithMaterial((partMaterial) => partMaterial.id === material.id);
      await expectVisibleParts(materialPartIds);

      await page.keyboard.press("Escape");

      // Both filters must match
      for (const coating of mockCoatings.filter((mockCoating) => mockCoating.deletedAt === null)) {
        await selectComboboxOption(page, comboboxCoatingFilter, coating.name);
        await expectVisibleParts(
          activeParts
            .filter((part) => part.coatingId === coating.id && materialPartIds.includes(part.id))
            .map((part) => part.id),
        );
        await getClearComboboxButton(comboboxCoatingFilter).click();
      }

      await popoverMaterialFilters.getByTestId(BUTTON_CLEAR_FILTERS_TEST_ID).click();
      await expectVisibleParts(activeParts.map((part) => part.id));
      await expect(page).toHaveURL("/part");
    }

    for (const coating of mockCoatings.filter((mockCoating) => mockCoating.deletedAt === null)) {
      await selectComboboxOption(page, comboboxCoatingFilter, coating.name);
      await expectVisibleParts(activeParts.filter((part) => part.coatingId === coating.id).map((part) => part.id));
      await getClearComboboxButton(comboboxCoatingFilter).click();
    }
    await expectVisibleParts(activeParts.map((part) => part.id));
    await expect(page).toHaveURL("/part");
  });

  await test.step("open the price calculator from the prices tab of every part", async () => {
    for (const part of activeParts) {
      await page.goto(`/part/${part.id}?tab=${PartTab.Prices}`);
      await assertFormLoaded(formPart);

      await formPart.getByTestId(BUTTON_LINK_CALCULATE_PRICE_TEST_ID).click();
      await expect(page).toHaveURL(`/price-calculator/${part.id}`);
    }
  });

  await test.step("compute the stock of the parts from their transactions", async () => {
    // Computed from the mock data instead of with buildStockLedger, so the ledger is not checked against itself
    const getExpectedStock = (partId: number) => {
      const productionOrderIds = mockProductionOrders
        .filter((productionOrder) => productionOrder.partId === partId)
        .map((productionOrder) => productionOrder.id);
      const partReferenceIds = mockPartReferences
        .filter((partReference) => partReference.partId === partId)
        .map((partReference) => partReference.id);
      const transactions = [
        ...mockPartProduction
          .filter((partProduction) => productionOrderIds.includes(partProduction.productionOrderId))
          .map((partProduction) => ({
            date: partProduction.date,
            apply: (stock: number) => stock + partProduction.quantity,
          })),
        ...mockDeliveryNoteLines
          .filter(
            (deliveryNoteLine) =>
              deliveryNoteLine.partReferenceId !== null && partReferenceIds.includes(deliveryNoteLine.partReferenceId),
          )
          .map((deliveryNoteLine) => ({
            date: getMockDeliveryNoteById(deliveryNoteLine.deliveryNoteId)!.createdAt,
            apply: (stock: number) => stock - Math.max(deliveryNoteLine.quantity, 0),
          })),
        ...mockPartStock
          .filter((partStock) => partStock.partId === partId)
          .map((partStock) => ({ date: partStock.date, apply: () => partStock.quantity })),
      ];
      if (transactions.length === 0) {
        return undefined;
      }
      return transactions
        .sort((a, b) => a.date.getTime() - b.date.getTime())
        .reduce((stock, transaction) => Math.max(transaction.apply(stock), 0), 0);
    };

    const expectedStocks = activeParts.map((part) => ({ expectedStock: getExpectedStock(part.id), partId: part.id }));
    expect(
      expectedStocks.some(({ expectedStock }) => expectedStock === 0),
      "Some part should have delivered more than its stock",
    ).toBe(true);

    await page.goto("/part");
    for (const { partId, expectedStock } of expectedStocks) {
      expect((await getLatestPartStockTransactionByPartId(partId))?.finalQuantity, `Part ${partId}`).toBe(
        expectedStock,
      );
      await expect(getTableRowByTestId(tablePart, partId).getByTestId("partStockQuantity")).toHaveText(
        String(expectedStock ?? ""),
      );
    }
  });

  await test.step("keep the unsaved changes of every part while its related rows change", async () => {
    const inputDescription = getFormInputByLabel(formPart, DESCRIPTION_LABEL);

    for (const part of activeParts) {
      const unsavedDescription = `Unsaved description of ${part.id}`;

      await page.goto(`/part/${part.id}`);
      await assertFormLoaded(formPart);
      await inputDescription.fill(unsavedDescription);

      await page.getByRole("tab", { name: BLUEPRINTS_TITLE }).click();
      await formPart.getByTestId(BUTTON_CREATE_PART_FEATURE_TEST_ID).click();
      const dialogCreatePartFeature = page.getByTestId(DIALOG_CREATE_PART_FEATURE_TEST_ID);
      await getFormInputByLabel(dialogCreatePartFeature, PART_FEATURE_FORM_LABEL).fill("Característica sin guardar");
      await dialogCreatePartFeature.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogCreatePartFeature).toBeHidden();
      await expectSingleSuccessToast(page, PART_FEATURE_CREATED_MESSAGE);

      await page.getByRole("tab", { name: GENERAL_LABEL }).click();
      await expect(inputDescription).toHaveValue(unsavedDescription);

      // ...but a change of the Artículo itself reloads the form
      const syncedNotes = `Synced notes of ${part.id}`;
      await db.update(dbTablePart).set({ notes: syncedNotes }).where(eq(dbTablePart.id, part.id));
      await expect(getFormInputByLabel(formPart, NOTES_LABEL, InputElementType.Textarea)).toHaveValue(syncedNotes);
      await expect(inputDescription).toHaveValue(part.description);
    }
  });

  await test.step("update the information of every part", async () => {
    for (const part of activeParts) {
      const newShape = mockShapes.find((shape) => shape.id !== part.shapeId)!;
      const updatedDescription = `Updated description of ${part.id}`;
      const updatedWidth = "55.2";
      expect((await getPartById(part.id))?.shapeId).toBe(part.shapeId);

      await page.goto(`/part/${part.id}`);
      await assertFormLoaded(formPart);

      const inputDescription = getFormInputByLabel(formPart, DESCRIPTION_LABEL);
      await inputDescription.fill(updatedDescription);
      await expect(inputDescription).toHaveValue(updatedDescription);

      await formPart.getByTestId(INPUT_WIDTH_TEST_ID).pressSequentially(updatedWidth);

      const comboboxShape = formPart.getByTestId(COMBOBOX_SHAPE_TEST_ID);
      await assertComboboxValue(comboboxShape, part.shapeId === null ? null : String(part.shapeId));
      await selectComboboxOption(page, comboboxShape, newShape.name);

      await clearToasts(page);
      await formPart.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expectSingleSuccessToast(page, PART_EDITED_MESSAGE);

      expect(await getPartById(part.id)).toMatchObject({
        description: updatedDescription,
        shapeId: newShape.id,
        width: updatedWidth,
      });
    }
  });

  await test.step("create a new part for every client", async () => {
    for (const [index, client] of activeClients.entries()) {
      const newPartId = Math.max(...(await db.query.dbTablePart.findMany()).map((dbPart) => dbPart.id)) + 1;
      await page.goto("/part?createPart=true");
      // The page opened after creating it must not take the new Artículo for a missing one while it syncs
      const countGetPartByIdQueryErrors = await countTestIdInsertions(page, DIALOG_ERROR_GET_PART_BY_ID_QUERY_TEST_ID);
      await assertFormLoaded(formPart);

      // The required fields are marked from the start, but their error only shows once they are touched
      const invalidFields = getInvalidFields(formPart);
      const requiredFields = [
        getFormInputByLabel(invalidFields, REFERENCE_LABEL),
        getFormInputByLabel(invalidFields, CLIENT_REFERENCE_DESCRIPTION_LABEL),
        getFormInputByLabel(invalidFields, CLIENT_LABEL, InputElementType.Combobox),
        getFormInputByLabel(invalidFields, DESCRIPTION_LABEL),
      ];
      await expect(invalidFields).toHaveCount(requiredFields.length);
      for (const requiredField of requiredFields) {
        await expect(requiredField).toHaveCount(1);
      }
      await expect(formPart.getByText(REQUIRED_FIELD_MESSAGE)).toHaveCount(0);
      await expect(formPart.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();

      const newReference = `REF-12345-${index}`;
      const newClientDescription = `${newReference} Client description`;
      const newDescription = `New Test Part Description of ${client.name}`;
      const newNotes = "Some notes for the new part";
      const newWidth = "75.5";
      const newLength = "150";

      await getFormInputByLabel(formPart, REFERENCE_LABEL).fill(newReference);
      await getFormInputByLabel(formPart, CLIENT_REFERENCE_DESCRIPTION_LABEL).fill(newClientDescription);
      await expect(getFormInputByLabel(formPart, DESCRIPTION_LABEL)).toHaveValue(newClientDescription);

      const clientReferenceCombobox = cardCreatePartReference.getByTestId(COMBOBOX_CLIENT_TEST_ID);
      await selectComboboxOption(page, clientReferenceCombobox, client.name);

      await getFormInputByLabel(formPart, DESCRIPTION_LABEL).fill(newDescription);
      await getFormInputByLabel(formPart, NOTES_LABEL, InputElementType.Textarea).fill(newNotes);
      await formPart.getByTestId(INPUT_WIDTH_TEST_ID).pressSequentially(newWidth);
      await formPart.getByTestId(INPUT_LENGTH_TEST_ID).pressSequentially(newLength);

      await expect(invalidFields).toHaveCount(0);
      await formPart.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expect(page).toHaveURL(`/part/${newPartId}`);
      await expect(getFormInputByLabel(formPart, DESCRIPTION_LABEL)).toHaveValue(newDescription);
      expect(await countGetPartByIdQueryErrors()).toBe(0);

      expect(await getPartById(newPartId)).toMatchObject({
        description: newDescription,
        length: newLength,
        notes: newNotes,
        width: newWidth,
      });
      expect(await getPartReferencesByPartId(newPartId)).toEqual([
        expect.objectContaining({
          clientDescription: newClientDescription,
          clientId: client.id,
          partId: newPartId,
          reference: newReference,
        }),
      ]);

      expect(
        fs.existsSync(path.join(process.env.BLUEPRINT_ROOT_PATH!, `${newPartId} - ${sanitizePath(newDescription)}`)),
      ).toBe(true);
    }
  });

  await test.step("create a new part with minimum fields for every client", async () => {
    for (const [index, client] of activeClients.entries()) {
      const newPartId = Math.max(...(await db.query.dbTablePart.findMany()).map((dbPart) => dbPart.id)) + 1;
      await page.goto("/part?createPart=true");

      const newDescription = "New Test Part Description";
      const newReference = `REF123-${index}`;

      await getFormInputByLabel(formPart, REFERENCE_LABEL).fill(newReference);
      await getFormInputByLabel(formPart, DESCRIPTION_LABEL).fill(newDescription);
      await getFormInputByLabel(formPart, CLIENT_REFERENCE_DESCRIPTION_LABEL).fill(
        `${newReference} Client description`,
      );
      await expect(getFormInputByLabel(formPart, DESCRIPTION_LABEL)).toHaveValue(newDescription);

      await selectComboboxOption(page, cardCreatePartReference.getByTestId(COMBOBOX_CLIENT_TEST_ID), client.name);

      await formPart.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expect(page).toHaveURL(`/part/${newPartId}`);

      expect((await getPartById(newPartId))?.description).toBe(newDescription);
      expect(await getPartReferencesByPartId(newPartId)).toEqual([
        expect.objectContaining({ clientId: client.id, partId: newPartId, reference: newReference }),
      ]);
    }
  });
});

test("find a part by the plain letters of its accented texts in every list", async ({ page, db }) => {
  const [client] = await db
    .insert(dbTableClient)
    .values({
      address: "Calle Mayor 4",
      city: "Pamplona",
      legalName: "Šimon Žofía S.L.",
      name: "Šimon Žofía",
      postalCode: "31002",
      taxId: "B31000003",
    })
    .returning();
  const description = "Šarža Ğaspar";
  const [part] = await db.insert(dbTablePart).values({ description }).returning();
  const [partReference] = await db
    .insert(dbTablePartReference)
    .values({ clientDescription: description, clientId: client.id, partId: part.id, reference: "ŽŠ\\1" })
    .returning();
  await db.insert(dbTablePartPrice).values({ clientId: client.id, partId: part.id, quantity: 10 });
  const [sellOrder] = await db
    .insert(dbTableSellOrder)
    .values({ clientId: client.id, receptionDate: new Date() })
    .returning();
  const [sellOrderLine] = await db
    .insert(dbTableSellOrderLine)
    .values({ partReferenceId: partReference.id, pendingQuantity: 10, quantity: 10, sellOrderId: sellOrder.id })
    .returning();
  const [productionOrder] = await db
    .insert(dbTableProductionOrder)
    .values({ createdAt: new Date(), partId: part.id, quantity: 10, sellOrderLineId: sellOrderLine.id })
    .returning();

  await test.step("the parts, and their copy with both filters", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/part");
    await expectFilterFindsRow(tablePart, "description", "sarza gaspar", part.id);
    await expectFilterFindsRow(tablePart, "reference", "zs\\1", part.id);

    await page.getByTestId(BUTTON_COPY_PARTS_TEST_ID).click();
    await expect(page.getByText(PARTS_COPIED_MESSAGE)).toBeVisible();
    const [, ...rows] = (await page.evaluate(async () => navigator.clipboard.readText())).split(/\r?\n/);
    expect(rows.map((row) => row.split("\t")[1])).toEqual([description]);
  });

  await test.step("the production orders", async () => {
    const tableProductionOrders = page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID);
    await page.goto("/production-order");
    await expectFilterFindsRow(tableProductionOrders, "partReference", "zs\\1", productionOrder.id);
    await expectFilterFindsRow(tableProductionOrders, DESCRIPTION_LABEL, "sarza gaspar", productionOrder.id);
    await expectFilterFindsRow(tableProductionOrders, "clientName", "simon zofia", productionOrder.id);
  });

  await test.step("the pending prices", async () => {
    await page.goto("/price-calculator");
    const tablePendingPartPrice = page.getByTestId(TABLE_PENDING_PART_PRICE_TEST_ID);
    await expectFilterFindsRow(tablePendingPartPrice, "description", "sarza gaspar", part.id);
  });
});

test("edit, delete and create the prices of every part", async ({ page }) => {
  for (const part of activeParts) {
    const partPrices = mockPartPrices.filter((partPrice) => partPrice.partId === part.id);
    const tablePartPricesRows = getTableRows(tablePartPrices);

    await page.goto(`/part/${part.id}?tab=${PartTab.Prices}`);
    await assertFormLoaded(formPart);
    await assertTableRowCount(tablePartPrices, partPrices.length);

    for (const [index, partPrice] of partPrices.entries()) {
      const newPrice = `${index + 1}.99`;
      const newClient = activeClients.find((client) => client.id !== partPrice.clientId)!;
      const rowPartPrice = getTableRowByTestId(tablePartPrices, partPrice.id);

      await rowPartPrice.getByTestId(BUTTON_EDIT_TEST_ID).click();
      await expect(dialogEditPartPrice).toBeVisible();
      await assertFormLoaded(dialogEditPartPrice);

      const inputPrice = getFormInputByLabel(dialogEditPartPrice, PRICE_LABEL, InputElementType.Number);
      const comboboxClient = dialogEditPartPrice.getByTestId(COMBOBOX_CLIENT_TEST_ID);
      await expect(inputPrice).toHaveValue(formatPrice(partPrice.price, { replaceNBSP: true }));
      await expect(getFormInputByLabel(dialogEditPartPrice, QUANTITY_LABEL, InputElementType.Number)).toHaveValue(
        String(partPrice.quantity),
      );
      await assertComboboxValue(comboboxClient, partPrice.clientId === null ? null : String(partPrice.clientId));

      await inputPrice.clear();
      await inputPrice.pressSequentially(newPrice);
      await selectComboboxOption(page, comboboxClient, newClient.name);
      await expect(inputPrice).toHaveValue(formatPrice(newPrice, { replaceNBSP: true }));
      await assertComboboxValue(comboboxClient, String(newClient.id));

      await dialogEditPartPrice.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogEditPartPrice).not.toBeVisible();

      await expect(tablePartPricesRows).toHaveCount(partPrices.length);
      await expect(rowPartPrice.getByRole("cell", { exact: true, name: String(partPrice.quantity) })).toBeVisible();
      await expect(rowPartPrice.getByRole("cell", { exact: true, name: formatPrice(newPrice) })).toBeVisible();
      expect(await getPartPriceById(partPrice.id)).toMatchObject({ clientId: newClient.id, price: newPrice });
      expect(await getPartPricesByPartId(part.id)).toHaveLength(partPrices.length);
      await expectSingleSuccessToast(page, PART_PRICE_EDITED_MESSAGE);
    }

    for (const [index, partPrice] of partPrices.entries()) {
      const rowPartPrice = getTableRowByTestId(tablePartPrices, partPrice.id);
      await expect(rowPartPrice.getByRole("cell", { exact: true, name: String(partPrice.quantity) })).toBeVisible();

      await openAndConfirmAlertDialog(
        page,
        rowPartPrice.getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );

      await expect(rowPartPrice).not.toBeVisible();
      await assertTableRowCount(tablePartPrices, partPrices.length - index - 1);
      expect(await getPartPriceById(partPrice.id)).toBeUndefined();
      await expectSingleSuccessToast(page, PART_PRICE_DELETED_MESSAGE);
    }

    const cardCreatePartPrice = formPart.getByTestId(CARD_CREATE_PART_PRICE_TEST_ID);
    for (const [index, client] of activeClients.entries()) {
      const newQuantity = String(55 + index);
      const newPrice = "12.34";

      const inputQuantity = getFormInputByLabel(cardCreatePartPrice, QUANTITY_LABEL, InputElementType.Number);
      await inputQuantity.clear();
      await inputQuantity.pressSequentially(newQuantity);
      const inputPrice = getFormInputByLabel(cardCreatePartPrice, PRICE_LABEL, InputElementType.Number);
      await inputPrice.clear();
      await inputPrice.pressSequentially(newPrice);
      await selectComboboxOption(page, cardCreatePartPrice.getByTestId(COMBOBOX_CLIENT_TEST_ID), client.name);

      const buttonSubmit = cardCreatePartPrice.getByTestId(BUTTON_SUBMIT_TEST_ID);
      await expect(buttonSubmit).toBeEnabled();
      await buttonSubmit.click();

      await expect(tablePartPricesRows).toHaveCount(index + 1);
      const dbPartPrice = (await getPartPricesByPartId(part.id)).find(
        (partPrice) => partPrice.quantity === Number(newQuantity),
      );
      expect(dbPartPrice).toMatchObject({ clientId: client.id, price: newPrice });
      const rowNewPartPrice = getTableRowByTestId(tablePartPrices, dbPartPrice!.id);
      await expect(rowNewPartPrice.getByRole("cell", { exact: true, name: newQuantity })).toBeVisible();
      await expect(rowNewPartPrice.getByRole("cell", { exact: true, name: formatPrice(newPrice) })).toBeVisible();
      await expectSingleSuccessToast(page, PART_PRICE_CREATED_MESSAGE);
    }
  }
});

test("keep the unsaved changes of a price while its client changes, but reload it when the price changes", async ({
  page,
  db,
}) => {
  const partPrice = mockPartPrices.find(
    (mockPartPrice) =>
      activeParts.some((part) => part.id === mockPartPrice.partId) &&
      activeClients.some((client) => client.id === mockPartPrice.clientId),
  )!;
  const unsavedPrice = "3.21";
  const syncedPrice = "4.56";
  const syncedClientName = "Synced Client Name";

  await page.goto(`/part/${partPrice.partId}?tab=${PartTab.Prices}`);
  await assertFormLoaded(formPart);
  await getTableRowByTestId(tablePartPrices, partPrice.id).getByTestId(BUTTON_EDIT_TEST_ID).click();
  await expect(dialogEditPartPrice).toBeVisible();
  await assertFormLoaded(dialogEditPartPrice);

  const inputPrice = getFormInputByLabel(dialogEditPartPrice, PRICE_LABEL, InputElementType.Number);
  const inputQuantity = getFormInputByLabel(dialogEditPartPrice, QUANTITY_LABEL, InputElementType.Number);
  const comboboxClient = dialogEditPartPrice.getByTestId(COMBOBOX_CLIENT_TEST_ID);
  await inputPrice.clear();
  await inputPrice.pressSequentially(unsavedPrice);

  await db.update(dbTableClient).set({ name: syncedClientName }).where(eq(dbTableClient.id, partPrice.clientId!));
  await expect(comboboxClient).toContainText(syncedClientName);
  await expect(inputPrice).toHaveValue(formatPrice(unsavedPrice, { replaceNBSP: true }));

  await db.update(dbTablePartPrice).set({ price: syncedPrice }).where(eq(dbTablePartPrice.id, partPrice.id));
  await expect(inputPrice).toHaveValue(formatPrice(syncedPrice, { replaceNBSP: true }));
  await expect(inputQuantity).toHaveValue(String(partPrice.quantity));
  await assertComboboxValue(comboboxClient, String(partPrice.clientId));
});

test("remove every material of every part and add the compatible ones back", async ({ page, db }) => {
  for (const part of activeParts) {
    const assignedMaterialIds = new Set(getMockPartMaterials(part).map((material) => material.id));
    const assertPartMaterials = async () => {
      await assertTableRowCount(tablePartMaterials, assignedMaterialIds.size);
      for (const materialId of assignedMaterialIds) {
        const material = mockMaterials.find((mockMaterial) => mockMaterial.id === materialId)!;
        const row = getTableRowByTestId(tablePartMaterials, materialId);
        await expect(row.getByTestId("rawMaterial")).toHaveText(
          mockRawMaterials.find((rawMaterial) => rawMaterial.id === material.rawMaterialId)!.name,
        );
        await expect(row.getByTestId("shape")).toHaveText(
          mockShapes.find((shape) => shape.id === material.shapeId)!.name,
        );
        await expect(row.getByTestId("width")).toHaveText(formatMillimeters(material.width));
      }
      // A removed Material is only offered again if it is still compatible with the Artículo
      const compatibleMaterials = getCompatibleMaterials(part, assignedMaterialIds);
      await assertTableRowCount(tableCompatiblePartMaterials, compatibleMaterials.length);
      for (const material of compatibleMaterials) {
        await expect(getTableRowByTestId(tableCompatiblePartMaterials, material.id)).toBeVisible();
      }
      expect(
        (await db.query.dbTablePartMaterial.findMany({ where: { partId: part.id } }))
          .map((partMaterial) => partMaterial.materialId)
          .sort((a, b) => a - b),
      ).toEqual([...assignedMaterialIds].sort((a, b) => a - b));
    };

    await page.goto(`/part/${part.id}?tab=${PartTab.Materials}`);
    await assertFormLoaded(formPart);
    await assertPartMaterials();

    for (const material of getMockPartMaterials(part)) {
      const buttonDelete = getTableRowByTestId(tablePartMaterials, material.id).getByTestId(BUTTON_DELETE_TEST_ID);
      await holdRequestWhile({
        page,
        procedurePath: "partMaterial.deleteMaterialFromPart",
        send: async () => openAndConfirmAlertDialog(page, buttonDelete, DIALOG_DELETE_MODEL_CONTENT_TEST_ID),
        meanwhile: async () => expectAllDisabled(buttonDelete),
      });
      await expectSingleSuccessToast(page, MATERIAL_DELETED_MESSAGE);
      assignedMaterialIds.delete(material.id);
      await assertPartMaterials();
    }

    for (const material of getCompatibleMaterials(part, assignedMaterialIds)) {
      const buttonAdd = getTableRowByTestId(tableCompatiblePartMaterials, material.id).getByTestId(
        BUTTON_SUCCESS_TEST_ID,
      );
      await holdRequestWhile({
        page,
        procedurePath: "partMaterial.addMaterialToPart",
        send: async () => buttonAdd.click(),
        meanwhile: async () => expectAllDisabled(buttonAdd),
      });
      await expectSingleSuccessToast(page, PART_MATERIAL_ASSIGNED_MESSAGE);
      assignedMaterialIds.add(material.id);
      await assertPartMaterials();
    }
  }
});

test("a Material deleted meanwhile is not added to the Artículo", async ({ page, db }) => {
  const part = activeParts.find(
    (activePart) =>
      getCompatibleMaterials(activePart, new Set(getMockPartMaterials(activePart).map(({ id }) => id))).length > 0,
  )!;
  expect(part, "Wrong test set up: Some Artículo should have a compatible Material").toBeDefined();
  const assignedMaterialIds = new Set(getMockPartMaterials(part).map(({ id }) => id));
  const [material] = getCompatibleMaterials(part, assignedMaterialIds);
  // Another admin can only delete the Material once its Lotes are used up
  await deleteDbMaterialLots(db);

  await page.goto(`/part/${part.id}?tab=${PartTab.Materials}`);
  await assertFormLoaded(formPart);
  await holdRequestWhile({
    page,
    procedurePath: "partMaterial.addMaterialToPart",
    send: async () =>
      getTableRowByTestId(tableCompatiblePartMaterials, material.id).getByTestId(BUTTON_SUCCESS_TEST_ID).click(),
    meanwhile: async () => {
      await db.update(dbTableMaterial).set({ deletedAt: new Date() }).where(eq(dbTableMaterial.id, material.id));
    },
  });
  await expectRejectedToast(page, {
    code: "BAD_REQUEST",
    message: INACTIVE_MATERIAL_DELETED_MESSAGE,
    procedurePath: "partMaterial.addMaterialToPart",
  });
  await expect(getTableRowByTestId(tablePartMaterials, material.id)).toHaveCount(0);
  await expect(getTableRowByTestId(tableCompatiblePartMaterials, material.id)).toHaveCount(0);
  expect(
    (await db.query.dbTablePartMaterial.findMany({ where: { partId: part.id } }))
      .map(({ materialId }) => materialId)
      .sort((a, b) => a - b),
  ).toEqual([...assignedMaterialIds].sort((a, b) => a - b));
});

test("keep a material when its delete dialog is dismissed, and list every material of a part at once", async ({
  page,
  db,
}) => {
  await test.step("dismissing the delete dialog of a material keeps it in the part", async () => {
    const part = activeParts.find((activePart) => getMockPartMaterials(activePart).length > 0)!;
    const partMaterials = getMockPartMaterials(part);
    const material = partMaterials[0];

    await page.goto(`/part/${part.id}?tab=${PartTab.Materials}`);
    await assertFormLoaded(formPart);
    await getTableRowByTestId(tablePartMaterials, material.id).getByTestId(BUTTON_DELETE_TEST_ID).click();
    const dialog = page.getByTestId(DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();

    await assertTableRowCount(tablePartMaterials, partMaterials.length);
    await expect(getTableRowByTestId(tablePartMaterials, material.id)).toBeVisible();
    expect(
      await db.query.dbTablePartMaterial.findFirst({ where: { materialId: material.id, partId: part.id } }),
    ).toBeDefined();
  });

  await test.step("list every material of a part at once, without paging", async () => {
    const part = activeParts[0];
    const [shape] = await db.insert(dbTableShape).values({ name: "Many materials shape" }).returning();
    const [rawMaterial] = await db
      .insert(dbTableRawMaterial)
      .values({ name: "Many materials raw material" })
      .returning();
    // More than the default page of 10 rows of a table
    const materials = await db
      .insert(dbTableMaterial)
      .values(
        Array.from({ length: 11 }, (_, index) => ({
          rawMaterialId: rawMaterial.id,
          shapeId: shape.id,
          width: String(index + 1),
        })),
      )
      .returning();
    await db
      .insert(dbTablePartMaterial)
      .values(materials.map((material) => ({ materialId: material.id, partId: part.id })));
    const partMaterialsCount = getMockPartMaterials(part).length + materials.length;

    await page.goto(`/part/${part.id}?tab=${PartTab.Materials}`);
    await assertFormLoaded(formPart);
    await assertTableRowCount(tablePartMaterials, partMaterialsCount);
    await expect(getTableRows(tablePartMaterials)).toHaveCount(partMaterialsCount);
    await expect(getTablePagerButton(tablePartMaterials, NEXT_PAGE_LABEL)).not.toBeVisible();
  });
});

test("add stock to every part without an existing part stock", async ({ page, db }) => {
  // Productions also count as stock, and every Artículo of the mock data has some
  await db.delete(dbTablePartProduction).where(
    inArray(
      dbTablePartProduction.productionOrderId,
      mockProductionOrders
        .filter((productionOrder) => !mockPartStock.some((partStock) => partStock.partId === productionOrder.partId))
        .map((productionOrder) => productionOrder.id),
    ),
  );

  const partsWithoutStock = [];
  for (const part of activeParts) {
    if ((await getLatestPartStockTransactionByPartId(part.id)) === undefined) {
      partsWithoutStock.push(part);
    }
  }
  expect(partsWithoutStock.length, "Wrong test set up: Some Artículo should have no stock").toBeGreaterThan(0);

  const dialogPartStock = page.getByTestId(DIALOG_PART_STOCK_TEST_ID);
  for (const [index, part] of partsWithoutStock.entries()) {
    const newQuantity = String(1234 + index);

    await page.goto("/part");
    const partRow = getTableRowByTestId(tablePart, part.id);
    await expect(partRow.getByTestId("partStockQuantity")).toHaveText("");

    await partRow.getByTestId(DIALOG_PART_STOCK_TRIGGER_TEST_ID).click();
    await expect(dialogPartStock).toBeVisible();
    await assertFormLoaded(dialogPartStock);

    const inputQuantity = getFormInputByLabel(
      dialogPartStock,
      PART_STOCK_UPDATE_QUANTITY_LABEL,
      InputElementType.Number,
    );
    await expect(inputQuantity).toHaveValue("");
    await inputQuantity.pressSequentially(newQuantity);
    await expect(inputQuantity).toHaveValue(newQuantity);

    const buttonSubmit = dialogPartStock.getByTestId(BUTTON_SUBMIT_TEST_ID);
    await expect(buttonSubmit).toBeEnabled();
    await buttonSubmit.click();

    await expect(dialogPartStock).not.toBeVisible();
    await expect(partRow.getByTestId("partStockQuantity")).toHaveText(newQuantity);

    const newPartStock = await getLatestPartStockTransactionByPartId(part.id);
    expect(newPartStock?.initialQuantity).toBeUndefined();
    expect(newPartStock?.finalQuantity).toBe(Number(newQuantity));
  }
});

test("list, create, edit and delete the features of every part", async ({ page, db }) => {
  const tablePartFeatures = formPart.getByTestId(TABLE_PART_FEATURES_TEST_ID);
  const dialogCreatePartFeature = page.getByTestId(DIALOG_CREATE_PART_FEATURE_TEST_ID);

  for (const part of activeParts) {
    const partFeatures = mockPartFeatures.filter((partFeature) => partFeature.partId === part.id);

    await page.goto(`/part/${part.id}?tab=${PartTab.Blueprints}`);
    await assertFormLoaded(formPart);

    await assertTableRowCount(tablePartFeatures, partFeatures.length);
    for (const partFeature of partFeatures) {
      await expect(getEditableCellById(getTableRowByTestId(tablePartFeatures, partFeature.id), "feature")).toHaveValue(
        partFeature.feature,
      );
    }

    const newFeature = `Característica nueva de ${part.id}`;
    await formPart.getByTestId(BUTTON_CREATE_PART_FEATURE_TEST_ID).click();
    await expect(dialogCreatePartFeature).toBeVisible();
    // The form is validated as it opens, so the missing Característica is marked before anything is typed
    await expect(getFormInputByLabel(getInvalidFields(dialogCreatePartFeature), PART_FEATURE_FORM_LABEL)).toHaveCount(
      1,
    );
    await getFormInputByLabel(dialogCreatePartFeature, PART_FEATURE_FORM_LABEL).fill(newFeature);
    await dialogCreatePartFeature.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expect(dialogCreatePartFeature).toBeHidden();
    await expectSingleSuccessToast(page, PART_FEATURE_CREATED_MESSAGE);
    expect((await db.query.dbTablePartFeature.findFirst({ where: { feature: newFeature } }))?.partId).toBe(part.id);
    await assertTableRowCount(tablePartFeatures, partFeatures.length + 1);

    for (const partFeature of partFeatures) {
      const updatedFeature = `Característica editada ${partFeature.id}`;
      const inputFeature = getEditableCellById(getTableRowByTestId(tablePartFeatures, partFeature.id), "feature");
      await inputFeature.fill(updatedFeature);
      await inputFeature.blur();
      await expectSingleSuccessToast(page, PART_FEATURE_EDITED_MESSAGE);
      expect((await db.query.dbTablePartFeature.findFirst({ where: { id: partFeature.id } }))?.feature).toBe(
        updatedFeature,
      );
    }

    // A feature that has quality checks keeps them, so it cannot be deleted
    const checkedFeatures = partFeatures.filter((partFeature) =>
      mockQualityChecks.some((check) => check.partFeatureId === partFeature.id),
    );
    let remainingFeatures = partFeatures.length + 1;
    for (const partFeature of partFeatures) {
      const isChecked = checkedFeatures.includes(partFeature);
      await clearToasts(page);
      await openAndConfirmAlertDialog(
        page,
        getTableRowByTestId(tablePartFeatures, partFeature.id).getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );

      if (isChecked) {
        await expectRejectedToast(page, {
          code: "BAD_REQUEST",
          message: PART_FEATURE_CHECKED_DELETE_ERROR_MESSAGE,
          procedurePath: "partFeature.delete",
        });
        await expect(getTableRowByTestId(tablePartFeatures, partFeature.id)).toHaveCount(1);
        expect(await db.query.dbTablePartFeature.findFirst({ where: { id: partFeature.id } })).toBeDefined();
      } else {
        remainingFeatures--;
        await expect(getTableRowByTestId(tablePartFeatures, partFeature.id)).toHaveCount(0);
        expect(await db.query.dbTablePartFeature.findFirst({ where: { id: partFeature.id } })).toBeUndefined();
      }
      await assertTableRowCount(tablePartFeatures, remainingFeatures);
    }

    expect(await db.query.dbTablePartFeature.findMany({ where: { partId: part.id }, orderBy: { id: "asc" } })).toEqual([
      ...checkedFeatures.map((partFeature) => expect.objectContaining({ id: partFeature.id })),
      expect.objectContaining({ feature: newFeature }),
    ]);
  }
});

test("a part cannot have two features with the same name, but different parts can", async ({ page, db }) => {
  const tablePartFeatures = formPart.getByTestId(TABLE_PART_FEATURES_TEST_ID);
  const dialogCreatePartFeature = page.getByTestId(DIALOG_CREATE_PART_FEATURE_TEST_ID);
  const getPartFeatures = (partId: number) => mockPartFeatures.filter((partFeature) => partFeature.partId === partId);
  const part = activeParts.find((activePart) => getPartFeatures(activePart.id).length >= 2)!;
  expect(part, "Wrong test set up: Some part should have at least two features").toBeDefined();
  const otherPart = activeParts.find((activePart) => activePart.id !== part.id)!;
  const [firstFeature, secondFeature] = getPartFeatures(part.id);
  const expectDuplicatedRejected = () =>
    expectUniqueViolationRejected(
      uniqueColumnsViolation(PART_FEATURE_CONSTRAINT, dbTablePartFeature, [
        [dbTablePartFeature.partId, part.id],
        [dbTablePartFeature.feature, firstFeature.feature],
      ]),
      PART_FEATURE_NAME_TAKEN_MESSAGE,
    );
  const createPartFeature = async (feature: string) => {
    await formPart.getByTestId(BUTTON_CREATE_PART_FEATURE_TEST_ID).click();
    await getFormInputByLabel(dialogCreatePartFeature, PART_FEATURE_FORM_LABEL).fill(feature);
    await dialogCreatePartFeature.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
  };

  await page.goto(`/part/${part.id}?tab=${PartTab.Blueprints}`);
  await assertFormLoaded(formPart);
  await assertTableRowCount(tablePartFeatures, getPartFeatures(part.id).length);

  await createPartFeature(firstFeature.feature);
  await expectSingleToast(page, PART_FEATURE_NAME_TAKEN_MESSAGE);
  expectDuplicatedRejected();
  await expect(dialogCreatePartFeature).toBeVisible();
  await closeDialog(dialogCreatePartFeature);
  await assertTableRowCount(tablePartFeatures, getPartFeatures(part.id).length);

  const inputSecondFeature = getEditableCellById(getTableRowByTestId(tablePartFeatures, secondFeature.id), "feature");
  await inputSecondFeature.fill(firstFeature.feature);
  await inputSecondFeature.blur();
  await expectSingleToast(page, PART_FEATURE_NAME_TAKEN_MESSAGE);
  expectDuplicatedRejected();
  expect((await db.query.dbTablePartFeature.findFirst({ where: { id: secondFeature.id } }))?.feature).toBe(
    secondFeature.feature,
  );

  await expectUniqueViolation(
    db.insert(dbTablePartFeature).values({ feature: firstFeature.feature, partId: part.id }),
    PART_FEATURE_CONSTRAINT,
  );

  // Another part can use the same name
  await page.goto(`/part/${otherPart.id}?tab=${PartTab.Blueprints}`);
  await assertFormLoaded(formPart);
  await createPartFeature(firstFeature.feature);
  await expect(dialogCreatePartFeature).toBeHidden();
  await expectSingleSuccessToast(page, PART_FEATURE_CREATED_MESSAGE);
  expect(await db.query.dbTablePartFeature.findMany({ where: { feature: firstFeature.feature } })).toHaveLength(2);
});

test("a feature can have a range of up to 2 decimals whose minimum cannot exceed its maximum", async ({ page, db }) => {
  const tablePartFeatures = formPart.getByTestId(TABLE_PART_FEATURES_TEST_ID);
  const dialogCreatePartFeature = page.getByTestId(DIALOG_CREATE_PART_FEATURE_TEST_ID);
  const inputMinValue = dialogCreatePartFeature.getByTestId(INPUT_MIN_VALUE_TEST_ID);
  const inputMaxValue = dialogCreatePartFeature.getByTestId(INPUT_MAX_VALUE_TEST_ID);
  const buttonSubmit = dialogCreatePartFeature.getByTestId(BUTTON_SUBMIT_TEST_ID);
  const part = activeParts[0];
  const feature = "Diámetro con tolerancia";

  await page.goto(`/part/${part.id}?tab=${PartTab.Blueprints}`);
  await assertFormLoaded(formPart);
  await formPart.getByTestId(BUTTON_CREATE_PART_FEATURE_TEST_ID).click();
  await getFormInputByLabel(dialogCreatePartFeature, PART_FEATURE_FORM_LABEL).fill(feature);
  await inputMinValue.fill("5,5");
  await inputMaxValue.fill("5");
  await expect(buttonSubmit).toBeDisabled();

  await inputMaxValue.fill("5,75");
  await expect(buttonSubmit).toBeEnabled();
  await buttonSubmit.click();
  await expect(dialogCreatePartFeature).toBeHidden();
  await expectSingleSuccessToast(page, PART_FEATURE_CREATED_MESSAGE);
  const created = (await db.query.dbTablePartFeature.findFirst({ where: { feature, partId: part.id } }))!;
  expect([created.minValue, created.maxValue]).toEqual(["5.5", "5.75"]);

  const row = getTableRowByTestId(tablePartFeatures, created.id);
  await expect(getEditableCellById(row, "minValue")).toHaveValue("5,5");
  const inputMax = getEditableCellById(row, "maxValue");
  await inputMax.fill("");
  await inputMax.blur();
  await expectSingleSuccessToast(page, PART_FEATURE_EDITED_MESSAGE);
  expect((await db.query.dbTablePartFeature.findFirst({ where: { id: created.id } }))?.maxValue).toBeNull();
});

test("the range of a feature that has quality checks cannot change but its name can", async ({ page, db }) => {
  const checkedFeature = mockPartFeatures.find(
    ({ id, maxValue, minValue }) =>
      minValue !== null && maxValue !== null && mockQualityChecks.some(({ partFeatureId }) => partFeatureId === id),
  )!;
  expect(checkedFeature, "Wrong test set up: Some ranged Característica should have checks").toBeDefined();
  const renamedFeature = `${checkedFeature.feature} renombrada`;

  await page.goto(`/part/${checkedFeature.partId}?tab=${PartTab.Blueprints}`);
  await assertFormLoaded(formPart);
  const row = getTableRowByTestId(formPart.getByTestId(TABLE_PART_FEATURES_TEST_ID), checkedFeature.id);
  const inputMin = getEditableCellById(row, "minValue");
  const inputMax = getEditableCellById(row, "maxValue");

  for (const [input, value] of [
    [inputMin, "11"],
    [inputMax, ""],
  ] as const) {
    await input.fill(value);
    await input.blur();
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: PART_FEATURE_CHECKED_RANGE_ERROR_MESSAGE,
      procedurePath: "partFeature.update",
    });
    await expect(inputMin).toHaveValue(checkedFeature.minValue!.replace(".", ","));
    await expect(inputMax).toHaveValue(checkedFeature.maxValue!.replace(".", ","));
    const unchanged = (await db.query.dbTablePartFeature.findFirst({ where: { id: checkedFeature.id } }))!;
    expect([unchanged.minValue, unchanged.maxValue]).toEqual([checkedFeature.minValue, checkedFeature.maxValue]);
  }

  const inputFeature = getEditableCellById(row, "feature");
  await inputFeature.fill(renamedFeature);
  await inputFeature.blur();
  await expectSingleSuccessToast(page, PART_FEATURE_EDITED_MESSAGE);
  const renamed = (await db.query.dbTablePartFeature.findFirst({ where: { id: checkedFeature.id } }))!;
  expect([renamed.feature, renamed.minValue, renamed.maxValue]).toEqual([
    renamedFeature,
    checkedFeature.minValue,
    checkedFeature.maxValue,
  ]);

  const uncheckedFeature = mockPartFeatures.find(
    ({ id, maxValue, minValue, partId }) =>
      partId === checkedFeature.partId &&
      (minValue !== null || maxValue !== null) &&
      !mockQualityChecks.some(({ partFeatureId }) => partFeatureId === id),
  )!;
  expect(uncheckedFeature, "Wrong test set up: Some ranged Característica of the part has no checks").toBeDefined();
  const inputUncheckedMax = getEditableCellById(
    getTableRowByTestId(formPart.getByTestId(TABLE_PART_FEATURES_TEST_ID), uncheckedFeature.id),
    "maxValue",
  );
  // The cell only holds the edited value, so the page validates it against the stored minimum
  expect(uncheckedFeature.minValue, "Wrong test set up: The Característica should have a minimum").not.toBeNull();
  await inputUncheckedMax.fill(String(Number(uncheckedFeature.minValue) - 1).replace(".", ","));
  await inputUncheckedMax.blur();
  await expectSingleToast(page, {
    title: PART_FEATURE_EDIT_VALIDATION_ERROR_MESSAGE,
    type: ToastType.Error,
  });
  await expect(inputUncheckedMax).toHaveValue((uncheckedFeature.maxValue ?? "").replace(".", ","));
  expect((await db.query.dbTablePartFeature.findFirst({ where: { id: uncheckedFeature.id } }))?.maxValue).toBe(
    uncheckedFeature.maxValue,
  );

  await inputUncheckedMax.fill("-0,25");
  await inputUncheckedMax.blur();
  await expectSingleSuccessToast(page, PART_FEATURE_EDITED_MESSAGE);
  const updated = (await db.query.dbTablePartFeature.findFirst({ where: { id: uncheckedFeature.id } }))!;
  expect(Number(updated.maxValue)).toBe(-0.25);
  expect(updated.minValue).toBe(uncheckedFeature.minValue);
});

test(
  "another tab sees the blueprints uploaded, renamed and deleted without reloading",
  { annotation: TestAnnotations.ResetBlueprints },
  async ({ page, openPage }) => {
    const part = activeParts.find((activePart) =>
      mockBlueprints.some((blueprint) => blueprint.partId === activePart.id),
    )!;
    const mockBlueprint = mockBlueprints.find((blueprint) => blueprint.partId === part.id)!;
    const url = `/part/${part.id}?tab=${PartTab.Blueprints}`;
    const dialogCreateBlueprint = page.getByTestId(DIALOG_CREATE_BLUEPRINT_TEST_ID);
    const dialogEditBlueprint = page.getByTestId(DIALOG_EDIT_BLUEPRINT_TEST_ID);

    const otherPage = await openPage({ userMode: UserMode.Admin });
    await otherPage.goto(url);
    const otherFormPart = otherPage.getByTestId(FORM_PART_TEST_ID);
    await assertFormLoaded(otherFormPart);
    await page.goto(url);
    await assertFormLoaded(formPart);

    const newBlueprintName = `NewBlueprint-${part.id}`;
    await formPart.getByTestId(BUTTON_ADD_BLUEPRINT_TEST_ID).click();
    await setInputFiles(
      page,
      getFormInputByLabel(dialogCreateBlueprint, BLUEPRINT_LABEL, InputElementType.File),
      path.join(MOCK_DATA_PATH, "sample.pdf"),
    );
    await getFormInputByLabel(dialogCreateBlueprint, NAME_LABEL).fill(newBlueprintName);
    await dialogCreateBlueprint.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expect(dialogCreateBlueprint).not.toBeVisible();
    const newBlueprint = (await getBlueprintsByPartId(part.id)).find(
      (blueprint) => blueprint.fileName === newBlueprintName,
    )!;
    const otherCardNew = otherFormPart.getByTestId(getCardBlueprintTestId(newBlueprint.id));
    await expect(otherCardNew).toContainText(newBlueprintName);

    const renamedName = `Renamed-${mockBlueprint.id}`;
    await formPart.getByTestId(getCardBlueprintTestId(mockBlueprint.id)).getByTestId(BUTTON_EDIT_TEST_ID).click();
    await getFormInputByLabel(dialogEditBlueprint, NAME_LABEL).fill(renamedName);
    await dialogEditBlueprint.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expect(dialogEditBlueprint).not.toBeVisible();
    await expect(otherFormPart.getByTestId(getCardBlueprintTestId(mockBlueprint.id))).toContainText(renamedName);

    await openAndConfirmAlertDialog(
      page,
      formPart.getByTestId(getCardBlueprintTestId(newBlueprint.id)).getByTestId(BUTTON_DELETE_TEST_ID),
      DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
    );
    await expect(otherCardNew).not.toBeVisible();
  },
);

test(
  "upload, rename and delete the blueprints of every part",
  { annotation: TestAnnotations.ResetBlueprints },
  async ({ page }) => {
    const newBlueprintFilePath = path.join(MOCK_DATA_PATH, "sample.pdf");
    const dialogCreateBlueprint = page.getByTestId(DIALOG_CREATE_BLUEPRINT_TEST_ID);
    const dialogEditBlueprint = page.getByTestId(DIALOG_EDIT_BLUEPRINT_TEST_ID);

    for (const part of activeParts) {
      const mockPartBlueprints = mockBlueprints.filter((blueprint) => blueprint.partId === part.id);
      expect(await getBlueprintsByPartId(part.id)).toHaveLength(mockPartBlueprints.length);

      await page.goto(`/part/${part.id}?tab=${PartTab.Blueprints}`);
      await assertFormLoaded(formPart);

      // Its folder is created if it has none yet
      await formPart.getByTestId(BUTTON_ADD_BLUEPRINT_TEST_ID).click();
      await expect(dialogCreateBlueprint).toBeVisible();
      const inputFilename = getFormInputByLabel(dialogCreateBlueprint, NAME_LABEL);
      await expect(inputFilename).toHaveValue("");
      await setInputFiles(
        page,
        getFormInputByLabel(dialogCreateBlueprint, BLUEPRINT_LABEL, InputElementType.File),
        newBlueprintFilePath,
      );
      await expect(inputFilename).toHaveValue(path.parse(newBlueprintFilePath).name);
      const newBlueprintName = `NewBlueprint-${part.id}`;
      await inputFilename.fill(newBlueprintName);
      await dialogCreateBlueprint.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogCreateBlueprint).not.toBeVisible();

      const dbBlueprints = await getBlueprintsByPartId(part.id);
      expect(dbBlueprints).toHaveLength(mockPartBlueprints.length + 1);
      const newDbBlueprint = dbBlueprints.find(
        (blueprint) => !mockPartBlueprints.some((mockBlueprint) => mockBlueprint.id === blueprint.id),
      );
      expect(newDbBlueprint).toMatchObject({ fileName: newBlueprintName, partId: part.id });
      expect(newDbBlueprint!.createdAt).toBeInstanceOf(Date);
      expect(
        await getBlueprintPath({ checkIfFileExists: true, fileName: newBlueprintName, partId: part.id }),
      ).toBeTruthy();
      await expect(formPart.getByTestId(getCardBlueprintTestId(newDbBlueprint!.id))).toBeVisible();

      for (const blueprint of dbBlueprints) {
        const renamedBlueprintName = `Renamed-${blueprint.id}`;
        const cardBlueprint = formPart.getByTestId(getCardBlueprintTestId(blueprint.id));
        await cardBlueprint.getByTestId(BUTTON_EDIT_TEST_ID).click();
        await expect(dialogEditBlueprint).toBeVisible();

        const inputEditFilename = getFormInputByLabel(dialogEditBlueprint, NAME_LABEL);
        await expect(inputEditFilename).toHaveValue(blueprint.fileName);
        await inputEditFilename.fill(`${renamedBlueprintName}.pdf`);
        await dialogEditBlueprint.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
        await expect(dialogEditBlueprint).not.toBeVisible();

        expect(await getBlueprintById(blueprint.id)).toMatchObject({ fileName: renamedBlueprintName, partId: part.id });
        expect(
          await getBlueprintPath({ checkIfFileExists: true, fileName: renamedBlueprintName, partId: part.id }),
        ).toBeTruthy();
      }

      // A Plano cannot take the name of another one, which would replace its file
      await formPart.getByTestId(BUTTON_ADD_BLUEPRINT_TEST_ID).click();
      await expect(dialogCreateBlueprint).toBeVisible();
      await setInputFiles(
        page,
        getFormInputByLabel(dialogCreateBlueprint, BLUEPRINT_LABEL, InputElementType.File),
        newBlueprintFilePath,
      );
      const takenBlueprintName = `Renamed-${dbBlueprints[0].id}`;
      await getFormInputByLabel(dialogCreateBlueprint, NAME_LABEL).fill(takenBlueprintName);
      await dialogCreateBlueprint.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expectSingleToast(page, BLUEPRINT_FILE_NAME_TAKEN_MESSAGE(takenBlueprintName));
      expectRejectedMutation({
        code: "CONFLICT",
        message: BLUEPRINT_FILE_NAME_TAKEN_MESSAGE(takenBlueprintName),
        procedurePath: "blueprint.create",
      });
      await closeDialog(dialogCreateBlueprint);
      expect(await getBlueprintsByPartId(part.id)).toHaveLength(dbBlueprints.length);

      for (const blueprint of dbBlueprints) {
        const fileName = `Renamed-${blueprint.id}`;
        const blueprintPath = await getBlueprintPath({ checkIfFileExists: true, fileName, partId: part.id });
        expect(blueprintPath).toBeTruthy();
        const cardBlueprint = formPart.getByTestId(getCardBlueprintTestId(blueprint.id));

        await openAndConfirmAlertDialog(
          page,
          cardBlueprint.getByTestId(BUTTON_DELETE_TEST_ID),
          DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
        );

        await expectSingleToast(page, {
          description: BLUEPRINT_DELETED_DESCRIPTION(fileName),
          title: BLUEPRINT_DELETED_MESSAGE,
          type: ToastType.Success,
        });
        await expect(cardBlueprint).not.toBeVisible();
        expect(await getBlueprintById(blueprint.id)).toBeUndefined();
        expect(
          await getBlueprintPath({ checkIfFileExists: true, fileName, logErrors: false, partId: part.id }),
        ).toBeNull();
        expectArchivedBlueprintFile(blueprintPath!, fileName);
      }
      expect(await getBlueprintsByPartId(part.id)).toHaveLength(0);
    }
  },
);

test(
  "delete every part when confirmed and restore it",
  { annotation: TestAnnotations.ResetBlueprints },
  async ({ page }) => {
    expect(
      activeParts.some((part) => mockBlueprints.filter((blueprint) => blueprint.partId === part.id).length > 1),
      "Wrong test set up: Some Artículo should have several Planos",
    ).toBe(true);
    expect(
      activeParts.some((part) => getMockActivePartSetsOfPart(part.id).length > 1),
      "Wrong test set up: Some Artículo should be a component of several active Conjuntos",
    ).toBe(true);
    expect(
      activeParts.some(
        (part) =>
          getMockActivePartSetsOfPart(part.id).length === 0 &&
          mockPartComponents.some((partComponent) => partComponent.componentPartId === part.id),
      ),
      "Wrong test set up: Some Artículo should only be a component of deleted Conjuntos",
    ).toBe(true);

    const setsHoldingDeletedParts = activeParts.filter((part) => getMockDeletedComponentsOfPart(part.id).length > 0);
    expect(setsHoldingDeletedParts.length, "Wrong test set up: Some Conjunto should hold a deleted Artículo").toBe(1);
    const showDeletedParts = async () => {
      await tablePart.getByTestId(POPOVER_PART_FILTERS_TEST_ID).getByTestId(POPOVER_TRIGGER_TEST_ID).click();
      const checkboxDeletedParts = getPopoverContent(page).getByTestId(CHECKBOX_FILTER_DELETED_PARTS_TEST_ID);
      await expect(checkboxDeletedParts).not.toBeChecked();
      await checkboxDeletedParts.click();
      // Changing the filter does not close the popover
      await expect(getPopoverContent(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(getPopoverContent(page)).toBeHidden();
    };
    const restorePart = async (partId: number) =>
      openAndConfirmAlertDialog(
        page,
        getTableRowByTestId(tablePart, partId).getByTestId(BUTTON_RESTORE_TEST_ID),
        DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
      );

    for (const part of activeParts.filter((activePart) => !setsHoldingDeletedParts.includes(activePart))) {
      const tableRowPart = getTableRowByTestId(tablePart, part.id);
      const blueprints = await getBlueprintsByPartId(part.id);
      const blueprintPaths = await Promise.all(
        blueprints.map(async (blueprint) =>
          getBlueprintPath({ checkIfFileExists: true, fileName: blueprint.fileName, partId: part.id }),
        ),
      );
      expect(blueprintPaths).not.toContain(null);

      // A component of an active Conjunto cannot be deleted until it is taken out of it
      const partSets = getMockActivePartSetsOfPart(part.id);
      if (partSets.length > 0) {
        await workflowDeletePart(page, part.id, getPartInActiveSetsErrorMessage(partSets));
        await workflowRemovePartFromActiveSets(page, part.id);
      }

      await workflowDeletePart(page, part.id);
      await assertTableRowCount(tablePart, activeParts.length - 1);

      // Its Planos are deleted, but their files are kept, renamed as deleted
      expect(await getBlueprintsByPartId(part.id)).toHaveLength(0);
      for (const [index, blueprint] of blueprints.entries()) {
        expectArchivedBlueprintFile(blueprintPaths[index]!, blueprint.fileName);
      }

      // Deleted Artículos are only listed when asked for, and restoring one does not bring its Planos back
      await showDeletedParts();
      await expect(tableRowPart).toBeVisible();

      await expect(tableRowPart.getByTestId(BUTTON_DELETE_TEST_ID)).toHaveCount(0);
      await restorePart(part.id);

      await expectSingleSuccessToast(page, PART_RESTORED_MESSAGE);
      await expect(tableRowPart.getByTestId(BUTTON_RESTORE_TEST_ID)).toHaveCount(0);
      await expect(tableRowPart.getByTestId(BUTTON_DELETE_TEST_ID)).toBeVisible();
      expect((await getPartById(part.id))?.deletedAt).toBeNull();
      expect(await getBlueprintsByPartId(part.id)).toHaveLength(0);
    }

    // A Conjunto holding a deleted Artículo is only restored once that one is
    for (const partSet of setsHoldingDeletedParts) {
      if (getMockActivePartSetsOfPart(partSet.id).length > 0) await workflowRemovePartFromActiveSets(page, partSet.id);
      await workflowDeletePart(page, partSet.id);
      await showDeletedParts();

      const deletedComponents = getMockDeletedComponentsOfPart(partSet.id);
      await restorePart(partSet.id);
      await expectRejectedToast(page, {
        code: "BAD_REQUEST",
        message: getPartSetHoldsDeletedPartsErrorMessage(deletedComponents),
        procedurePath: "part.restore",
      });
      expect((await getPartById(partSet.id))?.deletedAt).not.toBeNull();

      for (const part of [...deletedComponents, partSet]) {
        await restorePart(part.id);
        await expectSingleSuccessToast(page, PART_RESTORED_MESSAGE);
        await expect(getTableRowByTestId(tablePart, part.id).getByTestId(BUTTON_RESTORE_TEST_ID)).toHaveCount(0);
        expect((await getPartById(part.id))?.deletedAt).toBeNull();
      }
    }
  },
);

for (const part of activeParts) {
  test(`the deleted part ${part.id} keeps its production orders and its history`, async ({
    page,
    browser,
    baseURL,
  }) => {
    const productionOrders = mockProductionOrders.filter(
      (productionOrder) => productionOrder.partId === part.id && productionOrder.deletedAt === null,
    );
    const productionOrderStatuses = await Promise.all(
      productionOrders.map(async (productionOrder) => dbGetProductionOrderStatus(productionOrder)),
    );
    const partReferences = mockPartReferences.filter((partReference) => partReference.partId === part.id);
    const getPartReference = (partReferenceId: number | null) =>
      partReferences.find((partReference) => partReference.id === partReferenceId);
    const sellOrderLines = mockSellOrderLines.filter(
      (line) =>
        getPartReference(line.partReferenceId) !== undefined &&
        line.deletedAt === null &&
        getMockSellOrderById(line.sellOrderId)?.deletedAt === null,
    );
    const pendingDeliveryNoteLines = mockDeliveryNoteLines.filter(
      (line) =>
        getPartReference(line.partReferenceId) !== undefined &&
        getMockDeliveryNoteById(line.deliveryNoteId)?.invoiceId === null,
    );

    await workflowRemovePartFromActiveSets(page, part.id);
    await workflowDeletePart(page, part.id);

    // Its Órdenes de producción keep going
    await gotoProductionOrdersWithStatuses(page, Object.values(ProductionOrderStatus));
    for (const [index, productionOrder] of productionOrders.entries()) {
      expect(await dbGetProductionOrderStatus((await getProductionOrderById(productionOrder.id))!)).toBe(
        productionOrderStatuses[index],
      );
      const rowProductionOrder = getTableRowByTestId(
        page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID),
        productionOrder.id,
      );
      await expect(rowProductionOrder.getByTestId("status")).toHaveText(
        translatedEnums.ProductionOrderStatus[productionOrderStatuses[index]],
      );
      await expect(rowProductionOrder).toContainText(part.description);
    }

    for (const machine of mockMachines.filter((mockMachine) =>
      productionOrders.some((productionOrder) => productionOrder.id === mockMachine.activeProductionOrderId),
    )) {
      await using machineContext = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
      await machineContext.addCookies([AppContextStorage.testCookie(baseURL!, UserMode.Machine, machine.id)]);
      const machinePage = await machineContext.newPage();
      await machinePage.goto("/production");
      await machinePage.waitForSelector("body[data-hydrated]");
      await expect(
        machinePage.getByText(`Orden de producción ${machine.activeProductionOrderId}`, { exact: true }),
      ).toBeVisible();
    }

    // The Pedidos de venta and Albaranes that used it keep showing it
    const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
    for (const sellOrderId of new Set(sellOrderLines.map((line) => line.sellOrderId))) {
      await page.goto(`/sell-order/${sellOrderId}`);
      await assertFormLoaded(formSellOrder);
      for (const sellOrderLine of sellOrderLines.filter((line) => line.sellOrderId === sellOrderId)) {
        const rowSellOrderLine = getTableRowByTestId(
          formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID),
          sellOrderLine.id,
        );
        await expect(rowSellOrderLine.getByTestId("part")).toContainText(
          getPartReference(sellOrderLine.partReferenceId)!.reference,
        );
        await expect(rowSellOrderLine.getByTestId("description")).toHaveText(part.description);
      }
    }

    for (const deliveryNoteId of new Set(pendingDeliveryNoteLines.map((line) => line.deliveryNoteId))) {
      const dialogCreateEditDeliveryNote = await workflowOpenEditDeliveryNote(page, deliveryNoteId);
      for (const deliveryNoteLine of pendingDeliveryNoteLines.filter(
        (line) => line.deliveryNoteId === deliveryNoteId,
      )) {
        await expect(
          getTableRowByTestId(
            dialogCreateEditDeliveryNote.getByTestId(TABLE_DELIVERY_NOTE_LINE_TEST_ID),
            deliveryNoteLine.id,
          ).getByTestId("partReference"),
        ).toHaveText(getPartReference(deliveryNoteLine.partReferenceId)!.reference);
      }
    }

    // ...but it can no longer be picked
    for (const client of activeClients) {
      const sellOrder = getMockEditableSellOrder(client.id);
      if (sellOrder === undefined) {
        continue;
      }
      const tablePickerPart = await workflowOpenSellOrderLinePartPicker(page, sellOrder.id);
      await expect(getTableRowByTestId(tablePickerPart, part.id)).toHaveCount(0);
      await assertTableRowCount(
        tablePickerPart,
        getMockClientParts({ clientId: client.id, includePartReferenceNullClientId: true }).filter(
          (clientPart) => clientPart.id !== part.id,
        ).length,
      );
    }

    // Its page shows it read only until it is restored
    await page.goto(`/part/${part.id}`);
    await assertFormLoaded(formPart);
    await expect(formPart.getByTestId(BADGE_PART_DELETED_TEST_ID)).toBeVisible();
    await expect(formPart.getByTestId(BUTTON_SUBMIT_TEST_ID)).toHaveCount(0);

    await openAndConfirmAlertDialog(
      page,
      formPart.getByTestId(BUTTON_RESTORE_TEST_ID),
      DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
    );

    const deletedComponents = getMockDeletedComponentsOfPart(part.id);
    if (deletedComponents.length > 0) {
      await expectRejectedToast(page, {
        code: "BAD_REQUEST",
        message: getPartSetHoldsDeletedPartsErrorMessage(deletedComponents),
        procedurePath: "part.restore",
      });
      await expect(formPart.getByTestId(BADGE_PART_DELETED_TEST_ID)).toBeVisible();
      return;
    }

    await expect(formPart.getByTestId(BADGE_PART_DELETED_TEST_ID)).not.toBeVisible();
    await expect(formPart.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeVisible();
    expect((await getPartById(part.id))?.deletedAt).toBeNull();
  });
}

for (const partReference of activePartReferences) {
  test(`the deleted part reference ${partReference.id} is not suggested, its sell order lines keep it and it can be restored`, async ({
    page,
  }) => {
    const sellOrderLines = mockSellOrderLines.filter(
      (line) => line.partReferenceId === partReference.id && getMockSellOrderById(line.sellOrderId)?.deletedAt === null,
    );
    const rowPartReference = getTableRowByTestId(tablePartReferences, partReference.id);

    async function expectSuggested(isSuggested: boolean) {
      for (const client of activeClients.filter(
        (activeClient) => partReference.clientId === null || partReference.clientId === activeClient.id,
      )) {
        const sellOrder = getMockEditableSellOrder(client.id);
        if (sellOrder === undefined) {
          continue;
        }
        const isPartOffered =
          isSuggested ||
          getMockPartReferences({
            clientId: client.id,
            includeNullClientId: true,
            partId: partReference.partId,
          }).some((otherPartReference) => otherPartReference.id !== partReference.id);

        const tablePickerPart = await workflowOpenSellOrderLinePartPicker(page, sellOrder.id);
        const rowPickerPart = getTableRowByTestId(tablePickerPart, partReference.partId);
        await expect(rowPickerPart).toHaveCount(isPartOffered ? 1 : 0);
        if (isPartOffered) {
          await (isSuggested
            ? expect(rowPickerPart.getByTestId("reference")).toContainText(partReference.reference)
            : expect(rowPickerPart.getByTestId("reference")).not.toContainText(partReference.reference));
        }
      }
    }

    await page.goto(`/part/${partReference.partId}`);
    await assertFormLoaded(formPart);
    await expect(rowPartReference.getByTestId(TOOLTIP_DELETED_TEST_ID)).toHaveCount(0);
    await openAndConfirmAlertDialog(
      page,
      rowPartReference.getByTestId(BUTTON_DELETE_TEST_ID),
      DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
    );

    // The form keeps listing it, marked as deleted, so it can be restored
    await expect(rowPartReference.getByTestId(TOOLTIP_DELETED_TEST_ID)).toBeVisible();
    await rowPartReference.getByTestId(TOOLTIP_DELETED_TEST_ID).hover();
    await expect(page.getByText(PART_REFERENCE_DELETED_TOOLTIP_MESSAGE)).toBeVisible();
    await expect(rowPartReference.getByTestId(BUTTON_DELETE_TEST_ID)).toHaveCount(0);
    await expect(rowPartReference.getByTestId(BUTTON_EDIT_TEST_ID)).toHaveCount(0);
    await assertTableRowCount(tablePartReferences, getFormPartReferences(partReference.partId).length);
    expect((await getPartReferenceById(partReference.id))?.deletedAt).toBeInstanceOf(Date);

    await page.goto("/part");
    await expect(getTableRowByTestId(tablePart, partReference.partId).getByTestId("reference")).not.toContainText(
      partReference.reference,
    );

    // The Pedidos de venta that used it keep showing it
    const formSellOrder = page.getByTestId(FORM_SELL_ORDER_TEST_ID);
    for (const sellOrderLine of sellOrderLines) {
      await page.goto(`/sell-order/${sellOrderLine.sellOrderId}`);
      await assertFormLoaded(formSellOrder);
      await expect(
        getTableRowByTestId(formSellOrder.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), sellOrderLine.id).getByTestId(
          "part",
        ),
      ).toContainText(partReference.reference);
    }

    // ...but it can no longer be picked, so the Artículo is only offered through its other Referencias
    await expectSuggested(false);

    await page.goto(`/part/${partReference.partId}`);
    await assertFormLoaded(formPart);
    await openAndConfirmAlertDialog(
      page,
      rowPartReference.getByTestId(BUTTON_RESTORE_TEST_ID),
      DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
    );
    await expect(rowPartReference.getByTestId(TOOLTIP_DELETED_TEST_ID)).toHaveCount(0);
    await expect(rowPartReference.getByTestId(BUTTON_RESTORE_TEST_ID)).toHaveCount(0);
    await expect(rowPartReference.getByTestId(BUTTON_DELETE_TEST_ID)).toBeVisible();
    await assertTableRowCount(tablePartReferences, getFormPartReferences(partReference.partId).length);
    expect((await getPartReferenceById(partReference.id))?.deletedAt).toBeNull();

    await page.goto("/part");
    await expect(getTableRowByTestId(tablePart, partReference.partId).getByTestId("reference")).toContainText(
      partReference.reference,
    );
    await expectSuggested(true);
  });
}

test("update every part reference", async ({ page, db }) => {
  await test.step("editing a reference that does not exist shows an error and leaves a clean url", async () => {
    const path = `/part/${activePartReferences[0].partId}`;
    await page.goto(`${path}?editPartReferenceId=${mockPartReferences.length + 1}`);

    const dialogError = page.getByTestId(DIALOG_ERROR_GET_PART_REFERENCE_BY_ID_QUERY_TEST_ID);
    await expect(dialogError).toBeVisible();
    await closeDialog(dialogError);
    await expect(page).toHaveURL(path);
  });

  for (const partReference of activePartReferences) {
    const newClient = activeClients.find((client) => client.id !== partReference.clientId)!;
    const newReference = `UPDATED-REF-${partReference.id}`;
    const newDescription = `Updated Client Description ${partReference.id}`;

    expect(await getPartReferenceById(partReference.id)).toMatchObject({
      clientDescription: partReference.clientDescription,
      clientId: partReference.clientId,
      partId: partReference.partId,
      reference: partReference.reference,
    });

    await page.goto(`/part/${partReference.partId}`);
    await assertFormLoaded(formPart);
    await assertTableRowCount(tablePartReferences, getFormPartReferences(partReference.partId).length);

    const rowPartReference = getTableRowByTestId(tablePartReferences, partReference.id);
    await expect(rowPartReference).toContainText(partReference.reference);
    await rowPartReference.getByTestId(BUTTON_EDIT_TEST_ID).click();
    await expect(dialogCreateEditPartReference).toBeVisible();
    await assertFormLoaded(dialogCreateEditPartReference);

    await getFormInputByLabel(dialogCreateEditPartReference, REFERENCE_LABEL).fill(newReference);
    await getFormInputByLabel(dialogCreateEditPartReference, CLIENT_REFERENCE_DESCRIPTION_LABEL).fill(newDescription);
    const clientCombobox = dialogCreateEditPartReference.getByTestId(COMBOBOX_CLIENT_TEST_ID);
    await selectComboboxOption(page, clientCombobox, newClient.name);
    await assertComboboxValue(clientCombobox, String(newClient.id));

    await dialogCreateEditPartReference.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expect(dialogCreateEditPartReference).not.toBeVisible();

    await expect(rowPartReference).toContainText(newReference);
    await expect(rowPartReference).toContainText(newDescription);
    await expect(rowPartReference).toContainText(newClient.name);
    await expect(filterByExactText(getTableRows(tablePartReferences), partReference.reference)).toHaveCount(0);

    expect(await db.query.dbTablePartReference.findFirst({ where: { id: partReference.id } })).toMatchObject({
      clientDescription: newDescription,
      clientId: newClient.id,
      partId: partReference.partId,
      reference: newReference,
    });
  }
});

test("create a part reference for every part, unique for each client", async ({ page, db }) => {
  expect(activeClients.length, "Wrong test set up: Some Clientes should be active").toBeGreaterThan(1);
  const [newClient, ...otherClients] = activeClients;
  const tablePartReferencesRows = getTableRows(tablePartReferences);
  const clientCombobox = dialogCreateEditPartReference.getByTestId(COMBOBOX_CLIENT_TEST_ID);

  const submitPartReference = async (reference: string, clientName: string, description = "Client Description") => {
    await formPart.getByTestId(BUTTON_ADD_REFERENCE_TEST_ID).click();
    await expect(dialogCreateEditPartReference).toBeVisible();
    await getFormInputByLabel(dialogCreateEditPartReference, REFERENCE_LABEL).fill(reference);
    await getFormInputByLabel(dialogCreateEditPartReference, CLIENT_REFERENCE_DESCRIPTION_LABEL).fill(description);
    await selectComboboxOption(page, clientCombobox, clientName);
    await dialogCreateEditPartReference.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
  };

  for (const part of activeParts) {
    const partReferencesCount = getFormPartReferences(part.id).length;
    const newReference = `NEW-REF-${part.id}`;
    const newDescription = `New Client Description ${part.id}`;
    expect(await getPartReferencesByPartId(part.id)).toHaveLength(
      activePartReferences.filter((partReference) => partReference.partId === part.id).length,
    );

    await page.goto(`/part/${part.id}`);
    await assertFormLoaded(formPart);
    await assertTableRowCount(tablePartReferences, partReferencesCount);

    await submitPartReference(newReference, newClient.name, newDescription);

    await expectSingleSuccessToast(page, PART_REFERENCE_CREATED_MESSAGE);
    await expect(dialogCreateEditPartReference).not.toBeVisible();
    await expect(tablePartReferencesRows).toHaveCount(partReferencesCount + 1);
    const newReferenceRow = filterByExactText(tablePartReferencesRows, newReference);
    await expect(newReferenceRow.getByText(newDescription)).toBeVisible();
    await expect(newReferenceRow.getByText(newClient.name)).toBeVisible();
    expect(
      await db.query.dbTablePartReference.findFirst({ where: { partId: part.id, reference: newReference } }),
    ).toMatchObject({ clientDescription: newDescription, clientId: newClient.id });

    // The same Cliente cannot reuse the reference
    await submitPartReference(newReference, newClient.name);

    await expectSingleToast(page, PART_REFERENCE_TAKEN_MESSAGE);
    expectReferenceTaken(newClient.id, newReference);
    await expectUniqueViolation(
      db.insert(dbTablePartReference).values({
        clientDescription: newDescription,
        clientId: newClient.id,
        partId: part.id,
        reference: newReference,
      }),
      PART_REFERENCE_CONSTRAINT,
    );
    await closeDialog(dialogCreateEditPartReference);

    for (const [index, otherClient] of otherClients.entries()) {
      // ...but another Cliente can
      await submitPartReference(newReference, otherClient.name);
      await expect(dialogCreateEditPartReference).not.toBeVisible();
      await expectSingleSuccessToast(page, PART_REFERENCE_CREATED_MESSAGE);
      await expect(tablePartReferencesRows).toHaveCount(partReferencesCount + index * 2 + 2);
      const otherClientReference = await db.query.dbTablePartReference.findFirst({
        where: { clientId: otherClient.id, deletedAt: { isNull: true }, reference: newReference },
      });
      expect(otherClientReference).toBeDefined();

      // Deleting a Referencia frees it for its Cliente
      const rowOtherClientReference = getTableRowByTestId(tablePartReferences, otherClientReference!.id);
      await openAndConfirmAlertDialog(
        page,
        rowOtherClientReference.getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );
      await expectSingleSuccessToast(page, PART_REFERENCE_DELETED_MESSAGE);
      await expect(rowOtherClientReference.getByTestId(TOOLTIP_DELETED_TEST_ID)).toBeVisible();
      await expect(tablePartReferencesRows).toHaveCount(partReferencesCount + index * 2 + 2);

      await submitPartReference(newReference, otherClient.name);
      await expect(dialogCreateEditPartReference).not.toBeVisible();
      await expectSingleSuccessToast(page, PART_REFERENCE_CREATED_MESSAGE);
      await expect(tablePartReferencesRows).toHaveCount(partReferencesCount + index * 2 + 3);

      // ...so the deleted Referencia can no longer be restored
      await expectUniqueViolation(
        db
          .update(dbTablePartReference)
          .set({ deletedAt: null })
          .where(eq(dbTablePartReference.id, otherClientReference!.id)),
        PART_REFERENCE_CONSTRAINT,
      );
      await openAndConfirmAlertDialog(
        page,
        rowOtherClientReference.getByTestId(BUTTON_RESTORE_TEST_ID),
        DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
      );
      await expectSingleToast(page, PART_REFERENCE_TAKEN_MESSAGE);
      expectReferenceTaken(otherClient.id, newReference);
      await expect(rowOtherClientReference.getByTestId(TOOLTIP_DELETED_TEST_ID)).toBeVisible();
      expect((await getPartReferenceById(otherClientReference!.id))?.deletedAt).toBeInstanceOf(Date);
    }
  }
});

// PowerSync replicates the changes made straight in the database with some lag
const REPLICATION_LAG = { timeout: 30_000 };

// A paged table counts the rows of the current page, not all of them
async function expectCompatibleMaterialIds(materialIds: Array<number>, { paged = false } = {}) {
  await (paged
    ? expect(getTableRows(tableCompatiblePartMaterials)).toHaveCount(materialIds.length)
    : assertTableRowCount(tableCompatiblePartMaterials, materialIds.length, REPLICATION_LAG));
  for (const [position, materialId] of materialIds.entries()) {
    await expect(getTableRowByPosition(tableCompatiblePartMaterials, position)).toHaveAttribute(
      "data-testid",
      String(materialId),
      REPLICATION_LAG,
    );
  }
}

async function expectCompatibleMaterialsPage(current: number, total: number) {
  await expect(
    tableCompatiblePartMaterials
      .locator("xpath=preceding-sibling::div[1]")
      .getByText(PAGE_OF_MESSAGE(current, total), { exact: true }),
  ).toBeVisible();
}

const byWidth = (a: { width: string | null }, b: { width: string | null }) => Number(a.width) - Number(b.width);
const getIds = (materials: Array<{ id: number }>) => materials.map(({ id }) => id);
// One short of two full pages, so the last page is partial
const TWO_PAGES_OF_WIDTHS = Array.from({ length: COMPATIBLE_MATERIALS_PAGE_SIZE * 2 - 1 }, (_, index) =>
  String((index + 1) * 10),
);

test("list, page, filter and keep up to date the compatible materials of a part", async ({ page, db }) => {
  const part = activeParts[0];

  // A Forma of its own, so no other Material is compatible with the Artículo. Materiales of the same Forma and Medida
  // need different Materias primas
  const seedShape = async (name: string, rawMaterialCount: number, partToShape = part) => {
    const [shape] = await db
      .insert(dbTableShape)
      .values({ name: `${name} shape` })
      .returning();
    const rawMaterials = await db
      .insert(dbTableRawMaterial)
      .values(Array.from({ length: rawMaterialCount }, (_, index) => ({ name: `${name} raw material ${index + 1}` })))
      .returning();
    await db.update(dbTablePart).set({ shapeId: shape.id, width: "10" }).where(eq(dbTablePart.id, partToShape.id));
    const insertMaterials = async (rawMaterialId: number, widths: Array<string>) =>
      db
        .insert(dbTableMaterial)
        .values(widths.map((width) => ({ rawMaterialId, shapeId: shape.id, width })))
        .returning();
    return { insertMaterials, rawMaterials, shape };
  };
  const gotoPartMaterials = async (partId = part.id) => {
    await page.goto(`/part/${partId}?tab=${PartTab.Materials}`);
    await assertFormLoaded(formPart);
  };

  await test.step("list the compatible materials of every part by their numeric width", async () => {
    for (const activePart of activeParts) {
      const { insertMaterials, rawMaterials } = await seedShape(`Numeric width ${activePart.id}`, 1, activePart);
      // As text, "9" would be wider than "10" and "100" narrower than "25.5"
      const materials = await insertMaterials(rawMaterials[0].id, ["9", "10", "100", "25.5"]);

      await gotoPartMaterials(activePart.id);
      await expectCompatibleMaterialIds(
        getIds(materials.filter((material) => Number(material.width) >= 10).sort(byWidth)),
      );
    }
  });

  await test.step("list the compatible materials with the same width by their id", async () => {
    const { insertMaterials, rawMaterials } = await seedShape("Same width materials", 2);
    const [firstMaterial, narrowMaterial] = await insertMaterials(rawMaterials[0].id, ["25", "15"]);
    const [secondMaterial] = await insertMaterials(rawMaterials[1].id, ["20"]);

    await gotoPartMaterials();
    await expectCompatibleMaterialIds([narrowMaterial.id, secondMaterial.id, firstMaterial.id]);

    // The changed Material arrives last, but it still goes before the one of the same Medida with a greater id
    await db.update(dbTableMaterial).set({ width: "20" }).where(eq(dbTableMaterial.id, firstMaterial.id));
    await expectCompatibleMaterialIds([narrowMaterial.id, firstMaterial.id, secondMaterial.id]);
  });

  await test.step("keep the compatible materials up to date while they are listed", async () => {
    const { insertMaterials, rawMaterials } = await seedShape("Live materials", 2);
    const [firstMaterial] = await insertMaterials(rawMaterials[0].id, ["10"]);
    const [secondMaterial] = await insertMaterials(rawMaterials[1].id, ["20"]);

    await gotoPartMaterials();
    await expectCompatibleMaterialIds([firstMaterial.id, secondMaterial.id]);

    const [newMaterial] = await insertMaterials(rawMaterials[0].id, ["30"]);
    await expectCompatibleMaterialIds([firstMaterial.id, secondMaterial.id, newMaterial.id]);

    await db.update(dbTableMaterial).set({ deletedAt: new Date() }).where(eq(dbTableMaterial.id, firstMaterial.id));
    await expectCompatibleMaterialIds([secondMaterial.id, newMaterial.id]);

    // Deleting a Materia prima hides its Materiales, even though they are not deleted themselves
    await db
      .update(dbTableRawMaterial)
      .set({ deletedAt: new Date() })
      .where(eq(dbTableRawMaterial.id, rawMaterials[1].id));
    await expectCompatibleMaterialIds([newMaterial.id]);
  });

  await test.step("page through the compatible materials", async () => {
    const { insertMaterials, rawMaterials } = await seedShape("Paged materials", 1);
    const materials = (await insertMaterials(rawMaterials[0].id, TWO_PAGES_OF_WIDTHS)).sort(byWidth);
    const firstPageMaterials = materials.slice(0, COMPATIBLE_MATERIALS_PAGE_SIZE);
    const lastPageMaterials = materials.slice(COMPATIBLE_MATERIALS_PAGE_SIZE);
    const buttonNextPage = getTablePagerButton(tableCompatiblePartMaterials, NEXT_PAGE_LABEL);

    await gotoPartMaterials();
    await expectCompatibleMaterialsPage(1, 2);
    await expectCompatibleMaterialIds(getIds(firstPageMaterials), { paged: true });

    await buttonNextPage.click();
    await expectCompatibleMaterialsPage(2, 2);
    await expect(buttonNextPage).toBeDisabled();
    await expectCompatibleMaterialIds(getIds(lastPageMaterials), { paged: true });
    expect(page.url()).not.toContain(TABLE_COMPATIBLE_PART_MATERIALS_TEST_ID);

    for (const material of lastPageMaterials) {
      await getTableRowByTestId(tableCompatiblePartMaterials, material.id).getByTestId(BUTTON_SUCCESS_TEST_ID).click();
      await expectSingleSuccessToast(page, PART_MATERIAL_ASSIGNED_MESSAGE);
      await expect(getTableRowByTestId(tablePartMaterials, material.id)).toBeVisible();
    }

    // Emptying the last page goes back to the remaining one
    await expect(buttonNextPage).not.toBeVisible();
    await expectCompatibleMaterialIds(getIds(firstPageMaterials), { paged: true });
  });

  await test.step("filter the compatible materials by their raw material, starting over from the first page", async () => {
    const { insertMaterials, rawMaterials } = await seedShape("Filtered materials", 3);
    const [pagedRawMaterial, singleRawMaterial, emptyRawMaterial] = rawMaterials;
    // Still two pages once filtered, so staying on the second one would show rows
    const pagedMaterials = (await insertMaterials(pagedRawMaterial.id, TWO_PAGES_OF_WIDTHS)).sort(byWidth);
    const [singleMaterial] = await insertMaterials(singleRawMaterial.id, ["15"]);
    const allMaterials = [...pagedMaterials, singleMaterial].sort(byWidth);
    const comboboxRawMaterial = tableCompatiblePartMaterials.getByTestId(COMBOBOX_RAW_MATERIAL_TEST_ID);
    const buttonClearRawMaterial = comboboxRawMaterial.getByTestId(BUTTON_CLEAR_TEST_ID);
    const buttonNextPage = getTablePagerButton(tableCompatiblePartMaterials, NEXT_PAGE_LABEL);

    await gotoPartMaterials();
    await expect(buttonClearRawMaterial).not.toBeVisible();

    await buttonNextPage.click();
    await expectCompatibleMaterialsPage(2, 2);

    await selectComboboxOption(page, comboboxRawMaterial, pagedRawMaterial.name, String(pagedRawMaterial.id));
    await expectCompatibleMaterialsPage(1, 2);
    await expectCompatibleMaterialIds(getIds(pagedMaterials.slice(0, COMPATIBLE_MATERIALS_PAGE_SIZE)), { paged: true });

    await buttonNextPage.click();
    await expectCompatibleMaterialsPage(2, 2);

    await buttonClearRawMaterial.click();
    await expect(buttonClearRawMaterial).not.toBeVisible();
    await assertComboboxValue(comboboxRawMaterial, null);
    await expectCompatibleMaterialsPage(1, 2);
    await expectCompatibleMaterialIds(getIds(allMaterials.slice(0, COMPATIBLE_MATERIALS_PAGE_SIZE)), { paged: true });

    await selectComboboxOption(page, comboboxRawMaterial, singleRawMaterial.name, String(singleRawMaterial.id));
    await expect(buttonNextPage).not.toBeVisible();
    await expectCompatibleMaterialIds([singleMaterial.id], { paged: true });

    await selectComboboxOption(page, comboboxRawMaterial, emptyRawMaterial.name, String(emptyRawMaterial.id));
    await expect(getTableNoDataRow(tableCompatiblePartMaterials)).toHaveText(NO_COMPATIBLE_MATERIALS_MESSAGE);
  });

  await test.step("list every material when not only the compatible ones, and warn about the assigned ones that do not fit", async () => {
    const { insertMaterials, rawMaterials, shape } = await seedShape("Any materials", 1);
    const [narrowMaterial, compatibleMaterial] = await insertMaterials(rawMaterials[0].id, ["5", "10"]);
    const [otherShape] = await db.insert(dbTableShape).values({ name: "Any materials other shape" }).returning();
    const [otherShapeMaterial] = await db
      .insert(dbTableMaterial)
      .values({ rawMaterialId: rawMaterials[0].id, shapeId: otherShape.id, width: "30" })
      .returning();
    const checkboxOnlyCompatible = formPart.getByTestId(CHECKBOX_ONLY_COMPATIBLE_MATERIALS_TEST_ID);
    const comboboxShape = tableCompatiblePartMaterials.getByTestId(COMBOBOX_FILTER_SHAPE_TEST_ID);
    const inputWidth = tableCompatiblePartMaterials.getByTestId(INPUT_FILTER_WIDTH_TEST_ID);
    const addMaterial = async (materialId: number) => {
      await getTableRowByTestId(tableCompatiblePartMaterials, materialId).getByTestId(BUTTON_SUCCESS_TEST_ID).click();
      await expectSingleSuccessToast(page, PART_MATERIAL_ASSIGNED_MESSAGE);
    };
    const expectUnfitWarning = async (materialId: number, columnId: "shape" | "width", message: string) => {
      const tooltip = getTableRowByTestId(tablePartMaterials, materialId)
        .getByTestId(columnId)
        .getByTestId(TOOLTIP_UNFIT_MATERIAL_TEST_ID);
      await openPopover(tooltip);
      await expect(getPopoverContent(page)).toHaveText(message);
      await closePopover(page, tooltip);
    };

    await gotoPartMaterials();
    await expect(checkboxOnlyCompatible).toBeChecked();
    await expectCompatibleMaterialIds([compatibleMaterial.id]);
    await expect(comboboxShape).not.toBeVisible();
    await expect(inputWidth).not.toBeVisible();

    await checkboxOnlyCompatible.click();
    await selectComboboxOption(page, comboboxShape, shape.name, String(shape.id));
    await expectCompatibleMaterialIds([narrowMaterial.id, compatibleMaterial.id], { paged: true });
    await inputWidth.pressSequentially(narrowMaterial.width);
    await expectCompatibleMaterialIds([narrowMaterial.id], { paged: true });
    await selectComboboxOption(
      page,
      tableCompatiblePartMaterials.getByTestId(COMBOBOX_RAW_MATERIAL_TEST_ID),
      rawMaterials[0].name,
      String(rawMaterials[0].id),
    );
    await assertComboboxValue(comboboxShape, String(shape.id));
    await expect(inputWidth).toHaveValue(narrowMaterial.width);
    await expectCompatibleMaterialIds([narrowMaterial.id], { paged: true });
    await addMaterial(narrowMaterial.id);
    await expectUnfitWarning(narrowMaterial.id, "width", PART_MATERIAL_SMALLER_MESSAGE);

    await inputWidth.clear();
    await selectComboboxOption(page, comboboxShape, otherShape.name, String(otherShape.id));
    await expectCompatibleMaterialIds([otherShapeMaterial.id], { paged: true });
    await addMaterial(otherShapeMaterial.id);
    await expectUnfitWarning(otherShapeMaterial.id, "shape", PART_MATERIAL_OTHER_SHAPE_MESSAGE);
    await expect(
      getTableRowByTestId(tablePartMaterials, otherShapeMaterial.id).getByTestId(TOOLTIP_UNFIT_MATERIAL_TEST_ID),
    ).toHaveCount(1);

    // The hidden Forma and Medida filters no longer apply, nor once shown again
    await checkboxOnlyCompatible.click();
    await expect(comboboxShape).not.toBeVisible();
    await expectCompatibleMaterialIds([compatibleMaterial.id]);
    await checkboxOnlyCompatible.click();
    await assertComboboxValue(comboboxShape, null);
    await expect(inputWidth).toHaveValue("");
  });

  for (const missingField of ["width", "shape"] as const) {
    await test.step(`ask for the ${missingField} of a part before listing its compatible materials`, async () => {
      const { insertMaterials, rawMaterials, shape } = await seedShape(`Missing ${missingField} materials`, 1);
      const materials = (await insertMaterials(rawMaterials[0].id, TWO_PAGES_OF_WIDTHS)).sort(byWidth);
      const inputWidth = formPart.getByTestId(INPUT_WIDTH_TEST_ID);
      const comboboxShape = formPart.getByTestId(COMBOBOX_SHAPE_TEST_ID);

      // The Forma and Medida are edited in the General tab, and the unsaved values carry over to the Materiales tab
      await page.goto(`/part/${part.id}`);
      await assertFormLoaded(formPart);

      if (missingField === "width") {
        await inputWidth.clear();
      } else {
        await getClearComboboxButton(comboboxShape).click();
        await assertComboboxValue(comboboxShape, null);
      }
      await page.getByRole("tab", { name: MATERIALS_LABEL }).click();
      await expect(getTableNoDataRow(tableCompatiblePartMaterials)).toHaveText(PART_SELECT_SHAPE_AND_SIZE_MESSAGE);
      await expect(getTablePagerButton(tableCompatiblePartMaterials, NEXT_PAGE_LABEL)).not.toBeVisible();

      await page.getByRole("tab", { name: GENERAL_LABEL }).click();
      if (missingField === "width") {
        await inputWidth.pressSequentially("10");
      } else {
        await selectComboboxOption(page, comboboxShape, shape.name, String(shape.id));
      }
      await page.getByRole("tab", { name: MATERIALS_LABEL }).click();
      await expectCompatibleMaterialsPage(1, 2);
      await expectCompatibleMaterialIds(getIds(materials.slice(0, COMPATIBLE_MATERIALS_PAGE_SIZE)), { paged: true });
    });
  }
});

test("page through the production history of a part, without storing its page in the URL", async ({ page, db }) => {
  const productionOrder = mockProductionOrders.find(
    (mockProductionOrder) =>
      mockProductionOrder.deletedAt === null && activeParts.some((part) => part.id === mockProductionOrder.partId),
  )!;
  const machine = mockMachines.find((mockMachine) => mockMachine.deletedAt === null)!;
  const partProductionOrderIds = new Set(
    mockProductionOrders
      .filter((mockProductionOrder) => mockProductionOrder.partId === productionOrder.partId)
      .map((mockProductionOrder) => mockProductionOrder.id),
  );

  // Newer than every mock production, so they are listed first
  const partProductions = await db
    .insert(dbTablePartProduction)
    .values(
      Array.from({ length: PART_PRODUCTION_HISTORY_PAGE_SIZE * 2 }, (_, index) => ({
        date: new Date(MOCK_INITIAL_DATE.getTime() + DAY_IN_MS * (365 - index)),
        machineId: machine.id,
        productionOrderId: productionOrder.id,
        quantity: index + 1,
      })),
    )
    .returning();
  const pageCount = Math.ceil(
    (mockPartProduction.filter((production) => partProductionOrderIds.has(production.productionOrderId)).length +
      partProductions.length) /
      PART_PRODUCTION_HISTORY_PAGE_SIZE,
  );

  const tablePartProductionHistory = page.getByTestId(TABLE_PART_PRODUCTION_HISTORY_TEST_ID);
  const tablePager = tablePartProductionHistory.locator("xpath=preceding-sibling::div[1]");

  async function expectPartProductions(expectedPartProductions: typeof partProductions) {
    await expect(getTableRows(tablePartProductionHistory)).toHaveCount(expectedPartProductions.length);
    for (const [position, partProduction] of expectedPartProductions.entries()) {
      await expect(getTableRowByPosition(tablePartProductionHistory, position)).toHaveAttribute(
        "data-testid",
        String(partProduction.id),
      );
    }
  }

  for (const url of [
    `/part/${productionOrder.partId}?tab=${PartTab.History}`,
    `/production-order/${productionOrder.id}`,
  ]) {
    await page.goto(url);
    const initialUrl = page.url();
    await expect(tablePartProductionHistory.getByRole("columnheader", { name: ORDER_LABEL })).toBeVisible();

    await expect(tablePager.getByText(`Página 1 de ${pageCount}`, { exact: true })).toBeVisible();
    await expectPartProductions(partProductions.slice(0, PART_PRODUCTION_HISTORY_PAGE_SIZE));

    await getTablePagerButton(tablePartProductionHistory, NEXT_PAGE_LABEL).click();
    await expect(tablePager.getByText(`Página 2 de ${pageCount}`, { exact: true })).toBeVisible();
    await expectPartProductions(partProductions.slice(PART_PRODUCTION_HISTORY_PAGE_SIZE));
    expect(page.url()).toBe(initialUrl);

    await getTablePagerButton(tablePartProductionHistory, PREVIOUS_PAGE_LABEL).click();
    await expect(tablePager.getByText(`Página 1 de ${pageCount}`, { exact: true })).toBeVisible();
    await expectPartProductions(partProductions.slice(0, PART_PRODUCTION_HISTORY_PAGE_SIZE));
    expect(page.url()).toBe(initialUrl);
  }
});

for (const userMode of [UserMode.Admin, UserMode.User]) {
  test(`as ${userMode}, only an admin can edit a part and see its prices`, async ({ page }) => {
    const isAdmin = userMode === UserMode.Admin;
    const tablePartFeatures = formPart.getByTestId(TABLE_PART_FEATURES_TEST_ID);

    async function expectShown(locator: Locator, shown: boolean) {
      await (shown ? expect(locator.first()).toBeVisible() : expect(locator).toHaveCount(0));
    }

    await setUserMode(page, userMode);

    for (const part of activeParts) {
      const formPartReferences = getFormPartReferences(part.id);
      const partReferencesCount = formPartReferences.filter((partReference) => partReference.deletedAt === null).length;
      const deletedPartReferencesCount = formPartReferences.length - partReferencesCount;
      const partFeaturesCount = mockPartFeatures.filter((partFeature) => partFeature.partId === part.id).length;
      const partMaterialsCount = getMockPartMaterials(part).length;

      await page.goto(`/part/${part.id}`);
      await assertFormLoaded(formPart);
      await assertTableRowCount(tablePartReferences, formPartReferences.length);
      await expect(tablePartReferences.getByTestId(TOOLTIP_DELETED_TEST_ID)).toHaveCount(deletedPartReferencesCount);
      for (const { id, clientId } of formPartReferences) {
        const client = clientId === null ? undefined : getMockClientById(clientId);
        const linkClient = getTableRowByTestId(tablePartReferences, id).getByRole("link", {
          name: client?.name ?? "",
        });
        await expect(linkClient).toHaveCount(isAdmin && client !== undefined ? 1 : 0);
        if (isAdmin && client !== undefined) {
          await expect(linkClient).toHaveAttribute("href", `/client/${client.id}`);
        }
      }
      await (isAdmin
        ? expect(getFormInputByLabel(formPart, DESCRIPTION_LABEL)).toBeEditable()
        : expect(getFormInputByLabel(formPart, DESCRIPTION_LABEL)).not.toBeEditable());
      await expectShown(page.getByTestId(BUTTON_CREATE_PART_TEST_ID), isAdmin);
      await expectShown(formPart.getByTestId(BUTTON_SUBMIT_TEST_ID), isAdmin);
      await expectShown(formPart.getByTestId(BUTTON_ADD_REFERENCE_TEST_ID), isAdmin);
      await expectShown(tablePartReferences.getByTestId(BUTTON_EDIT_TEST_ID), isAdmin && partReferencesCount > 0);
      await expectShown(tablePartReferences.getByTestId(BUTTON_DELETE_TEST_ID), isAdmin && partReferencesCount > 0);
      await expectShown(
        tablePartReferences.getByTestId(BUTTON_RESTORE_TEST_ID),
        isAdmin && deletedPartReferencesCount > 0,
      );
      await expectShown(page.getByRole("tab", { name: PRICES_TITLE }), isAdmin);

      await page.goto(`/part/${part.id}?tab=${PartTab.Blueprints}`);
      await assertFormLoaded(formPart);
      await assertTableRowCount(tablePartFeatures, partFeaturesCount);
      await expectShown(formPart.getByTestId(BUTTON_ADD_BLUEPRINT_TEST_ID), isAdmin);
      await expectShown(formPart.getByTestId(BUTTON_CREATE_PART_FEATURE_TEST_ID), isAdmin);
      await expectShown(tablePartFeatures.getByTestId(BUTTON_DELETE_TEST_ID), isAdmin && partFeaturesCount > 0);

      await page.goto(`/part/${part.id}?tab=${PartTab.Materials}`);
      await assertFormLoaded(formPart);
      await assertTableRowCount(tablePartMaterials, partMaterialsCount);
      await expectShown(tablePartMaterials.getByTestId(BUTTON_DELETE_TEST_ID), isAdmin && partMaterialsCount > 0);
      await expectShown(tablePartMaterials.getByRole("columnheader", { name: ACTIONS_LABEL }), isAdmin);
      await expectShown(tableCompatiblePartMaterials, isAdmin);

      const partComponentsCount = getMockPartComponentsOfPart(part.id).length;
      const tablePartComponents = await gotoPartComponents(page, part.id);
      await assertTableRowCount(tablePartComponents, partComponentsCount);
      await expectShown(formPart.getByTestId(BUTTON_CREATE_PART_COMPONENT_TEST_ID), isAdmin);
      await expectShown(tablePartComponents.getByTestId(BUTTON_DELETE_TEST_ID), isAdmin && partComponentsCount > 0);
      await expectShown(
        tablePartComponents.getByTestId(EDITABLE_CELL_INPUT_TEST_ID),
        isAdmin && partComponentsCount > 0,
      );
      // Anyone can look at the blueprints of the components
      await expectShown(tablePartComponents.getByTestId(BUTTON_OPEN_BLUEPRINTS_TEST_ID), partComponentsCount > 0);
    }

    for (const deletedPart of deletedParts) {
      await page.goto(`/part/${deletedPart.id}`);
      await assertFormLoaded(formPart);
      await expect(formPart.getByTestId(BADGE_PART_DELETED_TEST_ID)).toBeVisible();
      await expectShown(formPart.getByTestId(BUTTON_RESTORE_TEST_ID), isAdmin);
    }
  });
}

test("a deleted part cannot get new prices", async ({ page }) => {
  expect(deletedParts.length, "Wrong test set up: Some Artículo should be deleted").toBeGreaterThan(0);

  for (const deletedPart of deletedParts) {
    await page.goto(`/part/${deletedPart.id}?tab=${PartTab.Prices}`);
    await assertFormLoaded(formPart);
    await assertTableRowCount(
      tablePartPrices,
      mockPartPrices.filter((partPrice) => partPrice.partId === deletedPart.id).length,
    );
    await expect(formPart.getByTestId(CARD_CREATE_PART_PRICE_TEST_ID)).toHaveCount(0);
    await expect(formPart.getByTestId(BUTTON_LINK_CALCULATE_PRICE_TEST_ID)).toHaveCount(0);
  }
});

// Real Artículos are named after their dimensions, like "Ø64,5 x Ø38", and so are their Planos
test(
  "a part and its blueprint can have non ASCII characters in their names",
  { annotation: TestAnnotations.ResetBlueprints },
  async ({ page }) => {
    const partId = NEW_PART_ID;
    const description = "ARANDELA POM Ø64,5 x Ø38 x 2,5 mm (S/ref. 628000450)";
    const blueprintFileName = "Ø64,5x38";

    await test.step("create the part with its blueprint folder", async () => {
      await page.goto("/part?createPart=true");
      await getFormInputByLabel(formPart, REFERENCE_LABEL).fill("628000450");
      await getFormInputByLabel(formPart, DESCRIPTION_LABEL).fill(description);
      await getFormInputByLabel(formPart, CLIENT_REFERENCE_DESCRIPTION_LABEL).fill(description);
      await selectComboboxOption(
        page,
        cardCreatePartReference.getByTestId(COMBOBOX_CLIENT_TEST_ID),
        activeClients[0].name,
      );
      await formPart.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(page).toHaveURL(`/part/${partId}`);

      expect(
        fs.existsSync(path.join(process.env.BLUEPRINT_ROOT_PATH!, `${partId} - ${sanitizePath(description)}`)),
      ).toBe(true);
    });

    await test.step("upload the blueprint, which its card shows", async () => {
      await page.goto(`/part/${partId}?tab=${PartTab.Blueprints}`);
      await assertFormLoaded(formPart);
      await formPart.getByTestId(BUTTON_ADD_BLUEPRINT_TEST_ID).click();
      const dialogCreateBlueprint = page.getByTestId(DIALOG_CREATE_BLUEPRINT_TEST_ID);
      const inputBlueprintFile = getFormInputByLabel(dialogCreateBlueprint, BLUEPRINT_LABEL, InputElementType.File);

      // A file that is not a PDF is not picked
      await setInputFiles(page, inputBlueprintFile, {
        buffer: Buffer.from("No es un PDF"),
        mimeType: "text/plain",
        name: "plano.txt",
      });
      await expect(inputBlueprintFile).toHaveText(DROP_FILE_PLACEHOLDER);

      await setInputFiles(page, inputBlueprintFile, path.join(MOCK_DATA_PATH, "sample.pdf"));
      await getFormInputByLabel(dialogCreateBlueprint, NAME_LABEL).fill(blueprintFileName);
      await dialogCreateBlueprint.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogCreateBlueprint).not.toBeVisible();
      await expectSingleSuccessToast(page, BLUEPRINT_CREATED_MESSAGE);

      const [blueprint] = await getBlueprintsByPartId(partId);
      expect(blueprint.fileName).toBe(blueprintFileName);
      const blueprintPath = await getBlueprintPath({ checkIfFileExists: true, fileName: blueprintFileName, partId });
      expect(blueprintPath).toBeTruthy();
      expect(fs.readFileSync(blueprintPath!).equals(fs.readFileSync(path.join(MOCK_DATA_PATH, "sample.pdf")))).toBe(
        true,
      );
      await expect(formPart.getByTestId(getCardBlueprintTestId(blueprint.id))).toContainText(blueprintFileName);
    });

    await test.step("filter the parts by the description from the url", async () => {
      const descriptionFilter = "Ø64,5 x Ø38";
      const getDescriptionFilters = () =>
        (JSON.parse(new URL(page.url()).searchParams.get(TABLE_PART_TEST_ID) ?? "{}") as TTablePartState).filters;

      await page.goto("/part");
      await tablePart.getByTestId(getInputFilterTestId("description")).fill(descriptionFilter);
      await assertTableRowCount(tablePart, 1);
      await expect(getTableRowByTestId(tablePart, partId)).toBeVisible();
      await expect.poll(getDescriptionFilters).toEqual([{ id: "description", value: descriptionFilter }]);

      // Loading the url renders the filtered table on the server
      await page.goto(page.url());
      await expect(tablePart.getByTestId(getInputFilterTestId("description"))).toHaveValue(descriptionFilter);
      await assertTableRowCount(tablePart, 1);
      await expect(getTableRowByTestId(tablePart, partId)).toBeVisible();
    });
  },
);

test("create a part with its blueprint", { annotation: TestAnnotations.ResetBlueprints }, async ({ page }) => {
  const partId = NEW_PART_ID;
  const blueprintFileName = "NewPartBlueprint";

  await page.goto("/part?createPart=true");
  await getFormInputByLabel(formPart, REFERENCE_LABEL).fill("REF-BLUEPRINT");
  await getFormInputByLabel(formPart, DESCRIPTION_LABEL).fill("Part with blueprint");
  await getFormInputByLabel(formPart, CLIENT_REFERENCE_DESCRIPTION_LABEL).fill("Part with blueprint");
  await selectComboboxOption(page, cardCreatePartReference.getByTestId(COMBOBOX_CLIENT_TEST_ID), activeClients[0].name);

  const inputFileName = getFormInputByLabel(formPart, NAME_LABEL);
  const inputBlueprintFile = getFormInputByLabel(formPart, BLUEPRINT_LABEL, InputElementType.File);
  const blueprintPath = path.join(MOCK_DATA_PATH, "sample.pdf");
  await expect(inputFileName).not.toBeEditable();
  await setInputFiles(page, inputBlueprintFile, blueprintPath);
  await expect(inputFileName).toHaveValue("sample");
  await expect(inputFileName).toBeEditable();

  // Clearing the Plano clears its name too
  await inputBlueprintFile.getByTestId(BUTTON_CLEAR_TEST_ID).click();
  await expect(inputBlueprintFile).toHaveText(DROP_FILE_PLACEHOLDER);
  await expect(inputFileName).toHaveValue("");
  await expect(inputFileName).not.toBeEditable();
  await setInputFiles(page, inputBlueprintFile, blueprintPath);
  await expect(inputFileName).toHaveValue("sample");

  // A Plano without a name is not created, and neither is its Artículo
  await inputFileName.clear();
  await expect(formPart.getByText(FILE_NAME_EMPTY_MESSAGE)).toBeVisible();
  await expect(formPart.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
  await expect(page).toHaveURL("/part?createPart=true");
  expect(await getPartById(partId)).toBeUndefined();

  await inputFileName.fill(`${blueprintFileName}.pdf`);
  await formPart.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
  await expect(page).toHaveURL(`/part/${partId}`);

  const [blueprint] = await getBlueprintsByPartId(partId);
  expect(blueprint).toMatchObject({ fileName: blueprintFileName, partId });
  expect(await getBlueprintPath({ checkIfFileExists: true, fileName: blueprintFileName, partId })).toBeTruthy();

  await page.goto(`/part/${partId}?tab=${PartTab.Blueprints}`);
  await expect(formPart.getByTestId(getCardBlueprintTestId(blueprint.id))).toContainText(blueprintFileName);
});

test(
  "create a part with its materials and prices in one save",
  { annotation: TestAnnotations.ResetBlueprints },
  async ({ page, db }) => {
    const partId = NEW_PART_ID;
    const [client, otherClient] = activeClients;
    const templatePart = activeParts.find((part) => getCompatibleMaterials(part, new Set()).length > 0)!;
    expect(templatePart, "Wrong test set up: Some Artículo should have a compatible Material").toBeDefined();
    const [compatibleMaterial] = getCompatibleMaterials(templatePart, new Set()).sort(
      (a, b) => Number(a.width) - Number(b.width) || a.id - b.id,
    );
    const otherShapeMaterial = mockMaterials.find(
      (material) =>
        material.deletedAt === null &&
        mockRawMaterials.find((rawMaterial) => rawMaterial.id === material.rawMaterialId)?.deletedAt === null &&
        material.shapeId !== templatePart.shapeId,
    )!;
    expect(otherShapeMaterial, "Wrong test set up: Some active Material should have another Forma").toBeDefined();
    const getShapeName = (shapeId: number | null) => mockShapes.find((shape) => shape.id === shapeId)!.name;
    const keptPrice = { clientId: otherClient.id, price: "2.75", quantity: 100 };
    const removedPrice = { clientId: client.id, price: "2", quantity: 1000 };

    const comboboxReferenceClient = cardCreatePartReference.getByTestId(COMBOBOX_CLIENT_TEST_ID);
    const dialogCreatePartPrice = page.getByTestId(DIALOG_CREATE_PART_PRICE_TEST_ID);
    const comboboxPriceClient = dialogCreatePartPrice.getByTestId(COMBOBOX_CLIENT_TEST_ID);
    const inputQuantity = getFormInputByLabel(dialogCreatePartPrice, QUANTITY_LABEL, InputElementType.Number);
    const buttonAddPrice = formPart.getByRole("button", { name: ADD_PRICE_LABEL });
    const getPriceRow = (quantity: number) =>
      getTableRows(tablePartPrices).filter({
        has: page.getByRole("cell", { exact: true, name: String(quantity) }),
      });
    const getShapeWarning = (materialId: number) =>
      getTableRowByTestId(tablePartMaterials, materialId)
        .getByTestId("shape")
        .getByTestId(TOOLTIP_UNFIT_MATERIAL_TEST_ID);

    await page.goto("/part?createPart=true");
    await assertFormLoaded(formPart);
    await getFormInputByLabel(formPart, REFERENCE_LABEL).fill("REF-MATERIALS-PRICES");
    await getFormInputByLabel(formPart, CLIENT_REFERENCE_DESCRIPTION_LABEL).fill("Part with materials and prices");
    await selectComboboxOption(page, comboboxReferenceClient, client.name);

    await test.step("add prices in a dialog that starts empty with the client of the reference", async () => {
      for (const { clientId, price, quantity } of [{ ...keptPrice, price: "3" }, removedPrice]) {
        await buttonAddPrice.click();
        await expect(inputQuantity).toHaveValue("");
        await assertComboboxValue(comboboxPriceClient, String(client.id));
        await inputQuantity.pressSequentially(String(quantity));
        await getFormInputByLabel(dialogCreatePartPrice, PRICE_LABEL, InputElementType.Number).pressSequentially(price);
        const priceClient = activeClients.find((activeClient) => activeClient.id === clientId)!;
        if (clientId !== client.id) {
          await selectComboboxOption(page, comboboxPriceClient, priceClient.name);
        }
        await dialogCreatePartPrice.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
        await expect(dialogCreatePartPrice).not.toBeVisible();

        await expect(getPriceRow(quantity).getByRole("cell", { exact: true, name: formatPrice(price) })).toBeVisible();
        await expect(getPriceRow(quantity).getByRole("cell", { exact: true, name: priceClient.name })).toBeVisible();
      }
      await assertTableRowCount(tablePartPrices, 2);

      // A closed dialog keeps nothing, and takes the client the reference has when it opens
      await selectComboboxOption(page, comboboxReferenceClient, otherClient.name);
      await buttonAddPrice.click();
      await assertComboboxValue(comboboxPriceClient, String(otherClient.id));
      await inputQuantity.pressSequentially("5");
      await closeDialogKeepingItsContents(dialogCreatePartPrice);
      await buttonAddPrice.click();
      await expect(inputQuantity).toHaveValue("");
      await closeDialog(dialogCreatePartPrice);
      await assertTableRowCount(tablePartPrices, 2);
    });

    await test.step("edit and delete the added prices", async () => {
      await getPriceRow(keptPrice.quantity).getByTestId(BUTTON_EDIT_TEST_ID).click();
      const inputEditPrice = getFormInputByLabel(dialogEditPartPrice, PRICE_LABEL, InputElementType.Number);
      await inputEditPrice.clear();
      await inputEditPrice.pressSequentially(keptPrice.price);
      await dialogEditPartPrice.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogEditPartPrice).not.toBeVisible();
      await expect(
        getPriceRow(keptPrice.quantity).getByRole("cell", { exact: true, name: formatPrice(keptPrice.price) }),
      ).toBeVisible();

      await openAndConfirmAlertDialog(
        page,
        getPriceRow(removedPrice.quantity).getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );
      await assertTableRowCount(tablePartPrices, 1);
    });

    await test.step("pick any material, which stays whatever the shape of the part becomes", async () => {
      const comboboxShape = formPart.getByTestId(COMBOBOX_SHAPE_TEST_ID);
      await selectComboboxOption(page, comboboxShape, getShapeName(templatePart.shapeId));
      await formPart.getByTestId(INPUT_WIDTH_TEST_ID).pressSequentially(String(Number(templatePart.width)));
      await getTableRowByTestId(tableCompatiblePartMaterials, compatibleMaterial.id)
        .getByTestId(BUTTON_SUCCESS_TEST_ID)
        .click();
      await expect(getTableRowByTestId(tablePartMaterials, compatibleMaterial.id)).toBeVisible();
      await expect(getShapeWarning(compatibleMaterial.id)).toHaveCount(0);

      await formPart.getByTestId(CHECKBOX_ONLY_COMPATIBLE_MATERIALS_TEST_ID).click();
      await selectComboboxOption(
        page,
        tableCompatiblePartMaterials.getByTestId(COMBOBOX_RAW_MATERIAL_TEST_ID),
        mockRawMaterials.find((rawMaterial) => rawMaterial.id === otherShapeMaterial.rawMaterialId)!.name,
      );
      await selectComboboxOption(
        page,
        tableCompatiblePartMaterials.getByTestId(COMBOBOX_FILTER_SHAPE_TEST_ID),
        getShapeName(otherShapeMaterial.shapeId),
      );
      await tableCompatiblePartMaterials
        .getByTestId(INPUT_FILTER_WIDTH_TEST_ID)
        .pressSequentially(String(Number(otherShapeMaterial.width)));
      await getTableRowByTestId(tableCompatiblePartMaterials, otherShapeMaterial.id)
        .getByTestId(BUTTON_SUCCESS_TEST_ID)
        .click();
      await expect(getShapeWarning(otherShapeMaterial.id)).toBeVisible();

      await selectComboboxOption(page, comboboxShape, getShapeName(otherShapeMaterial.shapeId));
      await assertTableRowCount(tablePartMaterials, 2);
      await expect(getShapeWarning(otherShapeMaterial.id)).toHaveCount(0);
      await expect(getShapeWarning(compatibleMaterial.id)).toBeVisible();
    });

    await test.step("the part is saved with its materials and prices", async () => {
      await formPart.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(page).toHaveURL(`/part/${partId}`);

      expect(
        (await db.query.dbTablePartMaterial.findMany({ where: { partId } }))
          .map(({ materialId }) => materialId)
          .sort((a, b) => a - b),
      ).toEqual([compatibleMaterial.id, otherShapeMaterial.id].sort((a, b) => a - b));
      expect(await getPartPricesByPartId(partId)).toEqual([expect.objectContaining(keptPrice)]);
    });
  },
);

test("manage multi-level part sets", { annotation: TestAnnotations.ResetBlueprints }, async ({ page, db }) => {
  const getMockPart = (partId: number) => mockParts.find((part) => part.id === partId)!;
  const isMockPartSet = (partId: number) => getMockPartComponentsOfPart(partId).length > 0;
  const partComponents = mockPartComponents.map((partComponent) => ({ ...partComponent }));
  const getMockPartBlueprints = (partId: number) => mockBlueprints.filter((blueprint) => blueprint.partId === partId);
  const getExpectedTree = (partId: number): Array<{ label: string; part: BasePart }> =>
    partComponents
      .filter((partComponent) => partComponent.parentPartId === partId)
      .sort((a, b) =>
        getMockPart(a.componentPartId).description.localeCompare(getMockPart(b.componentPartId).description),
      )
      .flatMap((partComponent) => [
        {
          label: `${partComponent.quantity} x ${getMockPart(partComponent.componentPartId).description}`,
          part: getMockPart(partComponent.componentPartId),
        },
        ...getExpectedTree(partComponent.componentPartId),
      ]);

  // The top set holds two sets that share a leaf, and one of them holds a deleted set with its own component
  const setPart = activeParts.find(
    (part) =>
      getMockPartComponentsOfPart(part.id).filter(({ componentPartId }) => isMockPartSet(componentPartId)).length > 1,
  )!;
  const [subSetPart] = getMockPartComponentsOfPart(setPart.id).map(({ componentPartId }) =>
    getMockPart(componentPartId),
  );
  const leafPart = getMockPart(getMockPartComponentsOfPart(subSetPart.id)[0].componentPartId);
  const deletedSetPart = deletedParts.find((part) => isMockPartSet(part.id))!;
  const deletedSetComponentPart = getMockPart(getMockPartComponentsOfPart(deletedSetPart.id)[0].componentPartId);
  expect(isMockPartSet(leafPart.id), "Wrong test set up: the leaf of the tree should not be a Conjunto").toBe(false);
  expect(
    mockPartComponents.some(
      ({ componentPartId, parentPartId }) =>
        getMockPart(componentPartId).deletedAt !== null && getMockPart(parentPartId).deletedAt === null,
    ),
    "Wrong test set up: Some active Conjunto should hold a deleted Artículo",
  ).toBe(true);
  expect(
    activeParts.some(
      (part) => mockPartComponents.filter(({ componentPartId }) => componentPartId === part.id).length > 1,
    ),
    "Wrong test set up: Some Artículo should be shared by several Conjuntos",
  ).toBe(true);

  const getTooltipPartSet = (partId: number) =>
    getTableRowByTestId(tablePart, partId).getByTestId(TOOLTIP_PART_SET_TEST_ID);
  const dialogCreatePartComponent = page.getByTestId(DIALOG_CREATE_PART_COMPONENT_TEST_ID);

  async function expectPartSetTooltip(partId: number) {
    await page.goto("/part");
    await getTooltipPartSet(partId).hover();
    const popoverPartSet = getPopoverContent(page);
    const expectedTree = getExpectedTree(partId);
    const nodeLabels = popoverPartSet.getByTestId(PART_SET_NODE_LABEL_TEST_ID);
    await expect(nodeLabels).toHaveText(expectedTree.map((node) => node.label));
    // Shared components are listed under each of their sets, not at the top level
    await expect(popoverPartSet.getByTestId(PART_SET_TREE_TEST_ID).first().locator(":scope > li")).toHaveCount(
      partComponents.filter((partComponent) => partComponent.parentPartId === partId).length,
    );
    for (const [index, { part }] of expectedTree.entries()) {
      const nodeRow = popoverPartSet.getByTestId(PART_SET_NODE_ROW_TEST_ID).nth(index);
      await expect(nodeRow.getByRole("link")).toHaveAttribute("href", `/part/${part.id}`);
      await (getMockPartBlueprints(part.id).length > 0
        ? expect(nodeRow.getByTestId(BUTTON_PART_SET_NODE_BLUEPRINTS_TEST_ID)).toBeEnabled()
        : expect(nodeRow.getByTestId(BUTTON_PART_SET_NODE_BLUEPRINTS_TEST_ID)).toBeDisabled());
      await expect(nodeRow.getByTestId(BADGE_PART_SET_NODE_DELETED_TEST_ID)).toHaveCount(
        part.deletedAt !== null ? 1 : 0,
      );
    }
    await page.mouse.move(0, 0);
    await expect(popoverPartSet).toBeHidden();
  }

  await test.step("every part lists its components, marking the deleted ones", async () => {
    for (const part of mockParts) {
      const tablePartComponents = await gotoPartComponents(page, part.id);
      const components = getMockPartComponentsOfPart(part.id);
      await assertTableRowCount(tablePartComponents, components.length);
      if (components.length === 0) {
        await expect(getTableNoDataRow(tablePartComponents)).toBeVisible();
      }
      for (const partComponent of components) {
        const rowPartComponent = getTableRowByTestId(tablePartComponents, partComponent.componentPartId);
        // A deleted Artículo is read only, so its quantities are not editable
        await (part.deletedAt === null
          ? expect(getEditableCellById(rowPartComponent, "quantity")).toHaveValue(String(partComponent.quantity))
          : expect(rowPartComponent.getByTestId("quantity")).toHaveText(String(partComponent.quantity)));
        await expect(rowPartComponent.getByTestId(TOOLTIP_DELETED_TEST_ID)).toHaveCount(
          getMockPart(partComponent.componentPartId).deletedAt !== null ? 1 : 0,
        );
        await (getMockPartBlueprints(partComponent.componentPartId).length > 0
          ? expect(rowPartComponent.getByTestId(BUTTON_OPEN_BLUEPRINTS_TEST_ID)).toBeEnabled()
          : expect(rowPartComponent.getByTestId(BUTTON_OPEN_BLUEPRINTS_TEST_ID)).toBeDisabled());
      }
    }

    const componentWithBlueprints = mockPartComponents.find(
      ({ componentPartId }) => getMockPartBlueprints(componentPartId).length > 0,
    )!;
    const tablePartComponents = await gotoPartComponents(page, componentWithBlueprints.parentPartId);
    await getTableRowByTestId(tablePartComponents, componentWithBlueprints.componentPartId)
      .getByTestId(BUTTON_OPEN_BLUEPRINTS_TEST_ID)
      .click();
    const dialogBlueprints = page.getByTestId(DIALOG_PART_COMPONENT_BLUEPRINTS_TEST_ID);
    await expect(dialogBlueprints).toContainText(getMockPart(componentWithBlueprints.componentPartId).description);
    // The blueprints are stacked, so only one is shown at a time
    for (const [index, blueprint] of getMockPartBlueprints(componentWithBlueprints.componentPartId).entries()) {
      if (index > 0) await dialogBlueprints.getByTestId(BUTTON_NEXT_FILE_TEST_ID).click();
      await expect(dialogBlueprints.getByTestId(getCardBlueprintTestId(blueprint.id))).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(dialogBlueprints).toBeHidden();
  });

  await test.step("the parts table marks every set with the tooltip of its full tree", async () => {
    await page.goto("/part");
    for (const part of activeParts) {
      await expect(getTooltipPartSet(part.id)).toHaveCount(isMockPartSet(part.id) ? 1 : 0);
    }
    await expectPartSetTooltip(setPart.id);
  });

  await test.step("the tooltip opens the blueprints of a component without navigating, hides while they are open, and links to it", async () => {
    const nodeWithBlueprints = getExpectedTree(setPart.id).find(
      ({ part }) => getMockPartBlueprints(part.id).length > 0,
    )!;
    const popoverPartSet = getPopoverContent(page);
    const nodeRow = popoverPartSet
      .getByTestId(PART_SET_NODE_ROW_TEST_ID)
      .filter({ hasText: nodeWithBlueprints.label })
      .first();
    const dialogBlueprints = page.getByTestId(DIALOG_PART_SET_BLUEPRINTS_TEST_ID);

    await page.goto("/part");
    await getTooltipPartSet(setPart.id).hover();
    await nodeRow.getByTestId(BUTTON_PART_SET_NODE_BLUEPRINTS_TEST_ID).click();
    await expect(dialogBlueprints).toBeVisible();
    await expect(dialogBlueprints).toContainText(nodeWithBlueprints.part.description);
    // The blueprints are stacked, so only one is shown at a time
    for (const [index, blueprint] of getMockPartBlueprints(nodeWithBlueprints.part.id).entries()) {
      if (index > 0) await dialogBlueprints.getByTestId(BUTTON_NEXT_FILE_TEST_ID).click();
      await expect(dialogBlueprints.getByTestId(getCardBlueprintTestId(blueprint.id))).toBeVisible();
    }
    await expect(popoverPartSet).toBeHidden();
    await expect(page).toHaveURL("/part");

    // The tooltip comes back when the dialog closes and stays open, even with the pointer away from it, until it is dismissed
    await page.keyboard.press("Escape");
    await expect(dialogBlueprints).toBeHidden();
    await page.mouse.move(0, 0);
    await expect(popoverPartSet).toBeVisible();
    await expect(page).toHaveURL("/part");

    await nodeRow.getByTestId(BUTTON_PART_SET_NODE_BLUEPRINTS_TEST_ID).click();
    await expect(dialogBlueprints).toBeVisible();
    await closeDialog(dialogBlueprints);
    await expect(popoverPartSet).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(popoverPartSet).toBeHidden();

    await getTooltipPartSet(setPart.id).hover();
    await nodeRow.getByTestId(BUTTON_LINK_PART_SET_NODE_TEST_ID).click();
    await expect(page).toHaveURL(`/part/${nodeWithBlueprints.part.id}`);
    await assertFormLoaded(formPart);
  });

  await test.step("a component needs a part and a positive quantity", async () => {
    await gotoPartComponents(page, setPart.id);
    await formPart.getByTestId(BUTTON_CREATE_PART_COMPONENT_TEST_ID).click();
    await expect(dialogCreatePartComponent).toBeVisible();
    const buttonSubmit = dialogCreatePartComponent.getByTestId(BUTTON_SUBMIT_TEST_ID);
    const inputQuantity = dialogCreatePartComponent.getByTestId(INPUT_CREATE_PART_COMPONENT_QUANTITY_TEST_ID);

    await inputQuantity.pressSequentially("3");
    await expect(buttonSubmit).toBeDisabled();
    const { dialogPickerPartContent, tablePickerPart } = await openPartPicker(
      page,
      dialogCreatePartComponent.getByTestId(PICKER_CREATE_PART_COMPONENT_TEST_ID),
    );
    // Deleted Artículos cannot be picked as components
    await expect(getTableRowByTestId(tablePickerPart, deletedSetPart.id)).toHaveCount(0);
    await getTableRowByTestId(tablePickerPart, leafPart.id).getByTestId(BUTTON_SUCCESS_TEST_ID).click();
    await expect(dialogPickerPartContent).not.toBeVisible();
    await expect(buttonSubmit).toBeEnabled();
    await inputQuantity.clear();
    await expect(buttonSubmit).toBeDisabled();
    await inputQuantity.pressSequentially("0");
    await expect(buttonSubmit).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(dialogCreatePartComponent).toBeHidden();
    expect(await getPartComponentQuantity(setPart.id, leafPart.id)).toBeUndefined();
  });

  await test.step("a component added below the deepest level shows in the tree of every set above it", async () => {
    const newPartComponent = {
      componentPartId: deletedSetComponentPart.id,
      parentPartId: leafPart.id,
      quantity: 2,
    };
    await workflowCreatePartComponent(page, newPartComponent);
    partComponents.push(newPartComponent);

    await page.goto("/part");
    await expect(getTooltipPartSet(leafPart.id)).toHaveCount(1);
    await expectPartSetTooltip(setPart.id);
  });

  await test.step("a part cannot be added twice, to itself, below its own components or to a deleted set", async () => {
    const deepestPartId = partComponents.at(-1)!.componentPartId;
    for (const [partComponent, errorMessage] of [
      [{ ...partComponents[0], quantity: 5 }, PART_COMPONENT_DUPLICATED_ERROR_MESSAGE],
      [{ componentPartId: setPart.id, parentPartId: setPart.id, quantity: 1 }, PART_COMPONENT_SELF_ERROR_MESSAGE],
      [{ componentPartId: setPart.id, parentPartId: subSetPart.id, quantity: 1 }, PART_COMPONENT_CYCLE_ERROR_MESSAGE],
      [{ componentPartId: setPart.id, parentPartId: deepestPartId, quantity: 1 }, PART_COMPONENT_CYCLE_ERROR_MESSAGE],
    ] as const) {
      await workflowCreatePartComponent(page, partComponent, errorMessage);
      if (errorMessage === PART_COMPONENT_DUPLICATED_ERROR_MESSAGE) {
        expectUniqueViolationRejected(
          uniqueColumnsViolation(PART_COMPONENT_CONSTRAINT, dbTablePartComponent, [
            [dbTablePartComponent.parentPartId, partComponent.parentPartId],
            [dbTablePartComponent.componentPartId, partComponent.componentPartId],
          ]),
          errorMessage,
        );
      } else {
        expectRejectedMutation({ code: "BAD_REQUEST", message: errorMessage, procedurePath: "partComponent.create" });
      }
    }

    await page.goto(`/part/${deletedSetPart.id}?tab=${PartTab.Components}&createPartComponent=true`);
    await assertFormLoaded(formPart);
    await assertTableRowCount(
      formPart.getByTestId(TABLE_PART_COMPONENTS_TEST_ID),
      getMockPartComponentsOfPart(deletedSetPart.id).length,
    );
    await expect(formPart.getByTestId(BUTTON_CREATE_PART_COMPONENT_TEST_ID)).toHaveCount(0);
    await expect(dialogCreatePartComponent).toBeHidden();

    await expectUniqueViolation(
      db.insert(dbTablePartComponent).values(mockPartComponents[0]),
      PART_COMPONENT_CONSTRAINT,
    );
    await expectCheckViolation(
      db.insert(dbTablePartComponent).values({ componentPartId: leafPart.id, parentPartId: leafPart.id, quantity: 1 }),
      PART_COMPONENT_NOT_SELF_CONSTRAINT,
    );
    await expectCheckViolation(
      db.insert(dbTablePartComponent).values({ componentPartId: setPart.id, parentPartId: leafPart.id, quantity: 0 }),
      PART_COMPONENT_QUANTITY_CONSTRAINT,
    );
  });

  await test.step("edit the quantity of a component", async () => {
    const tablePartComponents = await gotoPartComponents(page, setPart.id);
    const inputQuantity = getEditableCellById(getTableRowByTestId(tablePartComponents, subSetPart.id), "quantity");

    await inputQuantity.fill("7");
    await inputQuantity.blur();
    await expectSingleSuccessToast(page, PART_COMPONENT_EDITED_MESSAGE);
    expect(await getPartComponentQuantity(setPart.id, subSetPart.id)).toBe(7);

    await inputQuantity.fill("");
    await inputQuantity.blur();
    await expectSingleToast(page, { title: PART_COMPONENT_EDIT_VALIDATION_ERROR_MESSAGE, type: ToastType.Error });
    expect(await getPartComponentQuantity(setPart.id, subSetPart.id)).toBe(7);

    await page.reload();
    await assertFormLoaded(formPart);
    await expect(inputQuantity).toHaveValue("7");
  });

  await test.step("dismissing the removal keeps the component, removing the last one makes it a plain part", async () => {
    const tablePartComponents = await gotoPartComponents(page, subSetPart.id);
    await getTableRowByTestId(tablePartComponents, leafPart.id).getByTestId(BUTTON_DELETE_TEST_ID).click();
    const dialogDeleteModel = page.getByTestId(DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
    await expect(dialogDeleteModel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialogDeleteModel).not.toBeVisible();
    await assertTableRowCount(tablePartComponents, getMockPartComponentsOfPart(subSetPart.id).length);

    for (const partComponent of getMockPartComponentsOfPart(subSetPart.id)) {
      await workflowDeletePartComponent(page, subSetPart.id, partComponent.componentPartId);
    }
    await expect(getTableNoDataRow(tablePartComponents)).toBeVisible();

    await page.goto("/part");
    await expect(getTooltipPartSet(setPart.id)).toHaveCount(1);
    await expect(getTooltipPartSet(subSetPart.id)).toHaveCount(0);
  });

  await test.step("deleting a set keeps its components, and restoring it brings them back", async () => {
    await workflowDeletePart(page, setPart.id);
    expect(await getPartComponentsOfPart(setPart.id)).toHaveLength(getMockPartComponentsOfPart(setPart.id).length);

    await page.goto(`/part/${deletedSetPart.id}`);
    await assertFormLoaded(formPart);
    await openAndConfirmAlertDialog(
      page,
      formPart.getByTestId(BUTTON_RESTORE_TEST_ID),
      DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
    );
    await expectSingleSuccessToast(page, PART_RESTORED_MESSAGE);

    const tablePartComponents = await gotoPartComponents(page, deletedSetPart.id);
    await assertTableRowCount(tablePartComponents, getMockPartComponentsOfPart(deletedSetPart.id).length);
    await page.goto("/part");
    await expect(getTooltipPartSet(deletedSetPart.id)).toHaveCount(1);
  });
});

test(
  "a component cannot be added to a Conjunto or with an Artículo that another tab deletes meanwhile",
  { annotation: TestAnnotations.ResetBlueprints },
  async ({ page }) => {
    const [setPart, componentPart, otherPart] = activeParts;
    // Only a part out of every active Conjunto can be deleted
    for (const part of [setPart, componentPart]) {
      await workflowRemovePartFromActiveSets(page, part.id);
    }
    for (const [parentPart, childPart, deletedPart, errorMessage] of [
      [setPart, otherPart, setPart, PART_SET_DELETED_ERROR_MESSAGE],
      [otherPart, componentPart, componentPart, PART_COMPONENT_DELETED_ERROR_MESSAGE],
    ] as const) {
      await holdRequestWhile({
        meanwhile: async () =>
          inAnotherTab(page, async (anotherPage) => workflowDeletePart(anotherPage, deletedPart.id)),
        page,
        procedurePath: "partComponent.create",
        send: async () => {
          await workflowSubmitPartComponent(page, {
            componentPartId: childPart.id,
            parentPartId: parentPart.id,
            quantity: 1,
          });
        },
      });
      await expectRejectedToast(page, {
        code: "BAD_REQUEST",
        message: errorMessage,
        procedurePath: "partComponent.create",
      });
    }
  },
);
