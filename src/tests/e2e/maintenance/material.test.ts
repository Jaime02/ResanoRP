import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";

import type { TDatabase } from "@/db";
import {
  MATERIAL_COMBINATION_CONSTRAINT,
  SHAPE_NAME_CONSTRAINT,
  dbTableMaterial,
  dbTableRawMaterial,
  dbTableShape,
} from "@/db/schema";
import { COMBOBOX_MIN_FILTERABLE_ITEMS } from "@/lib/combobox";
import {
  BUTTON_DELETE_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  COMBOBOX_FILTER_SHAPE_TEST_ID,
  COMBOBOX_INPUT_FILTER_TEST_ID,
  DIALOG_CREATE_MATERIAL_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  INPUT_FILTER_WIDTH_TEST_ID,
  INPUT_WIDTH_CREATE_MATERIAL_TEST_ID,
  TABLE_MATERIAL_TEST_ID,
  TOOLTIP_INACTIVE_MATERIAL_TEST_ID,
} from "@/lib/test-ids";
import { SHAPE_LABEL } from "@/messages/common";
import {
  INACTIVE_MATERIAL_DELETED_MESSAGE,
  INACTIVE_RAW_MATERIAL_DELETED_MESSAGE,
  MATERIAL_CREATE_TITLE,
  MATERIAL_DELETED_MESSAGE,
  MATERIAL_RESTORED_MESSAGE,
  SHOW_DELETED_MATERIALS_LABEL,
  RAW_MATERIAL_LABEL,
  MATERIAL_CREATED_MESSAGE,
  MATERIAL_COMBINATION_TAKEN_MESSAGE,
} from "@/messages/material";
import { mockMaterials, mockRawMaterials, mockShapes } from "@/tests/mock-data";
import { closeDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import {
  assertComboboxOptionsCount,
  assertComboboxValue,
  getClearComboboxButton,
  openCombobox,
  selectComboboxOption,
} from "@/tests/utils/components/combobox";
import { InputElementType, getFormInputByLabel } from "@/tests/utils/components/form";
import { assertTableRowCount, getTableNoDataRow, getTableRowByTestId } from "@/tests/utils/components/table";
import { clearToasts, expectSingleToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { expectUniqueViolation } from "@/tests/utils/db";
import { expectRejectedToast, expectUniqueViolationRejected, uniqueColumnsViolation } from "@/tests/utils/errors-log";
import { test } from "@/tests/utils/fixtures";
import { holdRequestWhile } from "@/tests/utils/trpc";
import {
  EditButtonVisibility,
  workflowDeletedFilterAndRestore,
  toggleDeletedFilter,
  workflowRestoreTaken,
} from "@/tests/workflows/deleted-filter";
import {
  assertInactiveMaterialWarning,
  assertPartsMaterialsState,
  getMockPartsShowingMaterials,
} from "@/tests/workflows/material";
import type { TDeletedMaterials } from "@/tests/workflows/material";
import { deleteDbMaterialLots } from "@/tests/workflows/material-lot";
import { MaintenanceTab } from "@/types";

const MAINTENANCE_MATERIAL_URL = `/maintenance?tab=${MaintenanceTab.Material}`;

const getCombinationViolation = (material: (typeof mockMaterials)[number]) =>
  uniqueColumnsViolation(MATERIAL_COMBINATION_CONSTRAINT, dbTableMaterial, [
    [dbTableMaterial.width, material.width],
    [dbTableMaterial.shapeId, material.shapeId],
    [dbTableMaterial.rawMaterialId, material.rawMaterialId],
  ]);

async function getMaterial(db: TDatabase, id: number) {
  return db.query.dbTableMaterial.findFirst({ where: { id } });
}

function getMaterialFormInputs(page: Page) {
  const dialogCreateMaterial = page.getByTestId(DIALOG_CREATE_MATERIAL_TEST_ID);
  return {
    comboboxRawMaterial: getFormInputByLabel(dialogCreateMaterial, RAW_MATERIAL_LABEL, InputElementType.Combobox),
    comboboxShape: getFormInputByLabel(dialogCreateMaterial, SHAPE_LABEL, InputElementType.Combobox),
    inputWidth: dialogCreateMaterial.locator(`#${INPUT_WIDTH_CREATE_MATERIAL_TEST_ID}`),
  };
}

async function fillMaterialForm(page: Page, material: (typeof mockMaterials)[number]) {
  const rawMaterial = mockRawMaterials.find((mockRawMaterial) => mockRawMaterial.id === material.rawMaterialId);
  const shape = mockShapes.find((mockShape) => mockShape.id === material.shapeId);
  expect(rawMaterial).toBeDefined();
  expect(shape).toBeDefined();
  const { comboboxRawMaterial, comboboxShape, inputWidth } = getMaterialFormInputs(page);

  await selectComboboxOption(page, comboboxRawMaterial, rawMaterial!.name);
  await selectComboboxOption(page, comboboxShape, shape!.name);

  await inputWidth.clear();
  await inputWidth.pressSequentially(material.width);
}

test("manage the Materiales", async ({ page, db }) => {
  const activeMaterials = mockMaterials.filter((material) => material.deletedAt === null);
  const tableMaterial = page.getByTestId(TABLE_MATERIAL_TEST_ID);

  const expectVisibleMaterials = async (materialIds: Array<number>) => {
    if (materialIds.length === 0) {
      await expect(getTableNoDataRow(tableMaterial)).toBeVisible();
      return;
    }
    await assertTableRowCount(tableMaterial, materialIds.length);
    for (const materialId of materialIds) {
      await expect(getTableRowByTestId(tableMaterial, materialId)).toBeVisible();
    }
  };

  await test.step("only a long list can be filtered, and a short one is picked with the keyboard", async () => {
    expect(
      mockRawMaterials.length >= COMBOBOX_MIN_FILTERABLE_ITEMS && mockShapes.length < COMBOBOX_MIN_FILTERABLE_ITEMS,
      "Wrong test set up: the Materias primas should be enough to be filtered, and the Formas too few",
    ).toBe(true);
    const dialogCreateMaterial = page.getByTestId(DIALOG_CREATE_MATERIAL_TEST_ID);
    const inputFilter = page.getByTestId(COMBOBOX_INPUT_FILTER_TEST_ID);
    await page.goto(MAINTENANCE_MATERIAL_URL);
    await page.getByRole("button", { name: MATERIAL_CREATE_TITLE }).click();
    const { comboboxRawMaterial, comboboxShape } = getMaterialFormInputs(page);

    // Narrowed below the minimum, the filter stays editable
    await openCombobox(comboboxRawMaterial);
    await inputFilter.fill(mockRawMaterials[0].name);
    await assertComboboxOptionsCount(page, 1);
    await expect(inputFilter).toBeEditable();
    await inputFilter.press("Enter");
    await assertComboboxValue(comboboxRawMaterial, String(mockRawMaterials[0].id));

    await openCombobox(comboboxShape);
    await assertComboboxOptionsCount(page, mockShapes.length);
    await expect(inputFilter).not.toBeEditable();
    await expect(inputFilter).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(comboboxShape).toHaveAttribute("data-value");
    await expect(inputFilter).toHaveCount(0);
    await closeDialog(dialogCreateMaterial);
  });

  await test.step("filter materials by shape", async () => {
    expect(
      mockShapes.some((shape) => activeMaterials.some((material) => material.shapeId === shape.id)),
      "Wrong test set up: Some Forma should have Materiales",
    ).toBe(true);

    await page.goto(MAINTENANCE_MATERIAL_URL);
    await expectVisibleMaterials(activeMaterials.map(({ id }) => id));

    const comboboxShapeFilter = tableMaterial.getByTestId(COMBOBOX_FILTER_SHAPE_TEST_ID);
    for (const shape of mockShapes) {
      await selectComboboxOption(page, comboboxShapeFilter, shape.name);
      await expectVisibleMaterials(
        activeMaterials.filter((material) => material.shapeId === shape.id).map(({ id }) => id),
      );

      await getClearComboboxButton(comboboxShapeFilter).click();
      await expectVisibleMaterials(activeMaterials.map(({ id }) => id));
      await expect(page).toHaveURL(MAINTENANCE_MATERIAL_URL);
    }
  });

  await test.step("filter materials by the numeric value of their width, keeping the filter in the URL", async () => {
    // The same width as another Material, stored with another scale. Both can only share it if their combination differs
    const material = activeMaterials[0];
    const otherScaleMaterial = activeMaterials.find(
      (activeMaterial) =>
        activeMaterial.rawMaterialId !== material.rawMaterialId || activeMaterial.shapeId !== material.shapeId,
    )!;
    const otherScaleWidth = `${material.width}.0`;
    const setOtherScaleMaterialWidth = async (width: string) =>
      db.update(dbTableMaterial).set({ width }).where(eq(dbTableMaterial.id, otherScaleMaterial.id));
    await setOtherScaleMaterialWidth(otherScaleWidth);
    const materialWidths = activeMaterials.map((activeMaterial) => ({
      id: activeMaterial.id,
      width: Number(activeMaterial.id === otherScaleMaterial.id ? otherScaleWidth : activeMaterial.width),
    }));
    expect(materialWidths.filter(({ width }) => width === Number(material.width))).toHaveLength(2);

    await page.goto(MAINTENANCE_MATERIAL_URL);
    const inputWidth = tableMaterial.getByTestId(INPUT_FILTER_WIDTH_TEST_ID);
    for (const width of new Set(materialWidths.map((materialWidth) => materialWidth.width))) {
      const expectedMaterialIds = materialWidths
        .filter((materialWidth) => materialWidth.width === width)
        .map(({ id }) => id);
      await inputWidth.clear();
      await inputWidth.pressSequentially(String(width));
      await expect(inputWidth).toHaveValue(String(width).replace(".", ","));
      await expectVisibleMaterials(expectedMaterialIds);

      await page.reload();
      await expect(inputWidth).toHaveValue(String(width).replace(".", ","));
      await expectVisibleMaterials(expectedMaterialIds);
    }

    await inputWidth.clear();
    await expectVisibleMaterials(activeMaterials.map(({ id }) => id));
    await expect(page).toHaveURL(MAINTENANCE_MATERIAL_URL);

    await setOtherScaleMaterialWidth(otherScaleMaterial.width);
  });

  // Formas are not maintained from the UI and cannot be deleted, so their name is only reachable through the database
  await test.step("keep the name of every Forma unique", async () => {
    for (const shape of mockShapes) {
      await expectUniqueViolation(db.insert(dbTableShape).values({ name: shape.name }), SHAPE_NAME_CONSTRAINT);
    }
  });

  await test.step("reject a Material with the combination of any active one", async () => {
    const dialogCreateMaterial = page.getByTestId(DIALOG_CREATE_MATERIAL_TEST_ID);
    await page.goto(MAINTENANCE_MATERIAL_URL);

    for (const material of activeMaterials) {
      await page.getByRole("button", { name: MATERIAL_CREATE_TITLE }).click();
      await expect(dialogCreateMaterial).toBeVisible();
      // It opens empty, without the combination of the Material rejected before
      const { comboboxRawMaterial, comboboxShape, inputWidth } = getMaterialFormInputs(page);
      await assertComboboxValue(comboboxRawMaterial, null);
      await assertComboboxValue(comboboxShape, null);
      await expect(inputWidth).toHaveValue("");
      await fillMaterialForm(page, material);
      await dialogCreateMaterial.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expectSingleToast(page, MATERIAL_COMBINATION_TAKEN_MESSAGE);
      expectUniqueViolationRejected(getCombinationViolation(material), MATERIAL_COMBINATION_TAKEN_MESSAGE);
      await expect(dialogCreateMaterial).toBeVisible();

      await expectUniqueViolation(
        db
          .insert(dbTableMaterial)
          .values({ rawMaterialId: material.rawMaterialId, shapeId: material.shapeId, width: material.width }),
        MATERIAL_COMBINATION_CONSTRAINT,
      );

      await closeDialog(dialogCreateMaterial);
    }
  });

  await test.step("a deleted Material is still shown in its Artículos, but it can no longer be added", async () => {
    const deleted: TDeletedMaterials = {
      materialIds: new Set(mockMaterials.filter((material) => material.deletedAt !== null).map(({ id }) => id)),
      rawMaterialIds: new Set(
        mockRawMaterials.filter((rawMaterial) => rawMaterial.deletedAt !== null).map(({ id }) => id),
      ),
    };

    await deleteDbMaterialLots(db);
    for (const material of activeMaterials) {
      await page.goto(MAINTENANCE_MATERIAL_URL);
      await openAndConfirmAlertDialog(
        page,
        getTableRowByTestId(tableMaterial, material.id).getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );
      await expectSingleSuccessToast(page, MATERIAL_DELETED_MESSAGE);
      deleted.materialIds.add(material.id);

      await expectVisibleMaterials(
        activeMaterials.filter(({ id }) => !deleted.materialIds.has(id)).map(({ id }) => id),
      );
      expect(
        await db.query.dbTableMaterial.findMany({ columns: { deletedAt: true, id: true }, orderBy: { id: "asc" } }),
      ).toEqual(
        mockMaterials.map(({ deletedAt, id }) => ({
          deletedAt: deleted.materialIds.has(id) ? expect.any(Date) : deletedAt,
          id,
        })),
      );

      await assertPartsMaterialsState(page, getMockPartsShowingMaterials([material]), deleted);
    }
  });

  await test.step("creating the combination of a deleted Material restores it instead of storing a duplicate", async () => {
    const dialogCreateMaterial = page.getByTestId(DIALOG_CREATE_MATERIAL_TEST_ID);
    const deleted: TDeletedMaterials = {
      materialIds: new Set(activeMaterials.map(({ id }) => id)),
      rawMaterialIds: new Set(
        mockRawMaterials.filter((rawMaterial) => rawMaterial.deletedAt !== null).map(({ id }) => id),
      ),
    };

    for (const material of activeMaterials) {
      await page.goto(MAINTENANCE_MATERIAL_URL);
      await page.getByRole("button", { name: MATERIAL_CREATE_TITLE }).click();
      await expect(dialogCreateMaterial).toBeVisible();
      await fillMaterialForm(page, material);
      await dialogCreateMaterial.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expect(dialogCreateMaterial).not.toBeVisible();
      await expectSingleSuccessToast(page, MATERIAL_CREATED_MESSAGE);
      deleted.materialIds.delete(material.id);

      await expectVisibleMaterials(
        activeMaterials.filter(({ id }) => !deleted.materialIds.has(id)).map(({ id }) => id),
      );
      expect((await getMaterial(db, material.id))?.deletedAt).toBeNull();
      expect(await db.select().from(dbTableMaterial)).toHaveLength(mockMaterials.length);

      await assertPartsMaterialsState(page, getMockPartsShowingMaterials([material]), deleted);
    }
  });
});

const DELETED_MATERIAL_FILTER_PARAMS = {
  url: MAINTENANCE_MATERIAL_URL,
  tableTestId: TABLE_MATERIAL_TEST_ID,
  filterLabel: SHOW_DELETED_MATERIALS_LABEL,
};

test("list the deleted Materiales only when asked for and restore them from the table", async ({ page, db }) => {
  await deleteDbMaterialLots(db);
  await workflowDeletedFilterAndRestore({
    ...DELETED_MATERIAL_FILTER_PARAMS,
    page,
    router: "material",
    getDeletedAt: async (id) => (await getMaterial(db, id))?.deletedAt,
    ids: mockMaterials.filter((material) => material.deletedAt === null).map(({ id }) => id),
    editButton: EditButtonVisibility.Never,
    deletedToastTitle: MATERIAL_DELETED_MESSAGE,
    restoredToastTitle: MATERIAL_RESTORED_MESSAGE,
    // None of the mock Materias primas is deleted, so only the deleted Materiales are flagged
    assertRow: async (row, isDeleted) =>
      isDeleted
        ? assertInactiveMaterialWarning(page, row, INACTIVE_MATERIAL_DELETED_MESSAGE)
        : expect(row.getByTestId(TOOLTIP_INACTIVE_MATERIAL_TEST_ID)).toHaveCount(0),
  });
});

test("a deleted Material cannot be restored from the table while another one has its combination", async ({
  page,
  db,
}) => {
  const material = mockMaterials.find((mockMaterial) => mockMaterial.deletedAt === null)!;
  await deleteDbMaterialLots(db);
  await workflowRestoreTaken({
    ...DELETED_MATERIAL_FILTER_PARAMS,
    page,
    getDeletedAt: async (id) => (await getMaterial(db, id))?.deletedAt,
    id: material.id,
    insertDuplicate: async () =>
      db
        .insert(dbTableMaterial)
        .values({ rawMaterialId: material.rawMaterialId, shapeId: material.shapeId, width: material.width }),
    uniqueViolation: getCombinationViolation(material),
    errorMessage: MATERIAL_COMBINATION_TAKEN_MESSAGE,
    deletedToastTitle: MATERIAL_DELETED_MESSAGE,
  });
});

test("a Material of a deleted Materia prima is neither created nor restored", async ({ page, db }) => {
  const material = mockMaterials.find((mockMaterial) => mockMaterial.deletedAt === null)!;
  const tableMaterial = page.getByTestId(TABLE_MATERIAL_TEST_ID);
  const row = getTableRowByTestId(tableMaterial, material.id);
  const buttonRestore = row.getByTestId(BUTTON_RESTORE_TEST_ID);
  const dialogCreateMaterial = page.getByTestId(DIALOG_CREATE_MATERIAL_TEST_ID);
  const setRawMaterialDeletedAt = async (deletedAt: Date | null) => {
    await db.update(dbTableRawMaterial).set({ deletedAt }).where(eq(dbTableRawMaterial.id, material.rawMaterialId));
  };
  // Another admin can only delete the Materia prima once the Lotes of its Materiales are used up
  await deleteDbMaterialLots(db);

  await test.step("one whose Materia prima is deleted meanwhile is not created", async () => {
    await page.goto(MAINTENANCE_MATERIAL_URL);
    await page.getByRole("button", { name: MATERIAL_CREATE_TITLE }).click();
    await expect(dialogCreateMaterial).toBeVisible();
    await fillMaterialForm(page, { ...material, width: `${material.width}5` });
    await holdRequestWhile({
      page,
      procedurePath: "material.create",
      send: async () => dialogCreateMaterial.getByTestId(BUTTON_SUBMIT_TEST_ID).click(),
      meanwhile: async () => setRawMaterialDeletedAt(new Date()),
    });
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: INACTIVE_RAW_MATERIAL_DELETED_MESSAGE,
      procedurePath: "material.create",
    });
    await expect(dialogCreateMaterial).toBeVisible();
    expect(await db.select().from(dbTableMaterial)).toHaveLength(mockMaterials.length);
    await closeDialog(dialogCreateMaterial);
    await clearToasts(page);
  });

  await test.step("one deleted with its Materia prima cannot be restored, and its row says why", async () => {
    await openAndConfirmAlertDialog(page, row.getByTestId(BUTTON_DELETE_TEST_ID), DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
    await expectSingleSuccessToast(page, MATERIAL_DELETED_MESSAGE);
    await clearToasts(page);
    await toggleDeletedFilter(page, tableMaterial, SHOW_DELETED_MATERIALS_LABEL, true);
    await expect(buttonRestore).toBeDisabled();
    await assertInactiveMaterialWarning(page, row, INACTIVE_RAW_MATERIAL_DELETED_MESSAGE);
  });

  await test.step("once its Materia prima is restored it can be, unless it is deleted again meanwhile", async () => {
    await setRawMaterialDeletedAt(null);
    await expect(buttonRestore).toBeEnabled();
    await assertInactiveMaterialWarning(page, row, INACTIVE_MATERIAL_DELETED_MESSAGE);

    await holdRequestWhile({
      page,
      procedurePath: "material.restore",
      send: async () => openAndConfirmAlertDialog(page, buttonRestore, DIALOG_RESTORE_MODEL_CONTENT_TEST_ID),
      meanwhile: async () => setRawMaterialDeletedAt(new Date()),
    });
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: INACTIVE_RAW_MATERIAL_DELETED_MESSAGE,
      procedurePath: "material.restore",
    });
    expect((await getMaterial(db, material.id))?.deletedAt).toBeInstanceOf(Date);
    await expect(buttonRestore).toBeDisabled();
  });
});
