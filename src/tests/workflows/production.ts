import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { UserMode } from "@/contexts/app-context";
import type { TDatabase } from "@/db";
import { getClientById } from "@/db/functions/client";
import { getMachineById } from "@/db/functions/machine";
import {
  dbGetProductionOrderStatus,
  getProductionOrderById,
  getProductionOrderProducedQuantity,
} from "@/db/functions/production-order";
import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import { dbTableProductionOrder } from "@/db/schema";
import { PartTagSource } from "@/lib/part-tag";
import { getProductionOrderPendingQuantity, isProductionFinished } from "@/lib/production-order";
import {
  BUTTON_CONFIRM_NO_TAG_PRINTED_STOP_PRODUCTION_ORDER_TEST_ID,
  BUTTON_CONFIRM_STOP_PRODUCTION_ORDER_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_DIALOG_TRIGGER_STOP_PRODUCTION_ORDER_TEST_ID,
  BUTTON_LINK_PART_TEST_ID,
  BUTTON_MOVE_PRODUCTION_ORDER_TO_QUEUE_START_TEST_ID,
  BUTTON_PRINT_TAG_STOP_PRODUCTION_ORDER_TEST_ID,
  BUTTON_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  BUTTON_START_PRODUCTION_ORDER_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  COMBOBOX_ASSIGN_MACHINE_TEST_ID,
  CONTAINER_PRODUCTION_TEST_ID,
  DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  DIALOG_CONTENT_NO_TAG_PRINTED_STOP_PRODUCTION_ORDER_TEST_ID,
  DIALOG_CONTENT_STOP_PRODUCTION_ORDER_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  FORM_MACHINE_PRODUCTION_ORDER_TEST_ID,
  TABLE_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  TABLE_PRODUCTION_ORDER_TEST_ID,
  getInputFilterTestId,
} from "@/lib/test-ids";
import { PART_LABEL } from "@/messages/common";
import {
  MACHINE_ASSIGNED_MESSAGE,
  PRODUCTION_ORDER_ASSIGNED_MESSAGE,
  PRODUCTION_ORDER_CREATED_MESSAGE,
  PRODUCTION_ORDER_DELETED_MESSAGE,
  PRODUCTION_ORDER_RESTORED_MESSAGE,
  PRODUCTION_ORDER_STOPPED_MESSAGE,
  QUANTITY_TO_PRODUCE_LABEL,
  UNITS_PRODUCED_LABEL,
} from "@/messages/production-order";
import { ProductionOrderStatus } from "@/schemas/production-order";
import type { TTableProductionOrderState } from "@/schemas/production-order";
import { MOCK_INITIAL_DATE, mockProductionOrders } from "@/tests/mock-data";
import { expectAllDisabled } from "@/tests/utils/components";
import { openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { selectComboboxOption } from "@/tests/utils/components/combobox";
import { InputElementType, assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import { openPartPicker } from "@/tests/utils/components/picker";
import { getTableRowByTestId } from "@/tests/utils/components/table";
import { expectSingleSuccessOrErrorToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { getMachineProductionOrderQueue, getPartProductionsOfMachineAndPart } from "@/tests/utils/db-readers";
import { pickActiveMachine, setUserMode } from "@/tests/utils/fixtures";
import { holdRequestWhile } from "@/tests/utils/trpc";
import { expectTagPrintedByBrowser, getTagNamePrefix } from "@/tests/workflows/tag";
import type { BaseMachine } from "@/types/machine";
import type { BasePart } from "@/types/part";
import type { BaseProductionOrder } from "@/types/production-order";

export function getQueueActionButtons(tableMachineProductionOrderQueue: Locator) {
  return tableMachineProductionOrderQueue
    .getByTestId(BUTTON_START_PRODUCTION_ORDER_TEST_ID)
    .or(tableMachineProductionOrderQueue.getByTestId(BUTTON_MOVE_PRODUCTION_ORDER_TO_QUEUE_START_TEST_ID))
    .or(tableMachineProductionOrderQueue.getByTestId(BUTTON_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID));
}

export function getProductionLocators(page: Page) {
  const dialogContentStopProductionOrder = page.getByTestId(DIALOG_CONTENT_STOP_PRODUCTION_ORDER_TEST_ID);
  const dialogContentMachineProductionOrderQueue = page.getByTestId(
    DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  );
  return {
    dialogContentMachineProductionOrderQueue,
    dialogContentNoTagPrinted: page.getByTestId(DIALOG_CONTENT_NO_TAG_PRINTED_STOP_PRODUCTION_ORDER_TEST_ID),
    dialogContentStopProductionOrder,
    formMachineProductionOrder: page.getByTestId(FORM_MACHINE_PRODUCTION_ORDER_TEST_ID),
    inputProducedQuantity: getFormInputByLabel(
      dialogContentStopProductionOrder,
      UNITS_PRODUCED_LABEL,
      InputElementType.Number,
    ),
    tableMachineProductionOrderQueue: dialogContentMachineProductionOrderQueue.getByTestId(
      TABLE_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
    ),
  };
}

export async function getActiveProductionOrder(machine: BaseMachine): Promise<BaseProductionOrder> {
  const dbMachine = await getMachineById(machine.id);
  expect(dbMachine?.activeProductionOrderId).toEqual(expect.any(Number));
  const dbProductionOrder = await getProductionOrderById(dbMachine!.activeProductionOrderId!);
  expect(dbProductionOrder).toBeDefined();
  return dbProductionOrder!;
}

export async function getProductionOrderClientName(productionOrder: BaseProductionOrder) {
  if (productionOrder.sellOrderLineId === null) return "";
  const sellOrderLine = await getSellOrderLineById(productionOrder.sellOrderLineId);
  const sellOrder = await getSellOrderById(sellOrderLine!.sellOrderId);
  return (await getClientById(sellOrder!.clientId))!.name;
}

export async function getQueuedProductionOrderIds(machineId: number) {
  return (await getMachineProductionOrderQueue(machineId)).map((productionOrder) => productionOrder.id);
}

export async function assertPartLink(page: Page, partId: number | null) {
  const buttonLinkPart = page.getByTestId(BUTTON_LINK_PART_TEST_ID);
  if (partId === null) {
    await expect(buttonLinkPart).toBeDisabled();
    return;
  }
  await expect(buttonLinkPart).toBeEnabled();
  await expect(page.getByRole("link").filter({ has: buttonLinkPart })).toHaveAttribute("href", `/part/${partId}`);
}

export async function workflowOpenProduction(page: Page, machine: BaseMachine) {
  await setUserMode(page, UserMode.Machine);
  await page.goto("/production");
  await pickActiveMachine(page, machine);
  await assertFormLoaded(page.getByTestId(CONTAINER_PRODUCTION_TEST_ID));
}

export async function workflowOpenStopDialog(page: Page) {
  const { dialogContentStopProductionOrder, inputProducedQuantity } = getProductionLocators(page);
  const stopButton = page.getByTestId(BUTTON_DIALOG_TRIGGER_STOP_PRODUCTION_ORDER_TEST_ID);
  await stopButton.click();
  await expect(dialogContentStopProductionOrder).toBeVisible();
  await expect(inputProducedQuantity).toBeVisible();
}

export async function workflowFillProducedQuantity(page: Page, producedQuantity: number) {
  if (producedQuantity <= 0) {
    throw new Error("Wrong test set up: Produced quantity must be positive");
  }
  const { inputProducedQuantity } = getProductionLocators(page);
  await inputProducedQuantity.fill(String(producedQuantity));
  await expect(inputProducedQuantity).toHaveValue(String(producedQuantity));
}

export async function workflowConfirmStopWithoutTag(page: Page) {
  const { dialogContentNoTagPrinted } = getProductionLocators(page);
  await expect(dialogContentNoTagPrinted).toBeVisible();
  await dialogContentNoTagPrinted.getByTestId(BUTTON_CONFIRM_NO_TAG_PRINTED_STOP_PRODUCTION_ORDER_TEST_ID).click();
  await expect(dialogContentNoTagPrinted).toBeHidden();
}

export async function assertProductionOrderStopped(
  page: Page,
  {
    expectedStatus,
    machine,
    nextProductionOrderId,
    producedQuantity,
    producedQuantityBefore,
    productionOrder,
  }: {
    expectedStatus: ProductionOrderStatus;
    machine: BaseMachine;
    nextProductionOrderId?: number;
    producedQuantity: number;
    producedQuantityBefore: number;
    productionOrder: BaseProductionOrder;
  },
) {
  const {
    dialogContentMachineProductionOrderQueue,
    dialogContentStopProductionOrder,
    tableMachineProductionOrderQueue,
  } = getProductionLocators(page);
  await expect(dialogContentStopProductionOrder).toBeHidden();
  await expectSingleSuccessToast(page, PRODUCTION_ORDER_STOPPED_MESSAGE);

  const dbUpdatedProductionOrder = await getProductionOrderById(productionOrder.id);
  expect(dbUpdatedProductionOrder).toBeDefined();
  expect(await getProductionOrderProducedQuantity(dbUpdatedProductionOrder!.id)).toBe(
    producedQuantity + producedQuantityBefore,
  );
  expect(dbUpdatedProductionOrder!.totalProducedQuantity, "the trigger should add the stop to its total").toBe(
    producedQuantity + producedQuantityBefore,
  );

  expect((await getMachineById(machine.id))?.activeProductionOrderId).toBe(nextProductionOrderId ?? null);

  expect(await dbGetProductionOrderStatus(dbUpdatedProductionOrder!)).toBe(expectedStatus);

  // Only Pending and In production orders are kept in the queue
  const isQueued = !isProductionFinished(expectedStatus);
  if (isQueued) {
    expect(await getQueuedProductionOrderIds(machine.id)).toContain(productionOrder.id);
  } else {
    expect(await getQueuedProductionOrderIds(machine.id)).not.toContain(productionOrder.id);
  }
  if (nextProductionOrderId === undefined) {
    // Without an active production order the queue is opened to pick the next one
    await expect(dialogContentMachineProductionOrderQueue).toBeVisible();
    await expect(getTableRowByTestId(tableMachineProductionOrderQueue, productionOrder.id)).toBeAttached({
      attached: isQueued,
    });
    if (isQueued) {
      await expect(
        getTableRowByTestId(tableMachineProductionOrderQueue, productionOrder.id).getByTestId("pendingQuantity"),
      ).toHaveText(
        String(
          getProductionOrderPendingQuantity(productionOrder.quantity, producedQuantity + producedQuantityBefore) ?? "",
        ),
      );
    }
  } else {
    // The picked one starts with the stop, so there is nothing left to pick
    expect((await getMachineProductionOrderQueue(machine.id)).at(0)?.id).toBe(nextProductionOrderId);
    await assertPartLink(page, (await getProductionOrderById(nextProductionOrderId))!.partId);
    await expect(dialogContentMachineProductionOrderQueue).toBeHidden();
  }

  if (producedQuantity > 0) {
    const dbPartProduction = await getPartProductionsOfMachineAndPart({
      machineId: machine.id,
      partId: productionOrder.partId,
    });
    expect(dbPartProduction.length).toBeGreaterThan(0);
    expect(dbPartProduction[0].quantity).toBe(producedQuantity);
  }
}

export async function workflowStopActiveProductionOrder(
  page: Page,
  {
    expectedStatus,
    machine,
    producedQuantity,
  }: { expectedStatus: ProductionOrderStatus; machine: BaseMachine; producedQuantity: number },
) {
  const { dialogContentStopProductionOrder, inputProducedQuantity } = getProductionLocators(page);
  const productionOrder = await getActiveProductionOrder(machine);
  const producedQuantityBefore = await getProductionOrderProducedQuantity(productionOrder.id);

  await workflowOpenProduction(page, machine);
  await workflowOpenStopDialog(page);
  const confirmStopButton = dialogContentStopProductionOrder.getByTestId(BUTTON_CONFIRM_STOP_PRODUCTION_ORDER_TEST_ID);
  if (producedQuantity > 0) {
    await workflowFillProducedQuantity(page, producedQuantity);
    await confirmStopButton.click();
    await workflowConfirmStopWithoutTag(page);
  } else {
    await inputProducedQuantity.fill("0");
    await confirmStopButton.click();
  }

  await assertProductionOrderStopped(page, {
    expectedStatus,
    machine,
    producedQuantity,
    producedQuantityBefore,
    productionOrder,
  });
}

// A Máquina without an active Orden de producción is asked to start one of its queue
export async function workflowStartProductionOrderFromQueue(
  page: Page,
  machine: BaseMachine,
  productionOrderId: number,
) {
  const { dialogContentMachineProductionOrderQueue, tableMachineProductionOrderQueue } = getProductionLocators(page);
  await workflowOpenProduction(page, machine);
  expect((await getMachineById(machine.id))?.activeProductionOrderId).toBeNull();
  await assertPartLink(page, null);

  await expect(dialogContentMachineProductionOrderQueue).toBeVisible();
  await expect(tableMachineProductionOrderQueue).toBeVisible();

  const rowToStart = getTableRowByTestId(tableMachineProductionOrderQueue, productionOrderId);
  await expect(rowToStart).toBeVisible();

  await holdRequestWhile({
    page,
    procedurePath: "machine.updateActiveProductionOrder",
    send: async () => rowToStart.getByTestId(BUTTON_START_PRODUCTION_ORDER_TEST_ID).click(),
    // Until the server answers, no Orden de producción of the queue can be started or moved again
    meanwhile: async () => expectAllDisabled(getQueueActionButtons(tableMachineProductionOrderQueue)),
  });
  await expectSingleSuccessToast(page, PRODUCTION_ORDER_ASSIGNED_MESSAGE);

  expect((await getMachineById(machine.id))?.activeProductionOrderId).toBe(productionOrderId);
  // Starting a production order moves it to the top of the queue
  expect((await getMachineProductionOrderQueue(machine.id)).at(0)?.id).toBe(productionOrderId);

  const dbUpdatedProductionOrder = await getProductionOrderById(productionOrderId);
  expect(dbUpdatedProductionOrder).toBeDefined();
  expect(await dbGetProductionOrderStatus(dbUpdatedProductionOrder!)).toBe(ProductionOrderStatus.InProduction);
  await assertPartLink(page, dbUpdatedProductionOrder!.partId);
}

export async function workflowAssignMachineToProductionOrder(
  page: Page,
  productionOrderId: number,
  machine: BaseMachine,
  expectedErrorMessage?: string,
) {
  await setUserMode(page, UserMode.Admin);
  // Only these can be assigned, and filtering by them shows every one in a single page
  await gotoProductionOrdersWithStatuses(page, [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction]);

  const comboboxAssignMachine = getTableRowByTestId(
    page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID),
    productionOrderId,
  ).getByTestId(COMBOBOX_ASSIGN_MACHINE_TEST_ID);
  await selectComboboxOption(page, comboboxAssignMachine, machine.name);

  await expectSingleSuccessOrErrorToast(page, MACHINE_ASSIGNED_MESSAGE, expectedErrorMessage);
  const queuedIds = await getQueuedProductionOrderIds(machine.id);
  // A new Orden de producción goes to the bottom of the queue
  expect(queuedIds.indexOf(productionOrderId)).toBe(expectedErrorMessage === undefined ? queuedIds.length - 1 : -1);
}

// Assigns the Orden de producción to every Máquina and starts it in each one of them
export async function workflowRunProductionOrderOnMachines(
  page: Page,
  productionOrderId: number,
  machines: Array<BaseMachine>,
) {
  for (const machine of machines) {
    await workflowAssignMachineToProductionOrder(page, productionOrderId, machine);
    await workflowStartProductionOrderFromQueue(page, machine, productionOrderId);
  }
}

export async function gotoProductionOrdersWithStatuses(page: Page, statuses: Array<ProductionOrderStatus>) {
  const state: TTableProductionOrderState = {
    filters: [{ id: "statuses", value: statuses }],
    pagination: { pageSize: mockProductionOrders.length },
  };
  await page.goto(
    `/production-order?${new URLSearchParams({ [TABLE_PRODUCTION_ORDER_TEST_ID]: JSON.stringify(state) })}`,
  );
}

// The table has to be opened already, as the test decides which Órdenes de producción it lists
export async function workflowDeleteProductionOrder(page: Page, productionOrderId: number) {
  const rowProductionOrder = getTableRowByTestId(page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID), productionOrderId);
  await openAndConfirmAlertDialog(
    page,
    rowProductionOrder.getByTestId(BUTTON_DELETE_TEST_ID),
    DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  );
  await expectSingleSuccessToast(page, PRODUCTION_ORDER_DELETED_MESSAGE);
  // The table only lists the pending Órdenes de producción and the ones in production
  await expect(rowProductionOrder).not.toBeVisible();
  expect((await getProductionOrderById(productionOrderId))?.deletedAt).toBeInstanceOf(Date);
}

export async function workflowRestoreProductionOrder(page: Page, productionOrderId: number) {
  const rowProductionOrder = getTableRowByTestId(page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID), productionOrderId);
  await gotoProductionOrdersWithStatuses(page, [ProductionOrderStatus.Deleted]);
  await openAndConfirmAlertDialog(
    page,
    rowProductionOrder.getByTestId(BUTTON_RESTORE_TEST_ID),
    DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  );
  await expectSingleSuccessToast(page, PRODUCTION_ORDER_RESTORED_MESSAGE);
  await expect(rowProductionOrder).not.toBeVisible();
  expect((await getProductionOrderById(productionOrderId))?.deletedAt).toBeNull();
}

