import { expect } from "@playwright/test";

import { dbTableMaterialLot } from "@/db/schema";
import { COMBOBOX_MIN_FILTERABLE_ITEMS } from "@/lib/combobox";
import { DIGIT_PAD_MIN_WIDTH_PX, KeyboardMode, ON_SCREEN_KEYBOARD_HEIGHTS_PX } from "@/lib/on-screen-keyboard";
import {
  COMBOBOX_INPUT_FILTER_TEST_ID,
  COMBOBOX_LIST_TEST_ID,
  CONTAINER_PRODUCTION_TEST_ID,
  FORM_MACHINE_PRODUCTION_ORDER_TEST_ID,
  ON_SCREEN_KEYBOARD_TEST_ID,
} from "@/lib/test-ids";
import { BACKSPACE_LABEL, NOTES_LABEL, QUANTITY_LABEL, SHIFT_LABEL } from "@/messages/common";
import { PRODUCTION_ORDER_EDITED_MESSAGE } from "@/messages/production-order";
import { mockMachines, mockProductionOrders } from "@/tests/mock-data";
import { openCombobox } from "@/tests/utils/components/combobox";
import { InputElementType, getFormInputByLabel } from "@/tests/utils/components/form";
import { expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { TestAnnotations, test } from "@/tests/utils/fixtures";
import {
  getFieldLabelTooltip,
  getMaterialMovementLotCombobox,
  getMockPartMaterialIds,
  getMockPickableMaterialLots,
  getPartMaterial,
  workflowOpenMaterialMovement,
} from "@/tests/workflows/material-lot";
import { getProductionLocators, workflowOpenProduction, workflowOpenStopDialog } from "@/tests/workflows/production";
import { MaterialLotMovementMode } from "@/types/material-lot";

test(
  "a Máquina types with the on-screen keyboard, also inside dialogs and their popups",
  { annotation: TestAnnotations.UserModeMachine },
  async ({ db, page }) => {
    const [machine, materialId] = mockMachines
      .flatMap((mockMachine) => {
        const productionOrder = mockProductionOrders.find(({ id }) => id === mockMachine.activeProductionOrderId);
        return productionOrder === undefined
          ? []
          : getMockPartMaterialIds(productionOrder.partId)
              .filter((id) => getMockPickableMaterialLots(id).length > 0)
              .map((id) => [mockMachine, id] as const);
      })
      .at(0)!;
    const keyboard = page.getByTestId(ON_SCREEN_KEYBOARD_TEST_ID);
    const press = async (...keys: Array<string>) => {
      for (const key of keys) {
        await keyboard.getByRole("button", { exact: true, name: key }).click();
      }
    };
    // Enough Lotes for their combobox to have a filter to type in
    const { id: _id, ...materialLot } = getMockPickableMaterialLots(materialId)[0];
    await db
      .insert(dbTableMaterialLot)
      .values(Array.from({ length: COMBOBOX_MIN_FILTERABLE_ITEMS }, () => materialLot));
    await workflowOpenProduction(page, machine);
    await expect(keyboard).toBeHidden();

    await test.step("a text field gets the letters and symbols", async () => {
      const inputNotes = getFormInputByLabel(
        page.getByTestId(FORM_MACHINE_PRODUCTION_ORDER_TEST_ID),
        NOTES_LABEL,
        InputElementType.Textarea,
      );
      await inputNotes.clear();
      await expect(keyboard).toHaveAttribute("data-mode", KeyboardMode.Text);
      // Inside <body>, a press would count as outside of an open dialog or popup and close it
      await expect(page.locator("body").getByTestId(ON_SCREEN_KEYBOARD_TEST_ID)).toHaveCount(0);
      await press(SHIFT_LABEL, "Q", SHIFT_LABEL, "w", "Ø", "(", "5", ")", "x", BACKSPACE_LABEL);
      await expect(inputNotes).toHaveValue("QwØ(5)");

      const viewport = page.viewportSize()!;
      await expect(keyboard).toHaveAttribute("data-digit-pad", "true");
      await page.setViewportSize({ ...viewport, width: DIGIT_PAD_MIN_WIDTH_PX - 1 });
      await expect(keyboard).toHaveAttribute("data-digit-pad", "false");
      await page.setViewportSize(viewport);
      await inputNotes.blur();
      await expectSingleSuccessToast(page, PRODUCTION_ORDER_EDITED_MESSAGE);
    });

    await test.step("a number field of a dialog gets only numbers", async () => {
      const { dialogContentStopProductionOrder, inputProducedQuantity } = getProductionLocators(page);
      await workflowOpenStopDialog(page);
      const viewport = page.viewportSize()!;
      // Too short for the whole dialog above the keyboard, so it has to scroll to the field
      await page.setViewportSize({ ...viewport, height: ON_SCREEN_KEYBOARD_HEIGHTS_PX[KeyboardMode.Numeric] + 200 });
      await inputProducedQuantity.click();
      await expect(keyboard).toHaveAttribute("data-mode", KeyboardMode.Numeric);
      await expect(inputProducedQuantity).toBeInViewport({ ratio: 0.9 });
      await page.setViewportSize(viewport);
      await press("1", "2", "3", BACKSPACE_LABEL);
      await expect(inputProducedQuantity).toHaveValue("12");
      await expect(dialogContentStopProductionOrder).toBeVisible();
      await dialogContentStopProductionOrder.getByRole("heading").click();
      await expect(keyboard).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(dialogContentStopProductionOrder).toBeHidden();
    });

    await test.step("a popup inside a dialog stays open while typing", async () => {
      const material = getPartMaterial(page.getByTestId(CONTAINER_PRODUCTION_TEST_ID), materialId);
      const dialog = await workflowOpenMaterialMovement(page, material, MaterialLotMovementMode.Take);
      await openCombobox(getMaterialMovementLotCombobox(dialog));
      const inputFilter = page.getByTestId(COMBOBOX_INPUT_FILTER_TEST_ID);
      await inputFilter.click();
      await press("z", "z");
      await expect(inputFilter).toHaveValue("zz");
      await expect(dialog).toBeVisible();

      await press(BACKSPACE_LABEL, BACKSPACE_LABEL);
      await page.getByTestId(COMBOBOX_LIST_TEST_ID).getByRole("option").first().click();
      // The app moves the focus past the combobox, to a button
      await expect(getFieldLabelTooltip(dialog, QUANTITY_LABEL)).toBeFocused();
      await expect(keyboard).toBeHidden();
    });
  },
);
