import fs from "node:fs";
import path from "node:path";

import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";

import { UserMode } from "@/contexts/app-context";
import {
  MATERIAL_LOT_MOVEMENT_USE_CONSTRAINT,
  MATERIAL_LOT_RECEIVED_QUANTITY_CONSTRAINT,
  dbTableMaterial,
  dbTableMaterialLot,
  dbTableMaterialLotMovement,
  dbTableProductionOrder,
  dbTableRawMaterial,
} from "@/db/schema";
import { getMaterialCertificatePath } from "@/files/material-certificate";
import { startOfAppDay } from "@/lib/dates";
import { formatDate, formatUsedMaterialLot } from "@/lib/formatters";
import {
  BUTTON_CREATE_MATERIAL_LOT_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  CONTAINER_PRODUCTION_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  LINK_MATERIAL_CERTIFICATE_TEST_ID,
  MATERIAL_LOT_TEST_ID,
  TABLE_MATERIAL_TEST_ID,
  TABLE_RAW_MATERIAL_TEST_ID,
  USED_MATERIAL_LOT_TEST_ID_PREFIX,
  getButtonLinkProductionOrderTestId,
  getUsedMaterialLotTestId,
} from "@/lib/test-ids";
import { LogMessages, LoggerLevels } from "@/logging/types";
import { QUANTITY_LABEL } from "@/messages/common";
import {
  INACTIVE_MATERIAL_DELETED_MESSAGE,
  INACTIVE_RAW_MATERIAL_DELETED_MESSAGE,
  MATERIAL_DELETED_MESSAGE,
  MATERIAL_NOT_DELETED_STOCK_MESSAGE,
  RAW_MATERIAL_NOT_DELETED_STOCK_MESSAGE,
} from "@/messages/material";
import {
  MATERIAL_LOT_CREATED_MESSAGE,
  MATERIAL_LOT_DELETED_MESSAGE,
  MATERIAL_LOT_EDITED_MESSAGE,
  MATERIAL_LOT_NOT_FOUND_MESSAGE,
  MATERIAL_LOT_NOT_USED_BY_PRODUCTION_ORDER_MESSAGE,
  MATERIAL_LOT_OF_DELETED_PRODUCTION_ORDER_MESSAGE,
  MATERIAL_LOT_RECEIVED_BELOW_TAKEN_MESSAGE,
  MATERIAL_LOT_REMOVED_MESSAGE,
  MATERIAL_LOT_STOCK_EXCEEDED_MESSAGE,
  MATERIAL_LOT_TAKEN_BY_PRODUCTION_ORDER_MESSAGE,
  MATERIAL_LOT_UNIT_WITH_MOVEMENTS_MESSAGE,
  MATERIAL_LOT_WITH_MOVEMENTS_MESSAGE,
  MATERIAL_LOT_WITHOUT_STOCK_MESSAGE,
  MATERIAL_RETURNED_MESSAGE,
  MATERIAL_TAKEN_MESSAGE,
  REMOVE_MATERIAL_LOT_LABEL,
  ZERO_QUANTITY_HINT_MESSAGE,
} from "@/messages/material-lot";
import { PRODUCTION_ORDER_LABEL } from "@/messages/production-order";
import { getMaterialLotMovementFormSchema, materialLotFormSchema } from "@/schemas/material-lot";
import { ProductionOrderStatus } from "@/schemas/production-order";
import {
  DAY_IN_MS,
  MOCK_DATA_PATH,
  MOCK_INITIAL_DATE,
  mockMachineProductionOrderQueues,
  mockMachines,
  mockMaterialLots,
  mockMaterials,
  mockParts,
  mockProductionOrders,
  mockRawMaterials,
} from "@/tests/mock-data";
import { expectAllDisabled } from "@/tests/utils/components";
import { openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { assertFormSchemaErrors } from "@/tests/utils/components/form";
import { getPopoverContent } from "@/tests/utils/components/popover";
import { findTableRowByText, getTableRowByTestId } from "@/tests/utils/components/table";
import { clearToasts, expectSingleSuccessToast, expectSingleToast, getToasts } from "@/tests/utils/components/toast";
import { expectCheckViolation } from "@/tests/utils/db";
import {
  expectRejectedMutation,
  httpRequestFailedEvent,
  invalidParamsEvent,
  expectRejectedToast,
} from "@/tests/utils/errors-log";
import { TestAnnotations, expectErrorsLog, setUserMode, test } from "@/tests/utils/fixtures";
import { getProductionOrdersByStatuses } from "@/tests/utils/mock-data-utils";
import { holdRequestWhile } from "@/tests/utils/trpc";
import { assertInactiveMaterialWarning } from "@/tests/workflows/material";
import {
  assertCertificateLink,
  assertMaterialLotForm,
  assertMaterialLotMovementsTable,
  assertMaterialLotRow,
  assertMaterialLotsTable,
  assertMaterialMovementLotOptions,
  assertMaterialStockBadges,
  deleteDbMaterialLot,
  getDbMaterialLot,
  getDbMaterialLotMovements,
  getDbMaterialLotMovementsOfProductionOrder,
  getDbMaterialLotRemaining,
  getFieldLabelTooltip,
  getMaterialLotLocators,
  getMaterialLotOptionText,
  getMaterialMovementButton,
  getMaterialMovementDialog,
  getMaterialMovementLotCombobox,
  getMaterialMovementQuantityInput,
  getMockMaterialLotMovements,
  getMockMaterialLotRemaining,
  getMockPartMaterialIds,
  getMockPickableMaterialLots,
  getPartMaterial,
  getRemoveUsedMaterialLotButton,
  getUsedMaterialLot,
  getNewDbMaterialLotMovements,
  getNewDbMaterialLots,
  takeDbMaterialLotStock,
  workflowCloseDialog,
  workflowDeleteMaterialLot,
  workflowFillMaterialLotForm,
  workflowMoveMaterial,
  workflowOpenMaterialLotForm,
  workflowOpenMaterialLotMovements,
  workflowOpenMaterialLots,
  workflowOpenMaterialMovement,
  workflowShowUsedUpMaterialLots,
  workflowSubmitMaterialLotForm,
} from "@/tests/workflows/material-lot";
import {
  workflowAssignMachineToProductionOrder,
  workflowCreateProductionOrder,
  workflowOpenProduction,
  workflowStartProductionOrderFromQueue,
} from "@/tests/workflows/production";
import { MaintenanceTab } from "@/types";
import { MaterialLotMovementMode, MaterialLotUnit } from "@/types/material-lot";
import type { BaseMaterialLot } from "@/types/material-lot";

const SAMPLE_PDF_PATH = path.join(MOCK_DATA_PATH, "sample.pdf");
const OTHER_PDF_PATH = path.join(MOCK_DATA_PATH, "BLUEPRINTS", "2 - Casquillo separador", "ID-2-BLUEPRINT2.pdf");

const getMockRowState = (materialLot: BaseMaterialLot) => ({
  deletable: getMockMaterialLotMovements(materialLot.id).length === 0,
  materialLot,
  remaining: getMockMaterialLotRemaining(materialLot),
});

const getOtherMaterialLotUnit = (unit: MaterialLotUnit) =>
  Object.values(MaterialLotUnit).find((otherUnit) => otherUnit !== unit)!;

const getCertificateUrl = (materialLotId: number) => `/api/files/material-certificate/${materialLotId}`;

// The certificate opens in another tab, served as the PDF that was uploaded
async function assertCertificateServed(page: Page, materialLot: BaseMaterialLot, filePath: string) {
  const row = getTableRowByTestId(getMaterialLotLocators(page).tableMaterialLots, materialLot.id);
  const responsePromise = page
    .context()
    .waitForEvent("response", (response) => new URL(response.url()).pathname === getCertificateUrl(materialLot.id));
  const popupPromise = page.waitForEvent("popup");
  await row.getByTestId(LINK_MATERIAL_CERTIFICATE_TEST_ID).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");
  expect(response.headers()["content-disposition"]).toContain(encodeURIComponent(materialLot.heat ?? materialLot.id));
  await (await popupPromise).close();
  expect(fs.readFileSync(getMaterialCertificatePath(materialLot.id))).toEqual(fs.readFileSync(filePath));
}

test("show the Lotes of every Material and their movements", async ({ page }) => {
  const { dialogMaterialLotMovements, tableMaterialLotMovements, tableMaterialLots } = getMaterialLotLocators(page);
  expect(
    mockMaterials.some((material) => mockMaterialLots.every((materialLot) => materialLot.materialId !== material.id)),
    "Wrong test set up: Some Material should have no Lotes",
  ).toBe(true);

  for (const material of mockMaterials) {
    const materialLots = mockMaterialLots.filter((materialLot) => materialLot.materialId === material.id);
    await test.step(`the Lotes of the Material ${material.id}, the used up ones only when asked`, async () => {
      await workflowOpenMaterialLots(page, material.id);
      await assertMaterialLotsTable(
        page,
        materialLots.filter((materialLot) => getMockMaterialLotRemaining(materialLot) > 0).map(getMockRowState),
      );
      await assertMaterialStockBadges(page, material.id, materialLots);
      await workflowShowUsedUpMaterialLots(page);
      await assertMaterialLotsTable(page, materialLots.map(getMockRowState));
    });

    for (const materialLot of materialLots) {
      await test.step(`the movements of the Lote ${materialLot.id}, which can only move its stock`, async () => {
        const remaining = getMockMaterialLotRemaining(materialLot);
        const row = getTableRowByTestId(tableMaterialLots, materialLot.id);
        await expect(getMaterialMovementButton(row, MaterialLotMovementMode.Take)).toBeEnabled({
          enabled: remaining > 0,
        });
        await expect(getMaterialMovementButton(row, MaterialLotMovementMode.Return)).toBeEnabled();
        await workflowOpenMaterialLotMovements(page, materialLot);
        await assertMaterialLotMovementsTable(tableMaterialLotMovements, {
          materialLots: mockMaterialLots,
          movements: getMockMaterialLotMovements(materialLot.id),
        });
        await workflowCloseDialog(dialogMaterialLotMovements);
      });
    }
  }
});

test(
  "add, edit and delete the Lotes of a Material with their certificates",
  { annotation: TestAnnotations.ResetMaterialCertificates },
  async ({ page, db }) => {
    const { dialogMaterialLotForm, tableMaterialLots } = getMaterialLotLocators(page);
    const materialId = mockMaterialLots[0].materialId;
    const visibleMockRows = mockMaterialLots
      .filter((materialLot) => materialLot.materialId === materialId && getMockMaterialLotRemaining(materialLot) > 0)
      .map(getMockRowState);

    await test.step("a new Lote needs its unit and a positive quantity, but not its Colada", async () => {
      await workflowOpenMaterialLots(page, materialId);
      await workflowOpenMaterialLotForm(page);
      await assertMaterialLotForm(page, null);
      const invalidValues = { receivedQuantity: 0 };
      await workflowFillMaterialLotForm(page, invalidValues);
      await assertFormSchemaErrors(dialogMaterialLotForm, materialLotFormSchema, {
        ...invalidValues,
        heat: null,
        id: null,
        materialId,
        receivedAt: MOCK_INITIAL_DATE,
        unit: null,
      });
      await workflowCloseDialog(dialogMaterialLotForm);
      expect(await getNewDbMaterialLots(db)).toEqual([]);
    });

    const receivedAt = new Date(MOCK_INITIAL_DATE.getTime() - DAY_IN_MS * 2);
    const lotWithoutCertificate = { receivedQuantity: 6, unit: MaterialLotUnit.Package };
    await test.step("add a Lote received another day, without its Colada or certificate", async () => {
      await workflowSubmitMaterialLotForm(page, { ...lotWithoutCertificate, receivedAt });
      await expectSingleSuccessToast(page, MATERIAL_LOT_CREATED_MESSAGE);
      await expect(dialogMaterialLotForm).not.toBeVisible();
      expect(await getNewDbMaterialLots(db)).toEqual([
        {
          ...lotWithoutCertificate,
          hasCertificate: false,
          heat: null,
          id: mockMaterialLots.length + 1,
          materialId,
          receivedAt: startOfAppDay(receivedAt),
        },
      ]);
      expect(fs.existsSync(getMaterialCertificatePath(mockMaterialLots.length + 1))).toBe(false);
    });

    const lotWithCertificate = { heat: "H-CERT", receivedQuantity: 30, unit: MaterialLotUnit.Bar };
    await test.step("add a Lote received today with its certificate, its Colada trimmed", async () => {
      // It starts empty, not with the values of the last Lote
      await workflowOpenMaterialLotForm(page);
      await assertMaterialLotForm(page, null);
      await workflowFillMaterialLotForm(page, {
        ...lotWithCertificate,
        certificatePath: SAMPLE_PDF_PATH,
        heat: `  ${lotWithCertificate.heat}  `,
      });
      await dialogMaterialLotForm.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expectSingleSuccessToast(page, MATERIAL_LOT_CREATED_MESSAGE);

      const newMaterialLot = (await getNewDbMaterialLots(db))[1];
      expect(newMaterialLot).toEqual({
        ...lotWithCertificate,
        hasCertificate: true,
        id: mockMaterialLots.length + 2,
        materialId,
        receivedAt: expect.any(Date),
      });
      expect(formatDate(newMaterialLot.receivedAt)).toBe(formatDate(MOCK_INITIAL_DATE));
    });

    let newMaterialLots: Array<BaseMaterialLot> = [];
    await test.step("the new Lotes are listed by the day they were received, and the certificate opens", async () => {
      newMaterialLots = await getNewDbMaterialLots(db);
      await assertMaterialLotsTable(page, [
        ...visibleMockRows,
        ...newMaterialLots.map((materialLot) => ({
          deletable: true,
          materialLot,
          remaining: materialLot.receivedQuantity,
        })),
      ]);
      await assertCertificateServed(page, newMaterialLots[1], SAMPLE_PDF_PATH);
    });

    await test.step("edit every field of a Lote and add its certificate", async () => {
      const [materialLot] = newMaterialLots;
      await workflowOpenMaterialLotForm(page, materialLot.id);
      await assertMaterialLotForm(page, materialLot);
      const editedValues = { heat: "H-EDITED", receivedQuantity: 8, unit: MaterialLotUnit.Bar };
      const editedReceivedAt = new Date(MOCK_INITIAL_DATE.getTime() - DAY_IN_MS * 5);
      await workflowFillMaterialLotForm(page, {
        ...editedValues,
        certificatePath: SAMPLE_PDF_PATH,
        receivedAt: editedReceivedAt,
      });
      await dialogMaterialLotForm.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
      await expectSingleSuccessToast(page, MATERIAL_LOT_EDITED_MESSAGE);

      newMaterialLots[0] = {
        ...materialLot,
        ...editedValues,
        hasCertificate: true,
        receivedAt: startOfAppDay(editedReceivedAt),
      };
      expect(await getDbMaterialLot(db, materialLot.id)).toEqual(newMaterialLots[0]);
      await assertMaterialLotRow(tableMaterialLots, {
        deletable: true,
        materialLot: newMaterialLots[0],
        remaining: editedValues.receivedQuantity,
      });
      await assertCertificateServed(page, newMaterialLots[0], SAMPLE_PDF_PATH);
    });

    await test.step("an edit without a file keeps the certificate, and one with a file replaces it", async () => {
      const keptHeat = "H-CERT-KEPT";
      await workflowSubmitMaterialLotForm(page, { heat: keptHeat }, newMaterialLots[1].id);
      await expectSingleSuccessToast(page, MATERIAL_LOT_EDITED_MESSAGE);
      newMaterialLots[1] = { ...newMaterialLots[1], heat: keptHeat };
      expect(await getDbMaterialLot(db, newMaterialLots[1].id)).toEqual(newMaterialLots[1]);
      // Not opened again: the browser would revalidate the unchanged file instead of downloading it
      await assertCertificateLink(getTableRowByTestId(tableMaterialLots, newMaterialLots[1].id), newMaterialLots[1]);
      expect(fs.readFileSync(getMaterialCertificatePath(newMaterialLots[1].id))).toEqual(
        fs.readFileSync(SAMPLE_PDF_PATH),
      );

      // The form does not keep the file picked the last time it was open
      await workflowSubmitMaterialLotForm(page, { certificatePath: OTHER_PDF_PATH }, newMaterialLots[1].id);
      await expectSingleSuccessToast(page, MATERIAL_LOT_EDITED_MESSAGE);
      expect(await getDbMaterialLot(db, newMaterialLots[1].id)).toEqual(newMaterialLots[1]);
      await assertCertificateServed(page, newMaterialLots[1], OTHER_PDF_PATH);

      await workflowSubmitMaterialLotForm(page, { heat: "  " }, newMaterialLots[1].id);
      await expectSingleSuccessToast(page, MATERIAL_LOT_EDITED_MESSAGE);
      newMaterialLots[1] = { ...newMaterialLots[1], heat: null };
      expect(await getDbMaterialLot(db, newMaterialLots[1].id)).toEqual(newMaterialLots[1]);
    });

    await test.step("a Lote taken from meanwhile neither changes its unit nor receives less than was taken", async () => {
      const materialLot = newMaterialLots[1];
      const takenQuantity = 10;
      await holdRequestWhile({
        meanwhile: async () => takeDbMaterialLotStock(db, materialLot.id, takenQuantity),
        page,
        procedurePath: "materialLot.update",
        send: async () =>
          workflowSubmitMaterialLotForm(page, { unit: getOtherMaterialLotUnit(materialLot.unit) }, materialLot.id),
      });
      await expectRejectedToast(page, {
        code: "BAD_REQUEST",
        message: MATERIAL_LOT_UNIT_WITH_MOVEMENTS_MESSAGE,
        procedurePath: "materialLot.update",
        formData: true,
      });
      expect(await getDbMaterialLot(db, materialLot.id)).toEqual(materialLot);
      await workflowCloseDialog(dialogMaterialLotForm);

      await workflowSubmitMaterialLotForm(page, { receivedQuantity: takenQuantity - 1 }, materialLot.id);
      await expectSingleToast(page, MATERIAL_LOT_RECEIVED_BELOW_TAKEN_MESSAGE(takenQuantity));
      expectRejectedMutation({
        code: "BAD_REQUEST",
        message: MATERIAL_LOT_RECEIVED_BELOW_TAKEN_MESSAGE(takenQuantity),
        procedurePath: "materialLot.update",
        formData: true,
      });
      expect(await getDbMaterialLot(db, materialLot.id)).toEqual(materialLot);
      await workflowCloseDialog(dialogMaterialLotForm);

      await workflowSubmitMaterialLotForm(page, { receivedQuantity: takenQuantity }, materialLot.id);
      await expectSingleSuccessToast(page, MATERIAL_LOT_EDITED_MESSAGE);
      newMaterialLots[1] = { ...materialLot, receivedQuantity: takenQuantity };
      expect(await getDbMaterialLot(db, materialLot.id)).toEqual(newMaterialLots[1]);
      expect(await getDbMaterialLotRemaining(db, materialLot.id)).toBe(0);
      // Used up, and with movements that keep its history, so it can no longer be deleted
      await expect(getTableRowByTestId(tableMaterialLots, materialLot.id)).toHaveCount(0);
      await workflowShowUsedUpMaterialLots(page);
      await assertMaterialLotRow(tableMaterialLots, {
        deletable: false,
        materialLot: newMaterialLots[1],
        remaining: 0,
      });
    });

    await test.step("a Lote with movements keeps its unit, and the error links the Órdenes de producción that used it", async () => {
      const [materialLot] = mockMaterialLots;
      const productionOrderIds = [
        ...new Set(
          getMockMaterialLotMovements(materialLot.id).flatMap(({ productionOrderId }) => productionOrderId ?? []),
        ),
      ];
      expect(
        productionOrderIds.length,
        "Wrong test set up: An Orden de producción should use the Lote",
      ).toBeGreaterThan(0);
      await workflowSubmitMaterialLotForm(page, { unit: getOtherMaterialLotUnit(materialLot.unit) }, materialLot.id);

      const toast = getToasts(page);
      for (const productionOrderId of productionOrderIds) {
        const link = toast.getByTestId(getButtonLinkProductionOrderTestId(productionOrderId));
        await expect(link).toHaveText(`${PRODUCTION_ORDER_LABEL} ${productionOrderId}`);
        const popupPromise = page.waitForEvent("popup");
        await link.click();
        const popup = await popupPromise;
        await expect(popup).toHaveURL((url) => url.pathname === `/production-order/${productionOrderId}`);
        await popup.close();
      }
      await expectSingleToast(page, MATERIAL_LOT_UNIT_WITH_MOVEMENTS_MESSAGE);
      expect(await getDbMaterialLot(db, materialLot.id)).toEqual(materialLot);
      await workflowCloseDialog(dialogMaterialLotForm);
    });

    await test.step("delete a Lote and its certificate", async () => {
      const [materialLot] = newMaterialLots;
      await workflowDeleteMaterialLot(page, materialLot.id);
      await expectSingleSuccessToast(page, MATERIAL_LOT_DELETED_MESSAGE);
      await expect(getTableRowByTestId(tableMaterialLots, materialLot.id)).toHaveCount(0);
      expect(await getDbMaterialLot(db, materialLot.id)).toBeUndefined();
      expect(fs.existsSync(getMaterialCertificatePath(materialLot.id))).toBe(false);
    });

    await test.step("a certificate that is not there is not served", async () => {
      const [deletedMaterialLot, materialLotWithCertificate] = newMaterialLots;
      const withoutCertificateUrl = getCertificateUrl(mockMaterialLots[0].id);
      const deletedUrl = getCertificateUrl(deletedMaterialLot.id);
      const invalidUrl = "/api/files/material-certificate/invalid";
      const missingFileUrl = getCertificateUrl(materialLotWithCertificate.id);
      fs.rmSync(getMaterialCertificatePath(materialLotWithCertificate.id));

      expect((await page.goto(withoutCertificateUrl))?.status()).toBe(404);
      expect((await page.goto(deletedUrl))?.status()).toBe(404);
      expect((await page.goto(invalidUrl))?.status()).toBe(400);
      expect((await page.goto(missingFileUrl))?.status()).toBe(500);
      expectErrorsLog(
        httpRequestFailedEvent("GET", 404, withoutCertificateUrl),
        httpRequestFailedEvent("GET", 404, deletedUrl),
        invalidParamsEvent(LogMessages.invalidId, { id: "invalid" }),
        httpRequestFailedEvent("GET", 400, invalidUrl),
        {
          error: expect.objectContaining({ code: "ENOENT" }),
          id: materialLotWithCertificate.id,
          level: LoggerLevels.error,
          message: LogMessages.materialCertificateReadFailed,
        },
        httpRequestFailedEvent("GET", 500, missingFileUrl),
      );
    });

    await test.step("a Lote that changed meanwhile is neither deleted nor edited", async () => {
      const deletableMaterialLot = mockMaterialLots.find(
        (materialLot) => getMockMaterialLotMovements(materialLot.id).length === 0,
      )!;
      expect(deletableMaterialLot, "Wrong test set up: Some Lote should have no movements").toBeDefined();
      await workflowOpenMaterialLots(page, deletableMaterialLot.materialId);

      await holdRequestWhile({
        meanwhile: async () => takeDbMaterialLotStock(db, deletableMaterialLot.id, 1),
        page,
        procedurePath: "materialLot.delete",
        send: async () => workflowDeleteMaterialLot(page, deletableMaterialLot.id),
      });
      await expectRejectedToast(page, {
        code: "BAD_REQUEST",
        message: MATERIAL_LOT_WITH_MOVEMENTS_MESSAGE,
        procedurePath: "materialLot.delete",
      });
      expect(await getDbMaterialLot(db, deletableMaterialLot.id)).toEqual(deletableMaterialLot);
      // The movement taken meanwhile shows up, and with it the Lote can no longer be deleted
      await assertMaterialLotRow(tableMaterialLots, {
        deletable: false,
        materialLot: deletableMaterialLot,
        remaining: deletableMaterialLot.receivedQuantity - 1,
      });

      await holdRequestWhile({
        meanwhile: async () => deleteDbMaterialLot(db, deletableMaterialLot.id),
        page,
        procedurePath: "materialLot.update",
        send: async () => workflowSubmitMaterialLotForm(page, { heat: "H-GONE" }, deletableMaterialLot.id),
      });
      await expectSingleToast(page, MATERIAL_LOT_NOT_FOUND_MESSAGE(deletableMaterialLot.id));
      expectRejectedMutation({
        code: "NOT_FOUND",
        message: MATERIAL_LOT_NOT_FOUND_MESSAGE(deletableMaterialLot.id),
        procedurePath: "materialLot.update",
        formData: true,
      });
      expect(await getDbMaterialLot(db, deletableMaterialLot.id)).toBeUndefined();
    });

    await test.step("the database holds the same rules for the rows that do not come through the app", async () => {
      const { id: materialLotId, ...materialLot } = mockMaterialLots[0];
      await expectCheckViolation(
        db.insert(dbTableMaterialLot).values({ ...materialLot, receivedQuantity: 0 }),
        MATERIAL_LOT_RECEIVED_QUANTITY_CONSTRAINT,
      );
      await expectCheckViolation(
        db
          .insert(dbTableMaterialLotMovement)
          .values({ date: new Date(), materialLotId, productionOrderId: null, quantity: 0 }),
        MATERIAL_LOT_MOVEMENT_USE_CONSTRAINT,
      );
    });
  },
);

test("take and return the stock of a Lote without an Orden de producción", async ({ page, db }) => {
  const { dialogMaterialLotMovements, tableMaterialLotMovements, tableMaterialLots } = getMaterialLotLocators(page);
  const materialLot = mockMaterialLots.find(
    (mockMaterialLot) =>
      getMockMaterialLotMovements(mockMaterialLot.id).length > 0 && getMockMaterialLotRemaining(mockMaterialLot) > 1,
  )!;
  expect(materialLot, "Wrong test set up: Some Lote should have stock and movements").toBeDefined();
  const takeSchema = getMaterialLotMovementFormSchema(MaterialLotMovementMode.Take, null);
  let remaining = getMockMaterialLotRemaining(materialLot);
  const row = getTableRowByTestId(tableMaterialLots, materialLot.id);
  const assertMovements = async () => {
    await workflowOpenMaterialLotMovements(page, materialLot);
    await assertMaterialLotMovementsTable(tableMaterialLotMovements, {
      materialLots: mockMaterialLots,
      movements: await getDbMaterialLotMovements(db, { materialLotId: materialLot.id }),
    });
    await workflowCloseDialog(dialogMaterialLotMovements);
    expect(await getDbMaterialLotRemaining(db, materialLot.id)).toBe(remaining);
  };
  const expectStockExceeded = async (dialog: ReturnType<typeof getMaterialMovementDialog>) => {
    await expectSingleToast(page, MATERIAL_LOT_STOCK_EXCEEDED_MESSAGE(remaining));
    expectRejectedMutation({
      code: "BAD_REQUEST",
      message: MATERIAL_LOT_STOCK_EXCEEDED_MESSAGE(remaining),
      procedurePath: "materialLot.move",
    });
    await workflowCloseDialog(dialog);
    await assertMovements();
  };

  await test.step("without an Orden de producción the quantity must be positive", async () => {
    await workflowOpenMaterialLots(page, materialLot.materialId);
    const dialog = await workflowOpenMaterialMovement(page, row, MaterialLotMovementMode.Take);
    // The Lote of the row is shown, not picked, and nothing hints at recording a use
    await expect(getMaterialMovementLotCombobox(dialog)).toHaveCount(0);
    await expect(dialog.getByTestId(MATERIAL_LOT_TEST_ID)).toHaveText(getMaterialLotOptionText(materialLot, remaining));
    await expect(getFieldLabelTooltip(dialog, QUANTITY_LABEL)).toHaveCount(0);
    await expect(dialog.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
    await getMaterialMovementQuantityInput(dialog).fill("0");
    await assertFormSchemaErrors(dialog, takeSchema, { materialLotId: materialLot.id, quantity: 0 });
    await workflowCloseDialog(dialog);
    expect(await getNewDbMaterialLotMovements(db)).toEqual([]);
  });

  await test.step("take never beyond what the Lote holds, return beyond what it was received with", async () => {
    await workflowMoveMaterial(page, row, { mode: MaterialLotMovementMode.Take, quantity: 1 });
    await expectSingleSuccessToast(page, MATERIAL_TAKEN_MESSAGE);
    remaining -= 1;
    expect(await getNewDbMaterialLotMovements(db)).toEqual([
      {
        date: expect.any(Date),
        id: expect.any(Number),
        materialLotId: materialLot.id,
        productionOrderId: null,
        quantity: -1,
      },
    ]);
    await assertMovements();

    await expectStockExceeded(
      await workflowMoveMaterial(page, row, { mode: MaterialLotMovementMode.Take, quantity: remaining + 1 }),
    );

    // It starts without the quantity of the rejected take
    const takeDialog = await workflowOpenMaterialMovement(page, row, MaterialLotMovementMode.Take);
    await expect(getMaterialMovementQuantityInput(takeDialog)).toHaveValue("");
    await workflowCloseDialog(takeDialog);

    // A Lote can hold more than it was received with
    const returnedQuantity = materialLot.receivedQuantity - remaining + 1;
    await workflowMoveMaterial(page, row, { mode: MaterialLotMovementMode.Return, quantity: returnedQuantity });
    await expectSingleSuccessToast(page, MATERIAL_RETURNED_MESSAGE);
    remaining += returnedQuantity;
    await assertMovements();
  });

  await test.step("taking all its stock uses the Lote up", async () => {
    await workflowMoveMaterial(page, row, { mode: MaterialLotMovementMode.Take, quantity: remaining });
    await expectSingleSuccessToast(page, MATERIAL_TAKEN_MESSAGE);
    remaining = 0;
    await expect(row).toHaveCount(0);
    await workflowShowUsedUpMaterialLots(page);
    await assertMaterialLotRow(tableMaterialLots, { deletable: false, materialLot, remaining: 0 });
    await expect(getMaterialMovementButton(row, MaterialLotMovementMode.Take)).toBeDisabled();
    await expect(getMaterialMovementButton(row, MaterialLotMovementMode.Return)).toBeEnabled();
    await assertMovements();
  });

  await test.step("a Lote emptied or deleted meanwhile does not move", async () => {
    const otherMaterialLot = mockMaterialLots.find(
      (mockMaterialLot) => getMockMaterialLotMovements(mockMaterialLot.id).length === 0,
    )!;
    expect(otherMaterialLot, "Wrong test set up: Some Lote should have no movements").toBeDefined();
    const movementsBefore = await getNewDbMaterialLotMovements(db);
    await workflowOpenMaterialLots(page, otherMaterialLot.materialId);
    await workflowShowUsedUpMaterialLots(page);
    const otherRow = getTableRowByTestId(tableMaterialLots, otherMaterialLot.id);

    await clearToasts(page);
    await holdRequestWhile({
      meanwhile: async () => takeDbMaterialLotStock(db, otherMaterialLot.id, otherMaterialLot.receivedQuantity),
      page,
      procedurePath: "materialLot.move",
      send: async () => {
        await workflowMoveMaterial(page, otherRow, { mode: MaterialLotMovementMode.Take, quantity: 1 });
      },
    });
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: MATERIAL_LOT_WITHOUT_STOCK_MESSAGE,
      procedurePath: "materialLot.move",
    });
    await workflowCloseDialog(getMaterialMovementDialog(page, MaterialLotMovementMode.Take));
    expect(await getDbMaterialLotRemaining(db, otherMaterialLot.id)).toBe(0);

    await holdRequestWhile({
      meanwhile: async () => deleteDbMaterialLot(db, otherMaterialLot.id),
      page,
      procedurePath: "materialLot.move",
      send: async () => {
        await workflowMoveMaterial(page, otherRow, { mode: MaterialLotMovementMode.Return, quantity: 1 });
      },
    });
    await expectSingleToast(page, MATERIAL_LOT_NOT_FOUND_MESSAGE(otherMaterialLot.id));
    expectRejectedMutation({
      code: "NOT_FOUND",
      message: MATERIAL_LOT_NOT_FOUND_MESSAGE(otherMaterialLot.id),
      procedurePath: "materialLot.move",
    });
    expect(await getNewDbMaterialLotMovements(db)).toEqual(movementsBefore);
  });
});