// The part is only picked when the Orden de producción is made by hand or its line has no part
export async function workflowCreateProductionOrder(
  page: Page,
  { sellOrderLineId, part, quantity = 1 }: { sellOrderLineId?: number; part?: BasePart; quantity?: number | null },
  expectedErrorMessage?: string,
) {
  await setUserMode(page, UserMode.Admin);
  await page.goto(
    sellOrderLineId === undefined
      ? "/create-production-order"
      : `/create-production-order?sellOrderLineId=${sellOrderLineId}`,
  );
  await assertFormLoaded(page);
  if (sellOrderLineId !== undefined && part === undefined) {
    // The part of the line syncs after the line and resets the form, which would clear what is filled in before
    await expect(page.locator('a[href^="/part/"]').first()).toBeVisible();
  }
  if (part !== undefined) {
    const { dialogPickerPartContent, tablePickerPart } = await openPartPicker(
      page,
      getFormInputByLabel(page, PART_LABEL, InputElementType.Picker),
    );
    await tablePickerPart.getByTestId(getInputFilterTestId("description")).fill(part.description);
    await getTableRowByTestId(tablePickerPart, part.id).getByTestId(BUTTON_SUCCESS_TEST_ID).click();
    await expect(dialogPickerPartContent).not.toBeVisible();
  }
  const inputQuantity = getFormInputByLabel(page, QUANTITY_TO_PRODUCE_LABEL, InputElementType.Number);
  await (quantity === null ? inputQuantity.clear() : inputQuantity.fill(String(quantity)));
  await page.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
  await expectSingleSuccessOrErrorToast(page, PRODUCTION_ORDER_CREATED_MESSAGE, expectedErrorMessage);
  if (expectedErrorMessage === undefined) {
    await expect(page).toHaveURL(/\/production-order\/\d+$/);
  } else {
    await expect(page).toHaveURL(/\/create-production-order/);
  }
}