test(
  "take the material of the active Orden de producción of a Máquina from the Materiales of its Artículo",
  { annotation: TestAnnotations.UserModeMachine },
  async ({ page, db }) => {
    const machine = mockMachines.find((mockMachine) => mockMachine.activeProductionOrderId !== null)!;
    const productionOrder = mockProductionOrders.find(({ id }) => id === machine.activeProductionOrderId)!;
    const [takenMaterialId, usedMaterialId] = getMockPartMaterialIds(productionOrder.partId).filter(
      (materialId) => getMockPickableMaterialLots(materialId).length > 0,
    );
    expect(usedMaterialId, "Wrong test set up: Two Materiales of the Artículo should have stock").toBeDefined();
    const [takenMaterialLot] = getMockPickableMaterialLots(takenMaterialId);
    const [usedMaterialLot] = getMockPickableMaterialLots(usedMaterialId);
    expect(
      mockMaterialLots.length,
      "Wrong test set up: Some Lote should be used up or of another Material",
    ).toBeGreaterThan(2);
    const remainingOf = new Map(
      mockMaterialLots.map((materialLot) => [materialLot.id, getMockMaterialLotRemaining(materialLot)]),
    );
    const getOptionText = (materialLot: BaseMaterialLot) =>
      getMaterialLotOptionText(materialLot, remainingOf.get(materialLot.id)!);
    const container = page.getByTestId(CONTAINER_PRODUCTION_TEST_ID);
    const takenMaterial = getPartMaterial(container, takenMaterialId);
    const usedMaterial = getPartMaterial(container, usedMaterialId);
    const assertRemaining = async () => {
      for (const materialLot of [takenMaterialLot, usedMaterialLot]) {
        expect(await getDbMaterialLotRemaining(db, materialLot.id)).toBe(remainingOf.get(materialLot.id));
      }
    };

    await test.step("each Material lists only its own Lotes with stock", async () => {
      await workflowOpenProduction(page, machine);
      for (const [material, materialLot] of [
        [takenMaterial, takenMaterialLot],
        [usedMaterial, usedMaterialLot],
      ] as const) {
        const dialog = await workflowOpenMaterialMovement(page, material, MaterialLotMovementMode.Take);
        await assertMaterialMovementLotOptions(
          page,
          dialog,
          getMockPickableMaterialLots(materialLot.materialId).map(getOptionText),
        );
        await workflowCloseDialog(dialog);
      }
    });

    await test.step("the quantity cannot be negative, and 0 or none is hinted as a use without taking stock", async () => {
      const dialog = await workflowOpenMaterialMovement(page, takenMaterial, MaterialLotMovementMode.Take);
      await getFieldLabelTooltip(dialog, QUANTITY_LABEL).hover();
      await expect(getPopoverContent(page)).toHaveText(ZERO_QUANTITY_HINT_MESSAGE);
      await page.mouse.move(0, 0);
      await expect(getPopoverContent(page)).not.toBeVisible();

      await getMaterialMovementQuantityInput(dialog).fill("-1");
      await expect(getMaterialMovementQuantityInput(dialog)).toHaveValue("1");
      await workflowCloseDialog(dialog);
      expect(await getNewDbMaterialLotMovements(db)).toEqual([]);
    });

    await test.step("take a package of a Material and record a Colada of another used without taking stock", async () => {
      await workflowMoveMaterial(page, takenMaterial, { mode: MaterialLotMovementMode.Take, quantity: 1 });
      await expectSingleSuccessToast(page, MATERIAL_TAKEN_MESSAGE);
      remainingOf.set(takenMaterialLot.id, remainingOf.get(takenMaterialLot.id)! - 1);
      await assertRemaining();
      await expect(takenMaterial.getByTestId(getUsedMaterialLotTestId(takenMaterialLot.id))).toHaveText(
        formatUsedMaterialLot(takenMaterialLot, 1),
      );
      await expect(usedMaterial.getByTestId(new RegExp(`^${USED_MATERIAL_LOT_TEST_ID_PREFIX}`))).toHaveCount(0);

      // An empty quantity is the same as 0
      await workflowMoveMaterial(page, usedMaterial, { mode: MaterialLotMovementMode.Take, quantity: null });
      await expectSingleSuccessToast(page, MATERIAL_TAKEN_MESSAGE);
      await assertRemaining();
      await expect(usedMaterial.getByTestId(getUsedMaterialLotTestId(usedMaterialLot.id))).toHaveText(
        formatUsedMaterialLot(usedMaterialLot, 0),
      );
      // The Máquina can remove a Colada recorded as used, but not one it took stock from
      await expect(getRemoveUsedMaterialLotButton(usedMaterial, usedMaterialLot.id)).toBeVisible();
      await expect(getRemoveUsedMaterialLotButton(takenMaterial, takenMaterialLot.id)).toHaveCount(0);

      const newMovement = { date: expect.any(Date), id: expect.any(Number), productionOrderId: productionOrder.id };
      expect(await getNewDbMaterialLotMovements(db)).toEqual([
        { ...newMovement, materialLotId: takenMaterialLot.id, quantity: -1 },
        { ...newMovement, materialLotId: usedMaterialLot.id, quantity: 0 },
      ]);
    });

    await test.step("recording again a Colada the order already moved stores no new movement", async () => {
      const movementsBefore = await getNewDbMaterialLotMovements(db);
      for (const material of [takenMaterial, usedMaterial]) {
        await workflowMoveMaterial(page, material, { mode: MaterialLotMovementMode.Take, quantity: 0 });
        await expectSingleSuccessToast(page, MATERIAL_TAKEN_MESSAGE);
      }
      await assertRemaining();
      expect(await getNewDbMaterialLotMovements(db)).toEqual(movementsBefore);
    });

    await test.step("a Colada emptied meanwhile cannot be recorded as used", async () => {
      await holdRequestWhile({
        meanwhile: async () => takeDbMaterialLotStock(db, usedMaterialLot.id, remainingOf.get(usedMaterialLot.id)!),
        page,
        procedurePath: "materialLot.move",
        send: async () => {
          await workflowMoveMaterial(page, usedMaterial, { mode: MaterialLotMovementMode.Take, quantity: 0 });
        },
      });
      await expectRejectedToast(page, {
        code: "BAD_REQUEST",
        message: MATERIAL_LOT_WITHOUT_STOCK_MESSAGE,
        procedurePath: "materialLot.move",
        userConfig: { machineId: machine.id, userMode: UserMode.Machine },
      });
      await expect(getMaterialMovementDialog(page, MaterialLotMovementMode.Take)).not.toBeVisible();
      remainingOf.set(usedMaterialLot.id, 0);
      await assertRemaining();
    });

    await test.step("the page of the Orden de producción offers it for each Material of its Artículo that still has stock", async () => {
      await setUserMode(page, UserMode.Admin);
      await page.goto(`/production-order/${productionOrder.id}`);
      for (const materialId of getMockPartMaterialIds(productionOrder.partId)) {
        if (!getMockPickableMaterialLots(materialId).some(({ id }) => remainingOf.get(id)! > 0)) continue;
        await expect(
          getMaterialMovementButton(getPartMaterial(page.locator("body"), materialId), MaterialLotMovementMode.Take),
        ).toBeVisible();
      }
    });
  },
);

test(
  "an Artículo without Materiales has nothing to take, and one whose Materiales have no stock takes none",
  { annotation: TestAnnotations.UserModeMachine },
  async ({ page }) => {
    const idleMachines = mockMachines.filter((machine) => machine.activeProductionOrderId === null);
    const [machineWithoutMaterials, productionOrderWithoutMaterials] =
      idleMachines
        .map((machine) => {
          const queue = mockMachineProductionOrderQueues.filter(({ machineId }) => machineId === machine.id);
          const productionOrder = mockProductionOrders.find(
            ({ id, partId }) =>
              queue.some((item) => item.productionOrderId === id) && getMockPartMaterialIds(partId).length === 0,
          );
          return [machine, productionOrder] as const;
        })
        .find(([, productionOrder]) => productionOrder !== undefined) ?? [];
    expect(
      productionOrderWithoutMaterials,
      "Wrong test set up: An idle Máquina should queue an Artículo without Materiales",
    ).toBeDefined();
    const otherIdleMachine = idleMachines.find((machine) => machine.id !== machineWithoutMaterials!.id)!;
    const productionOrderWithoutStock = (await getProductionOrdersByStatuses([ProductionOrderStatus.Pending])).find(
      (productionOrder) => {
        const materialIds = getMockPartMaterialIds(productionOrder.partId);
        return (
          materialIds.length > 0 &&
          materialIds.every((materialId) => getMockPickableMaterialLots(materialId).length === 0)
        );
      },
    )!;
    expect(
      productionOrderWithoutStock,
      "Wrong test set up: A pending Orden de producción should have no stock of its Materiales",
    ).toBeDefined();
    const container = page.getByTestId(CONTAINER_PRODUCTION_TEST_ID);

    await test.step("no Material means nothing to take", async () => {
      await workflowStartProductionOrderFromQueue(page, machineWithoutMaterials!, productionOrderWithoutMaterials!.id);
      await expect(getMaterialMovementButton(container, MaterialLotMovementMode.Take)).toHaveCount(0);
    });

    await test.step("nothing can be taken without stock of its Materiales", async () => {
      await workflowAssignMachineToProductionOrder(page, productionOrderWithoutStock.id, otherIdleMachine);
      await workflowStartProductionOrderFromQueue(page, otherIdleMachine, productionOrderWithoutStock.id);
      for (const materialId of getMockPartMaterialIds(productionOrderWithoutStock.partId)) {
        await expect(getPartMaterial(container, materialId)).toBeVisible();
        await expect(
          getMaterialMovementButton(getPartMaterial(container, materialId), MaterialLotMovementMode.Take),
        ).toHaveCount(0);
      }
    });
  },
);