// The stop dialog has to be open with the produced quantity filled in. Without Impresoras for tags, the browser prints it
export async function workflowPrintStopProductionOrderTag(page: Page, productionOrderId: number) {
  const { dialogContentStopProductionOrder } = getProductionLocators(page);
  const tagNamePrefix = getTagNamePrefix(PartTagSource.ProductionOrder, productionOrderId);
  const printTagButton = dialogContentStopProductionOrder.getByTestId(BUTTON_PRINT_TAG_STOP_PRODUCTION_ORDER_TEST_ID);
  await expect(printTagButton).toBeEnabled();
  return expectTagPrintedByBrowser(page, printTagButton, tagNamePrefix);
}

// Lines with several live Órdenes de producción can not be reached from the UI, so they are seeded
export async function insertProductionOrdersOfSellOrderLine(
  db: TDatabase,
  { sellOrderLineId, partId }: { sellOrderLineId: number; partId: number },
  productionOrders: Array<{ quantity: number | null; deleted?: boolean }>,
) {
  return db
    .insert(dbTableProductionOrder)
    .values(
      productionOrders.map(({ quantity, deleted }) => ({
        createdAt: MOCK_INITIAL_DATE,
        deletedAt: deleted === true ? MOCK_INITIAL_DATE : null,
        partId,
        quantity,
        sellOrderLineId,
      })),
    )
    .returning({ id: dbTableProductionOrder.id, quantity: dbTableProductionOrder.quantity });
}