test("a new Orden de producción records the Lotes with stock of its active Materiales, which any user removes until it takes from them", async ({
  page,
  db,
}) => {
  const isMaterialActive = (materialId: number) => {
    const material = mockMaterials.find(({ id }) => id === materialId)!;
    return (
      material.deletedAt === null &&
      mockRawMaterials.find(({ id }) => id === material.rawMaterialId)!.deletedAt === null
    );
  };
  const getPickableMaterialLots = (partId: number) =>
    getMockPartMaterialIds(partId)
      .filter(isMaterialActive)
      .flatMap(getMockPickableMaterialLots)
      .sort((a, b) => a.id - b.id);
  const activeParts = mockParts.filter((part) => part.deletedAt === null);
  const part = activeParts.find((mockPart) => {
    const materialIds = getMockPartMaterialIds(mockPart.id);
    return (
      new Set(getPickableMaterialLots(mockPart.id).map(({ materialId }) => materialId)).size > 1 &&
      mockMaterialLots.some(
        (materialLot) => materialIds.includes(materialLot.materialId) && getMockMaterialLotRemaining(materialLot) === 0,
      )
    );
  })!;
  expect(part, "Wrong test set up: An Artículo should have two Materiales with stock and a used up Lote").toBeDefined();
  const pickableMaterialLots = getPickableMaterialLots(part.id);
  const [takenMaterialLot, unusedMaterialLot] = pickableMaterialLots;
  const isUntouched = (materialLot: BaseMaterialLot) => getMockMaterialLotMovements(materialLot.id).length === 0;
  const partOfUntouchedMaterialLot = activeParts.find((mockPart) =>
    getPickableMaterialLots(mockPart.id).some(isUntouched),
  )!;
  expect(
    partOfUntouchedMaterialLot,
    "Wrong test set up: An Artículo should have a Lote with stock and no movements",
  ).toBeDefined();
  const untouchedMaterialLot = getPickableMaterialLots(partOfUntouchedMaterialLot.id).find(isUntouched)!;
  const body = page.locator("body");
  const removeProcedurePath = "materialLot.removeFromProductionOrder";

  const createProductionOrder = async (partId: number) => {
    await workflowCreateProductionOrder(page, { part: mockParts.find(({ id }) => id === partId)! });
    return Number(new URL(page.url()).pathname.split("/").at(-1));
  };
  const getMovementsOfProductionOrder = async (productionOrderId: number) =>
    (await getDbMaterialLotMovementsOfProductionOrder(db, productionOrderId))
      .map(({ materialLotId, quantity }) => ({ materialLotId, quantity }))
      .sort((a, b) => a.materialLotId - b.materialLotId || a.quantity - b.quantity);
  const asUsed = (materialLots: Array<BaseMaterialLot>) =>
    materialLots.map(({ id }) => ({ materialLotId: id, quantity: 0 }));
  const setMaterialDeletedAt = async (materialId: number, deletedAt: Date | null) => {
    await db.update(dbTableMaterial).set({ deletedAt }).where(eq(dbTableMaterial.id, materialId));
  };

  let productionOrderId = 0;
  let productionOrderWithoutDeletedMaterialId = 0;
  await test.step("only the Lotes with stock of the active Materiales are recorded, without taking stock", async () => {
    const deletedMaterialId = takenMaterialLot.materialId;
    await setMaterialDeletedAt(deletedMaterialId, new Date());
    productionOrderWithoutDeletedMaterialId = await createProductionOrder(part.id);
    await setMaterialDeletedAt(deletedMaterialId, null);
    expect(await getMovementsOfProductionOrder(productionOrderWithoutDeletedMaterialId)).toEqual(
      asUsed(pickableMaterialLots.filter(({ materialId }) => materialId !== deletedMaterialId)),
    );

    productionOrderId = await createProductionOrder(part.id);
    expect(await getMovementsOfProductionOrder(productionOrderId)).toEqual(asUsed(pickableMaterialLots));
    const { createdAt } = (await db.query.dbTableProductionOrder.findFirst({ where: { id: productionOrderId } }))!;
    for (const movement of await getDbMaterialLotMovementsOfProductionOrder(db, productionOrderId)) {
      expect(movement.date).toEqual(createdAt);
    }
    await expect(body.getByTestId(new RegExp(`^${USED_MATERIAL_LOT_TEST_ID_PREFIX}`))).toHaveCount(
      pickableMaterialLots.length,
    );
    for (const materialLot of pickableMaterialLots) {
      expect(await getDbMaterialLotRemaining(db, materialLot.id)).toBe(getMockMaterialLotRemaining(materialLot));
      await expect(getUsedMaterialLot(body, materialLot.id)).toHaveText(formatUsedMaterialLot(materialLot, 0));
    }
  });

  await test.step("a Lote removed meanwhile is not found, and the + records it again", async () => {
    await setUserMode(page, UserMode.User);
    await page.goto(`/production-order/${productionOrderId}`);
    for (const materialLot of pickableMaterialLots) {
      await expect(getRemoveUsedMaterialLotButton(body, materialLot.id)).toBeVisible();
    }
    await holdRequestWhile({
      meanwhile: async () => {
        // Until the server answers, no Lote of the Material can be removed again
        await expectAllDisabled(
          getPartMaterial(body, unusedMaterialLot.materialId).getByRole("button", { name: REMOVE_MATERIAL_LOT_LABEL }),
        );
        await db
          .delete(dbTableMaterialLotMovement)
          .where(
            and(
              eq(dbTableMaterialLotMovement.materialLotId, unusedMaterialLot.id),
              eq(dbTableMaterialLotMovement.productionOrderId, productionOrderId),
            ),
          );
      },
      page,
      procedurePath: removeProcedurePath,
      send: async () => getRemoveUsedMaterialLotButton(body, unusedMaterialLot.id).click(),
    });
    await expectRejectedToast(page, {
      code: "NOT_FOUND",
      message: MATERIAL_LOT_NOT_USED_BY_PRODUCTION_ORDER_MESSAGE,
      procedurePath: removeProcedurePath,
      userConfig: { userMode: UserMode.User },
    });
    await clearToasts(page);
    await expect(getUsedMaterialLot(body, unusedMaterialLot.id)).toHaveCount(0);

    await workflowMoveMaterial(page, getPartMaterial(body, unusedMaterialLot.materialId), {
      mode: MaterialLotMovementMode.Take,
      quantity: null,
      materialLotOptionText: getMaterialLotOptionText(
        unusedMaterialLot,
        getMockMaterialLotRemaining(unusedMaterialLot),
      ),
    });
    await expectSingleSuccessToast(page, MATERIAL_TAKEN_MESSAGE);
    await expect(getUsedMaterialLot(body, unusedMaterialLot.id)).toHaveText(
      formatUsedMaterialLot(unusedMaterialLot, 0),
    );
    await expect(getRemoveUsedMaterialLotButton(body, unusedMaterialLot.id)).toBeVisible();
    expect(await getMovementsOfProductionOrder(productionOrderId)).toEqual(asUsed(pickableMaterialLots));
  });

  await test.step("any user removes a Lote the order did not use, but not one it took from meanwhile", async () => {
    await holdRequestWhile({
      meanwhile: async () => takeDbMaterialLotStock(db, takenMaterialLot.id, 1, productionOrderId),
      page,
      procedurePath: removeProcedurePath,
      send: async () => getRemoveUsedMaterialLotButton(body, takenMaterialLot.id).click(),
    });
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: MATERIAL_LOT_TAKEN_BY_PRODUCTION_ORDER_MESSAGE,
      procedurePath: removeProcedurePath,
      userConfig: { userMode: UserMode.User },
    });
    await clearToasts(page);
    await expect(getUsedMaterialLot(body, takenMaterialLot.id)).toHaveText(formatUsedMaterialLot(takenMaterialLot, 1));
    await expect(getRemoveUsedMaterialLotButton(body, takenMaterialLot.id)).toHaveCount(0);

    const buttonRemoveUnusedMaterialLot = getRemoveUsedMaterialLotButton(body, unusedMaterialLot.id);
    await holdRequestWhile({
      // A second click while it is removed would only be rejected
      meanwhile: async () => expect(buttonRemoveUnusedMaterialLot).toBeDisabled(),
      page,
      procedurePath: removeProcedurePath,
      send: async () => buttonRemoveUnusedMaterialLot.click(),
    });
    await expectSingleSuccessToast(page, MATERIAL_LOT_REMOVED_MESSAGE);
    await expect(getUsedMaterialLot(body, unusedMaterialLot.id)).toHaveCount(0);
    expect(await getMovementsOfProductionOrder(productionOrderId)).toEqual(
      [
        ...asUsed(pickableMaterialLots.filter(({ id }) => id !== unusedMaterialLot.id)),
        { materialLotId: takenMaterialLot.id, quantity: -1 },
      ].sort((a, b) => a.materialLotId - b.materialLotId || a.quantity - b.quantity),
    );
    expect(await getDbMaterialLotRemaining(db, unusedMaterialLot.id)).toBe(
      getMockMaterialLotRemaining(unusedMaterialLot),
    );
  });

  await test.step("the Lotes of an Orden de producción deleted meanwhile stay", async () => {
    const recordedMovements = await getMovementsOfProductionOrder(productionOrderWithoutDeletedMaterialId);
    const [{ materialLotId }] = recordedMovements;
    await page.goto(`/production-order/${productionOrderWithoutDeletedMaterialId}`);
    await holdRequestWhile({
      meanwhile: async () => {
        await db
          .update(dbTableProductionOrder)
          .set({ deletedAt: new Date() })
          .where(eq(dbTableProductionOrder.id, productionOrderWithoutDeletedMaterialId));
      },
      page,
      procedurePath: removeProcedurePath,
      send: async () => getRemoveUsedMaterialLotButton(body, materialLotId).click(),
    });
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: MATERIAL_LOT_OF_DELETED_PRODUCTION_ORDER_MESSAGE,
      procedurePath: removeProcedurePath,
      userConfig: { userMode: UserMode.User },
    });
    // A deleted Orden de producción is read only
    await expect(getRemoveUsedMaterialLotButton(body, materialLotId)).toHaveCount(0);
    await expect(getUsedMaterialLot(body, materialLotId)).toBeVisible();
    expect(await getMovementsOfProductionOrder(productionOrderWithoutDeletedMaterialId)).toEqual(recordedMovements);
  });

  await test.step("a Lote only recorded as used changes its unit, but is still not deleted", async () => {
    const productionOrderOfUntouchedMaterialLotId = await createProductionOrder(partOfUntouchedMaterialLot.id);
    expect(await getMovementsOfProductionOrder(productionOrderOfUntouchedMaterialLotId)).toContainEqual(
      asUsed([untouchedMaterialLot])[0],
    );
    const editedMaterialLot = { ...untouchedMaterialLot, unit: getOtherMaterialLotUnit(untouchedMaterialLot.unit) };
    await workflowOpenMaterialLots(page, untouchedMaterialLot.materialId);
    await workflowSubmitMaterialLotForm(page, { unit: editedMaterialLot.unit }, untouchedMaterialLot.id);
    await expectSingleSuccessToast(page, MATERIAL_LOT_EDITED_MESSAGE);
    expect(await getDbMaterialLot(db, untouchedMaterialLot.id)).toEqual(editedMaterialLot);
    await assertMaterialLotRow(getMaterialLotLocators(page).tableMaterialLots, {
      deletable: false,
      materialLot: editedMaterialLot,
      remaining: getMockMaterialLotRemaining(untouchedMaterialLot),
    });
  });
});

test("a Material in stock is not deleted, and a deleted one gains no stock", async ({ page, db }) => {
  const { dialogMaterialLotForm, dialogMaterialLots, tableMaterialLots } = getMaterialLotLocators(page);
  const [materialLot] = mockMaterialLots;
  const material = mockMaterials.find(({ id }) => id === materialLot.materialId)!;
  const rawMaterial = mockRawMaterials.find(({ id }) => id === material.rawMaterialId)!;
  const remaining = getMockMaterialLotRemaining(materialLot);
  expect(remaining, "Wrong test set up: The Lote should be in stock").toBeGreaterThan(0);
  const row = getTableRowByTestId(tableMaterialLots, materialLot.id);
  const setMaterialDeletedAt = async (deletedAt: Date | null) => {
    await db.update(dbTableMaterial).set({ deletedAt }).where(eq(dbTableMaterial.id, material.id));
  };
  const deleteFromTable = async (button: Parameters<typeof openAndConfirmAlertDialog>[1]) =>
    openAndConfirmAlertDialog(page, button, DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
  const getMaterialDeleteButton = () =>
    getTableRowByTestId(page.getByTestId(TABLE_MATERIAL_TEST_ID), material.id).getByTestId(BUTTON_DELETE_TEST_ID);
  const expectReturnRejected = async (message: string) => {
    await expectRejectedToast(page, { code: "BAD_REQUEST", message, procedurePath: "materialLot.move" });
    await workflowCloseDialog(getMaterialMovementDialog(page, MaterialLotMovementMode.Return));
    await clearToasts(page);
  };

  await test.step("neither the Material nor its Materia prima is deleted while a Lote is in stock", async () => {
    await page.goto(`/maintenance?tab=${MaintenanceTab.Material}`);
    await deleteFromTable(getMaterialDeleteButton());
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: MATERIAL_NOT_DELETED_STOCK_MESSAGE,
      procedurePath: "material.delete",
    });
    expect((await db.query.dbTableMaterial.findFirst({ where: { id: material.id } }))?.deletedAt).toBeNull();

    await page.goto(`/maintenance?tab=${MaintenanceTab.RawMaterial}`);
    const rawMaterialRow = await findTableRowByText(page.getByTestId(TABLE_RAW_MATERIAL_TEST_ID), rawMaterial.name);
    await deleteFromTable(rawMaterialRow.getByTestId(BUTTON_DELETE_TEST_ID));
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: RAW_MATERIAL_NOT_DELETED_STOCK_MESSAGE,
      procedurePath: "rawMaterial.delete",
    });
    expect((await db.query.dbTableRawMaterial.findFirst({ where: { id: rawMaterial.id } }))?.deletedAt).toBeNull();
  });

  await test.step("a Material deleted meanwhile neither gets material back nor receives more", async () => {
    await workflowOpenMaterialLots(page, material.id);
    // Another admin can only delete the Material once its Lotes are used up
    await workflowMoveMaterial(page, row, { mode: MaterialLotMovementMode.Take, quantity: remaining });
    await expectSingleSuccessToast(page, MATERIAL_TAKEN_MESSAGE);
    await clearToasts(page);
    await workflowShowUsedUpMaterialLots(page);
    await holdRequestWhile({
      meanwhile: async () => setMaterialDeletedAt(new Date()),
      page,
      procedurePath: "materialLot.move",
      send: async () => {
        await workflowMoveMaterial(page, row, { mode: MaterialLotMovementMode.Return, quantity: 1 });
      },
    });
    await expectReturnRejected(INACTIVE_MATERIAL_DELETED_MESSAGE);

    await workflowSubmitMaterialLotForm(page, { receivedQuantity: 1, unit: materialLot.unit });
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: INACTIVE_MATERIAL_DELETED_MESSAGE,
      procedurePath: "materialLot.create",
      formData: true,
    });
    await workflowCloseDialog(dialogMaterialLotForm);
    await clearToasts(page);

    await workflowSubmitMaterialLotForm(page, { receivedQuantity: materialLot.receivedQuantity + 1 }, materialLot.id);
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: INACTIVE_MATERIAL_DELETED_MESSAGE,
      procedurePath: "materialLot.update",
      formData: true,
    });
    await workflowCloseDialog(dialogMaterialLotForm);
    await clearToasts(page);
    expect(await getNewDbMaterialLots(db)).toEqual([]);
    expect(await getDbMaterialLot(db, materialLot.id)).toEqual(materialLot);
  });

  await test.step("nor does one of a Materia prima deleted meanwhile, whose Lotes can still be edited", async () => {
    await setMaterialDeletedAt(null);
    // Another admin can only delete the Materia prima once the Lotes of its other Materiales are used up too
    for (const otherMaterialLot of mockMaterialLots) {
      const otherMaterial = mockMaterials.find(({ id }) => id === otherMaterialLot.materialId)!;
      const otherRemaining = getMockMaterialLotRemaining(otherMaterialLot);
      if (otherMaterial.id !== material.id && otherMaterial.rawMaterialId === rawMaterial.id && otherRemaining > 0) {
        await takeDbMaterialLotStock(db, otherMaterialLot.id, otherRemaining);
      }
    }
    await db.update(dbTableRawMaterial).set({ deletedAt: new Date() }).where(eq(dbTableRawMaterial.id, rawMaterial.id));
    await workflowMoveMaterial(page, row, { mode: MaterialLotMovementMode.Return, quantity: 1 });
    await expectReturnRejected(INACTIVE_RAW_MATERIAL_DELETED_MESSAGE);
    expect(await getDbMaterialLotRemaining(db, materialLot.id)).toBe(0);

    await workflowOpenMaterialLots(page, material.id);
    await assertInactiveMaterialWarning(
      page,
      dialogMaterialLots.getByRole("heading").first(),
      INACTIVE_RAW_MATERIAL_DELETED_MESSAGE,
    );
    await expect(dialogMaterialLots.getByTestId(BUTTON_CREATE_MATERIAL_LOT_TEST_ID)).toBeDisabled();
    await workflowShowUsedUpMaterialLots(page);
    await expect(getMaterialMovementButton(row, MaterialLotMovementMode.Return)).toBeDisabled();
    const editedHeat = "H-INACTIVE";
    await workflowSubmitMaterialLotForm(page, { heat: editedHeat }, materialLot.id);
    await expectSingleSuccessToast(page, MATERIAL_LOT_EDITED_MESSAGE);
    expect((await getDbMaterialLot(db, materialLot.id))?.heat).toBe(editedHeat);
  });

  await test.step("without stock the Material is deleted", async () => {
    await page.goto(`/maintenance?tab=${MaintenanceTab.Material}`);
    await deleteFromTable(getMaterialDeleteButton());
    await expectSingleSuccessToast(page, MATERIAL_DELETED_MESSAGE);
  });
});
