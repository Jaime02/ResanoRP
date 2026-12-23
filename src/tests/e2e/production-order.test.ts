import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { and, eq, gt } from "drizzle-orm";

import { UserMode } from "@/contexts/app-context";
import { getMachineById } from "@/db/functions/machine";
import { getPartById } from "@/db/functions/part";
import { getProductionOrderById, dbGetProductionOrderStatus } from "@/db/functions/production-order";
import {
  dbTableMachine,
  dbTableMachineProductionOrderQueue,
  dbTablePart,
  dbTableProductionOrder,
  dbTableSellOrder,
  dbTableSellOrderLine,
} from "@/db/schema";
import { formatPartDimension } from "@/lib/formatters";
import { DEFAULT_PDF_SCALE } from "@/lib/pdf";
import {
  PRODUCTION_ORDER_STATUSES,
  getProductionOrderPendingQuantity,
  getProductionOrderStatusDisplay,
} from "@/lib/production-order";
import {
  BADGE_PRODUCTION_ORDER_DELETED_TEST_ID,
  BUTTON_CLEAR_FILTERS_TEST_ID,
  BUTTON_COPY_TEST_ID,
  BUTTON_CREATE_PRODUCTION_ORDER_TEST_ID,
  BUTTON_DELETE_TEST_ID,
  BUTTON_EDIT_TEST_ID,
  BUTTON_EXPANDER_TEST_ID,
  BUTTON_NEXT_FILE_TEST_ID,
  BUTTON_PREVIOUS_FILE_TEST_ID,
  BUTTON_PRODUCTION_ORDER_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  BUTTON_START_PRODUCTION_ORDER_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  BUTTON_SUCCESS_TEST_ID,
  BUTTON_TRIGGER_TEST_ID,
  BUTTON_UNASSIGN_MACHINE_TEST_ID,
  CHECKBOX_COMPATIBLE_MACHINES_TEST_ID,
  COMBOBOX_ASSIGN_MACHINE_TEST_ID,
  COMBOBOX_FILTER_MACHINE_TEST_ID,
  COMBOBOX_FILTER_MATERIAL_RAW_MATERIAL_TEST_ID,
  COMBOBOX_FILTER_MATERIAL_SHAPE_TEST_ID,
  COMBOBOX_LIST_TEST_ID,
  DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  FORM_PRODUCTION_ORDER_URGENT_TEST_ID,
  INPUT_FILTER_MATERIAL_WIDTH_TEST_ID,
  PDF_VIEWER_TEST_ID,
  POPOVER_PART_MATERIAL_FILTERS_TEST_ID,
  POPOVER_TRIGGER_TEST_ID,
  TABLE_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  TABLE_PRODUCTION_ORDER_TEST_ID,
  TABLE_SELL_ORDER_LINE_TEST_ID,
  getButtonClearFilterTestId,
  getCardBlueprintTestId,
  getCheckboxFilterTestId,
  getDivAssignedMachineTestId,
  getInputFilterTestId,
  getPopupEnumFilterTestId,
} from "@/lib/test-ids";
import { translatedEnums } from "@/lib/translations";
import { BLUEPRINTS_EMPTY_MESSAGE } from "@/messages/blueprint";
import {
  DESCRIPTION_LABEL,
  STATUS_PENDING_LABEL,
  PART_LABEL,
  POSITIVE_QUANTITY_MESSAGE,
  NEXT_PAGE_LABEL,
  NOTES_LABEL,
} from "@/messages/common";
import { PART_NOTES_LABEL } from "@/messages/part";
import {
  ACTIVE_PRODUCTION_ORDER_NOT_REMOVED_FROM_QUEUE_MESSAGE,
  ASSIGNED_MACHINE_LABEL,
  UNASSIGN_MACHINE_LABEL,
  PRODUCTION_ORDER_ASSIGNED_MESSAGE,
  PRODUCTION_ORDERS_LABEL,
  PRODUCTION_ORDER_NOT_ASSIGNABLE_MESSAGE,
  QUANTITY_TO_PRODUCE_LABEL,
  SELL_ORDER_LINE_NOT_OF_PART_MESSAGE,
  getAssignToMachineLabel,
  MACHINE_ASSIGNED_MESSAGE,
  MACHINE_UNASSIGNED_MESSAGE,
  PRODUCTION_ORDER_CREATED_MESSAGE,
  PRODUCTION_ORDER_EDITED_MESSAGE,
  UNITS_PRODUCED_LABEL,
  UNITS_TO_PRODUCE_LABEL,
} from "@/messages/production-order";
import { ProductionOrderStatus } from "@/schemas/production-order";
import type { TProductionOrderFilters, TTableProductionOrderState } from "@/schemas/production-order";
import {
  MOCK_INITIAL_DATE,
  mockBlueprints,
  mockMachineProductionOrderQueues,
  mockMachines,
  mockMaterials,
  mockPartMaterials,
  mockPartProduction,
  mockPartReferences,
  mockParts,
  mockProductionOrders,
  mockRawMaterials,
  mockSellOrderLines,
  mockShapes,
} from "@/tests/mock-data";
import { expectAllDisabled } from "@/tests/utils/components";
import { openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import {
  assertComboboxOptionsCount,
  assertComboboxValue,
  clickInComboboxOption,
  closeCombobox,
  getClearComboboxButton,
  openCombobox,
  selectComboboxOption,
} from "@/tests/utils/components/combobox";
import {
  InputElementType,
  assertFormLoaded,
  getFormInputByLabel,
  getInvalidFields,
} from "@/tests/utils/components/form";
import { openPartPicker } from "@/tests/utils/components/picker";
import { openPopover } from "@/tests/utils/components/popover";
import {
  assertTableRowCount,
  getTableNoDataRow,
  getTableRowByTestId,
  getTableRows,
  getTableSubrowById,
  getElementCenter,
} from "@/tests/utils/components/table";
import { expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { countBlockedTransactions } from "@/tests/utils/db";
import {
  getMachineProductionOrderQueue,
  getProductionOrderAssignedMachines,
  getProductionOrders,
} from "@/tests/utils/db-readers";
import {
  expectRejectedMutation,
  type TErrorCode,
  expectRejectedToast,
  holdRequestAndExpectRejection,
} from "@/tests/utils/errors-log";
import { inAnotherTab, setUserMode, test, TestAnnotations } from "@/tests/utils/fixtures";
import {
  getMockStartedProductionOrdersWithoutQuantity,
  getMockSellOrderById,
  getMockSellOrderLineById,
  getMockUnstartedProductionOrdersWithoutQuantity,
  getProductionOrdersByStatuses,
} from "@/tests/utils/mock-data-utils";
import { holdRequestWhile } from "@/tests/utils/trpc";
import {
  getProductionLocators,
  getQueuedProductionOrderIds,
  gotoProductionOrdersWithStatuses,
  workflowAssignMachineToProductionOrder,
  workflowCreateProductionOrder,
  workflowOpenProduction,
  workflowRestoreProductionOrder,
  workflowDeleteProductionOrder,
  workflowRunProductionOrderOnMachines,
  workflowStopActiveProductionOrder,
} from "@/tests/workflows/production";
import { workflowExpectStatusLegend } from "@/tests/workflows/status-legend";
import { workflowPinch } from "@/tests/workflows/touch";
import { DEFAULT_PAGINATION } from "@/types";
import type { BaseMachine } from "@/types/machine";
import type { BasePart } from "@/types/part";
import type { BaseProductionOrder } from "@/types/production-order";
import type { BaseSellOrderLine } from "@/types/sell-order-line";

let tableProductionOrders: Locator;

test.beforeEach(({ page }) => {
  tableProductionOrders = page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID);
});

test("assign, unassign and filter the machines of the production orders", async ({ db, page, openPage }) => {
  await test.step("filter production orders by machine", async () => {
    const machineWithActiveProductionOrder = mockMachines.find((machine) => machine.activeProductionOrderId !== null)!;
    const machineWithoutProductionOrders = mockMachines.find(
      (machine) => !mockMachineProductionOrderQueues.some((queue) => queue.machineId === machine.id),
    )!;
    // The filter matches every Orden de producción in the queue of the Máquina, not only the active one
    const machineProductionOrders = await getProductionOrdersByStatuses(
      [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction],
      { filters: [{ id: "assignedMachineId", value: machineWithActiveProductionOrder.id }] },
    );

    await page.goto("/production-order");
    await expect(getTableRows(tableProductionOrders).first()).toBeVisible();

    const comboboxMachineFilter = tableProductionOrders.getByTestId(COMBOBOX_FILTER_MACHINE_TEST_ID);
    await selectComboboxOption(page, comboboxMachineFilter, machineWithActiveProductionOrder.name);

    await assertTableRowCount(tableProductionOrders, machineProductionOrders.length);
    for (const productionOrder of machineProductionOrders) {
      await expect(getTableRowByTestId(tableProductionOrders, productionOrder.id)).toBeVisible();
    }
    await expect(
      getTableRowByTestId(tableProductionOrders, machineWithActiveProductionOrder.activeProductionOrderId!),
    ).toBeVisible();

    await selectComboboxOption(page, comboboxMachineFilter, machineWithoutProductionOrders.name);
    await expect(getTableNoDataRow(tableProductionOrders)).toBeVisible();

    await getClearComboboxButton(comboboxMachineFilter).click();
    await expect(getTableNoDataRow(tableProductionOrders)).not.toBeVisible();
    await expect(page).toHaveURL("/production-order");
  });

  await test.step("assign a pending production order to a machine", async () => {
    await setUserMode(page, UserMode.User);
    const pendingUnassignedProductionOrders = await getProductionOrdersByStatuses([ProductionOrderStatus.Pending]);
    expect(pendingUnassignedProductionOrders.length).toBeGreaterThan(0);

    await page.goto("/production-order");

    await expect(tableProductionOrders).toBeVisible();

    for (const productionOrder of pendingUnassignedProductionOrders) {
      const tableRow = getTableRowByTestId(tableProductionOrders, productionOrder.id);
      await expect(tableRow).toBeVisible();
    }

    const productionOrderToAssign = pendingUnassignedProductionOrders[0];

    const tableRowToAssign = getTableRowByTestId(tableProductionOrders, productionOrderToAssign.id);
    await expect(tableRowToAssign).toBeVisible();

    const previouslyAssignedMachines = await getProductionOrderAssignedMachines(productionOrderToAssign.id);
    for (const machine of previouslyAssignedMachines) {
      await expect(tableRowToAssign.getByTestId(getDivAssignedMachineTestId(machine.id))).toBeVisible();
    }
    const assignedMachine = mockMachines.find((m) => !previouslyAssignedMachines.some((pm) => pm.id === m.id));
    expect(assignedMachine).toBeDefined();

    const previousMachineProductionOrderQueue = await getMachineProductionOrderQueue(assignedMachine!.id);
    expect(previousMachineProductionOrderQueue.some((po) => po.id === productionOrderToAssign.id)).toBe(false);

    const comboboxAssignMachine = tableRowToAssign.getByTestId(COMBOBOX_ASSIGN_MACHINE_TEST_ID);
    await holdRequestWhile({
      page,
      procedurePath: "machineProductionOrderQueue.create",
      send: async () => selectComboboxOption(page, comboboxAssignMachine, assignedMachine!.name),
      // Until the server answers, the Máquina cannot be assigned again nor another one changed
      meanwhile: async () =>
        expectAllDisabled(
          comboboxAssignMachine
            .getByTestId(BUTTON_TRIGGER_TEST_ID)
            .or(tableRowToAssign.getByTestId(BUTTON_UNASSIGN_MACHINE_TEST_ID)),
        ),
    });

    await expectSingleSuccessToast(page, MACHINE_ASSIGNED_MESSAGE);

    const updatedAssignedMachines = await getProductionOrderAssignedMachines(productionOrderToAssign.id);
    expect(updatedAssignedMachines.length).toBe(previouslyAssignedMachines.length + 1);
    expect(updatedAssignedMachines.some((m) => m.id === assignedMachine!.id)).toBe(true);

    const updatedMachineProductionOrderQueue = await getMachineProductionOrderQueue(assignedMachine!.id);
    expect(updatedMachineProductionOrderQueue.length).toBe(previousMachineProductionOrderQueue.length + 1);
    expect(updatedMachineProductionOrderQueue.some((po) => po.id === productionOrderToAssign.id)).toBe(true);
  });

  await test.step("unassign a machine from a production order", async () => {
    let selectedMachine: BaseMachine | undefined;
    let selectedMachineProductionOrders: Array<BaseProductionOrder> = [];

    for (const machine of mockMachines) {
      const productionOrdersWithAssignedMachines = await getMachineProductionOrderQueue(machine.id);
      if (!productionOrdersWithAssignedMachines.some((po) => po.id !== machine.activeProductionOrderId)) {
        continue;
      }
      selectedMachine = machine;
      selectedMachineProductionOrders = productionOrdersWithAssignedMachines;
      break;
    }

    expect(selectedMachine).toBeDefined();

    const productionOrderToUnassign = selectedMachineProductionOrders.find(
      (po) => po.id !== selectedMachine!.activeProductionOrderId,
    );
    expect(productionOrderToUnassign).toBeDefined();

    expect(
      [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction].includes(
        await dbGetProductionOrderStatus(productionOrderToUnassign!),
      ),
    ).toBe(true);

    await page.goto("/production-order");
    await expect(tableProductionOrders).toBeVisible();

    const tableRowToUnassign = getTableRowByTestId(tableProductionOrders, productionOrderToUnassign!.id);
    await expect(tableRowToUnassign).toBeVisible();

    const divAssignedMachine = tableRowToUnassign.getByTestId(getDivAssignedMachineTestId(selectedMachine!.id));
    await expect(divAssignedMachine).toBeVisible();

    const buttonUnassignMachine = divAssignedMachine.getByTestId(BUTTON_UNASSIGN_MACHINE_TEST_ID);
    await holdRequestWhile({
      page,
      procedurePath: "machineProductionOrderQueue.delete",
      send: async () => buttonUnassignMachine.click(),
      meanwhile: async () =>
        expectAllDisabled(
          tableRowToUnassign
            .getByTestId(BUTTON_UNASSIGN_MACHINE_TEST_ID)
            .or(tableRowToUnassign.getByTestId(COMBOBOX_ASSIGN_MACHINE_TEST_ID).getByTestId(BUTTON_TRIGGER_TEST_ID)),
        ),
    });

    await expectSingleSuccessToast(page, MACHINE_UNASSIGNED_MESSAGE);

    const updatedAssignedMachines = await getProductionOrderAssignedMachines(productionOrderToUnassign!.id);
    expect(updatedAssignedMachines.some((m) => m.id === selectedMachine!.id)).toBe(false);

    const updatedMachineProductionOrderQueue = await getMachineProductionOrderQueue(selectedMachine!.id);
    expect(updatedMachineProductionOrderQueue.some((po) => po.id === productionOrderToUnassign!.id)).toBe(false);

    await expect(divAssignedMachine).toBeHidden();

    expect(await dbGetProductionOrderStatus(productionOrderToUnassign!)).toBe(ProductionOrderStatus.Pending);
  });

  await test.step("the production order a machine is working on cannot be unassigned", async () => {
    await setUserMode(page, UserMode.Admin);
    const machine = mockMachines.find((mockMachine) => mockMachine.activeProductionOrderId !== null)!;
    const activeProductionOrderId = machine.activeProductionOrderId!;

    await page.goto("/production-order");
    const rowProductionOrder = getTableRowByTestId(tableProductionOrders, activeProductionOrderId);
    const divAssignedMachine = rowProductionOrder.getByTestId(getDivAssignedMachineTestId(machine.id));
    await expect(divAssignedMachine).toBeVisible();
    await expect(divAssignedMachine.getByTestId(BUTTON_UNASSIGN_MACHINE_TEST_ID)).toHaveCount(0);
  });

  await test.step("nor by a screen that has not seen the machine start it yet", async () => {
    const machine = mockMachines.find(
      (mockMachine) =>
        mockMachine.activeProductionOrderId === null &&
        mockMachineProductionOrderQueues.some((queue) => queue.machineId === mockMachine.id),
    )!;
    expect(machine, "Wrong test set up: a machine should have a queue and no active production order").toBeDefined();
    const { productionOrderId } = mockMachineProductionOrderQueues.find((queue) => queue.machineId === machine.id)!;

    const machinePage = await openPage({ userMode: UserMode.Machine });
    await workflowOpenProduction(machinePage, machine);
    const buttonStart = getTableRowByTestId(
      getProductionLocators(machinePage).tableMachineProductionOrderQueue,
      productionOrderId,
    ).getByTestId(BUTTON_START_PRODUCTION_ORDER_TEST_ID);
    await expect(buttonStart).toBeEnabled();

    await setUserMode(page, UserMode.Admin);
    await gotoProductionOrdersWithStatuses(page, [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction]);
    const buttonUnassignMachine = getTableRowByTestId(tableProductionOrders, productionOrderId)
      .getByTestId(getDivAssignedMachineTestId(machine.id))
      .getByTestId(BUTTON_UNASSIGN_MACHINE_TEST_ID);
    await expect(buttonUnassignMachine).toBeEnabled();

    // Holding the queue entry until both requests wait makes the start take it first while the unassignment reads the
    // Máquina before the start is committed, which is how a screen that has not seen the start yet races it
    await db.transaction(async (tx) => {
      await tx
        .select()
        .from(dbTableMachineProductionOrderQueue)
        .where(
          and(
            eq(dbTableMachineProductionOrderQueue.machineId, machine.id),
            eq(dbTableMachineProductionOrderQueue.productionOrderId, productionOrderId),
          ),
        )
        .for("update");
      await buttonStart.click();
      await expect.poll(async () => countBlockedTransactions(db)).toBe(1);
      await buttonUnassignMachine.click();
      await expect.poll(async () => countBlockedTransactions(db)).toBe(2);
    });

    await expectSingleSuccessToast(machinePage, PRODUCTION_ORDER_ASSIGNED_MESSAGE);
    await expectRejectedToast(page, {
      code: "BAD_REQUEST",
      message: ACTIVE_PRODUCTION_ORDER_NOT_REMOVED_FROM_QUEUE_MESSAGE(machine.name, productionOrderId),
      procedurePath: "machineProductionOrderQueue.delete",
    });
    expect((await getMachineById(machine.id))?.activeProductionOrderId).toBe(productionOrderId);
    expect(await getQueuedProductionOrderIds(machine.id)).toContain(productionOrderId);
  });
});

test("clear the default status filter of the production orders", async ({ page }) => {
  const defaultProductionOrders = await getProductionOrdersByStatuses([
    ProductionOrderStatus.Pending,
    ProductionOrderStatus.InProduction,
  ]);
  const allProductionOrders = await getProductionOrders();
  expect(allProductionOrders.length, "Some Órdenes de producción should be hidden by default").toBeGreaterThan(
    defaultProductionOrders.length,
  );

  await page.goto("/production-order");
  await assertTableRowCount(tableProductionOrders, defaultProductionOrders.length);

  await tableProductionOrders.getByTestId(getButtonClearFilterTestId("statuses")).click();
  await assertTableRowCount(tableProductionOrders, allProductionOrders.length);
  // Without a status filter the list is paginated
  await expect(getTableRows(tableProductionOrders)).toHaveCount(DEFAULT_PAGINATION.pageSize!);
  await expect(page.getByRole("button", { name: NEXT_PAGE_LABEL })).toBeEnabled();
  await expect(tableProductionOrders.getByTestId(getButtonClearFilterTestId("statuses"))).not.toBeVisible();

  await page.reload();
  await assertTableRowCount(tableProductionOrders, allProductionOrders.length);

  // Setting and clearing another filter must not bring the default status filter back
  const machine = mockMachines.find((mockMachine) => mockMachine.activeProductionOrderId !== null)!;
  const comboboxMachineFilter = tableProductionOrders.getByTestId(COMBOBOX_FILTER_MACHINE_TEST_ID);
  await selectComboboxOption(page, comboboxMachineFilter, machine.name);
  await assertTableRowCount(
    tableProductionOrders,
    (await getProductionOrders({ filters: [{ id: "assignedMachineId", value: machine.id }] })).length,
  );
  await getClearComboboxButton(comboboxMachineFilter).click();
  await assertTableRowCount(tableProductionOrders, allProductionOrders.length);

  // So is a list that includes the completed ones
  const completedProductionOrders = await getProductionOrdersByStatuses([ProductionOrderStatus.Completed]);
  await page.goto(
    `/production-order?${new URLSearchParams({
      [TABLE_PRODUCTION_ORDER_TEST_ID]: JSON.stringify({
        filters: [{ id: "statuses", value: [ProductionOrderStatus.Completed] }],
      }),
    })}`,
  );
  await assertTableRowCount(tableProductionOrders, completedProductionOrders.length);
  await expect(getTableRows(tableProductionOrders)).toHaveCount(
    Math.min(DEFAULT_PAGINATION.pageSize!, completedProductionOrders.length),
  );

  await workflowExpectStatusLegend(
    page,
    tableProductionOrders,
    PRODUCTION_ORDER_STATUSES,
    getProductionOrderStatusDisplay,
  );
});

test("filter production orders by unchecking and checking statuses", async ({ page }) => {
  const defaultStatuses = [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction];
  const countByStatuses = async (statuses: Array<ProductionOrderStatus>) =>
    (await getProductionOrdersByStatuses(statuses)).length;
  const allProductionOrdersCount = (await getProductionOrders()).length;
  let nonDefaultStatus: ProductionOrderStatus | undefined;
  for (const status of Object.values(ProductionOrderStatus)) {
    if (!defaultStatuses.includes(status) && (await countByStatuses([status])) > 0) {
      nonDefaultStatus = status;
      break;
    }
  }
  expect(nonDefaultStatus, "Some Orden de producción should have a status hidden by default").toBeDefined();

  const popupStatusFilter = tableProductionOrders.getByTestId(getPopupEnumFilterTestId("statuses"));
  const buttonClearStatuses = popupStatusFilter.getByTestId(getButtonClearFilterTestId("statuses"));
  const getCheckboxStatus = (status: ProductionOrderStatus) =>
    page.getByTestId(getCheckboxFilterTestId("statuses", status));
  const toggleStatus = async (status: ProductionOrderStatus) => {
    await openPopover(popupStatusFilter.getByTestId(POPOVER_TRIGGER_TEST_ID));
    await getCheckboxStatus(status).click();
  };

  await page.goto("/production-order");
  await assertTableRowCount(tableProductionOrders, await countByStatuses(defaultStatuses));
  await popupStatusFilter.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
  for (const status of Object.values(ProductionOrderStatus)) {
    if (defaultStatuses.includes(status)) {
      await expect(getCheckboxStatus(status)).toBeChecked();
    } else {
      await expect(getCheckboxStatus(status)).not.toBeChecked();
    }
  }

  await toggleStatus(ProductionOrderStatus.InProduction);
  await assertTableRowCount(tableProductionOrders, await countByStatuses([ProductionOrderStatus.Pending]));
  await expect(buttonClearStatuses).toBeVisible();

  // Unchecking every status shows every Orden de producción, like clearing the filter
  await toggleStatus(ProductionOrderStatus.Pending);
  await assertTableRowCount(tableProductionOrders, allProductionOrdersCount);
  await expect(buttonClearStatuses).not.toBeVisible();

  // The empty filter is kept, so the default statuses do not come back
  await page.reload();
  await assertTableRowCount(tableProductionOrders, allProductionOrdersCount);
  await popupStatusFilter.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
  for (const status of Object.values(ProductionOrderStatus)) {
    await expect(getCheckboxStatus(status)).not.toBeChecked();
  }

  await toggleStatus(nonDefaultStatus!);
  await assertTableRowCount(tableProductionOrders, await countByStatuses([nonDefaultStatus!]));
  await expect(buttonClearStatuses).toBeVisible();

  await page.reload();
  await assertTableRowCount(tableProductionOrders, await countByStatuses([nonDefaultStatus!]));
  await popupStatusFilter.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
  await expect(getCheckboxStatus(nonDefaultStatus!)).toBeChecked();
  await expect(getCheckboxStatus(ProductionOrderStatus.Pending)).not.toBeChecked();
  await page.keyboard.press("Escape");

  await buttonClearStatuses.click();
  await assertTableRowCount(tableProductionOrders, allProductionOrdersCount);
  await expect(buttonClearStatuses).not.toBeVisible();
});

// It takes the Orden de producción a Máquina is working on, so it cannot share the database with the other test
test("deleting a production order takes it off the machines", async ({ page, openPage }) => {
  const machine = mockMachines.find(
    (mockMachine) =>
      mockMachine.activeProductionOrderId !== null &&
      mockMachineProductionOrderQueues.filter((queue) => queue.machineId === mockMachine.id).length > 1,
  )!;
  const activeProductionOrderId = machine.activeProductionOrderId!;
  const queuedProductionOrderId = mockMachineProductionOrderQueues.find(
    (queue) => queue.machineId === machine.id && queue.productionOrderId !== activeProductionOrderId,
  )!.productionOrderId;

  await page.goto("/production-order");

  // An Orden de producción that is only queued is taken off the queue
  await workflowDeleteProductionOrder(page, queuedProductionOrderId);
  expect((await getMachineProductionOrderQueue(machine.id)).map((po) => po.id)).toEqual([activeProductionOrderId]);
  expect((await getMachineById(machine.id))?.activeProductionOrderId).toBe(activeProductionOrderId);

  // The one a Máquina is working on is taken off the queue, and the Máquina stops working on it
  await workflowDeleteProductionOrder(page, activeProductionOrderId);
  expect(await getMachineProductionOrderQueue(machine.id)).toHaveLength(0);
  expect((await getMachineById(machine.id))?.activeProductionOrderId).toBeNull();
  expect(await dbGetProductionOrderStatus((await getProductionOrderById(activeProductionOrderId))!)).toBe(
    ProductionOrderStatus.Deleted,
  );

  const machinePage = await openPage({ machineId: machine.id, userMode: UserMode.Machine });
  await machinePage.goto("/production");
  await machinePage.waitForSelector("body[data-hydrated]");
  const dialogContentMachineProductionOrderQueue = machinePage.getByTestId(
    DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  );
  await expect(dialogContentMachineProductionOrderQueue).toBeVisible();
  await expect(
    getTableNoDataRow(
      dialogContentMachineProductionOrderQueue.getByTestId(TABLE_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID),
    ),
  ).toBeVisible();

  // A deleted Orden de producción can only be restored
  const sellOrderId = getMockSellOrderLineById(
    mockProductionOrders.find((productionOrder) => productionOrder.id === activeProductionOrderId)!.sellOrderLineId!,
  )!.sellOrderId;
  const deletedState = {
    filters: [
      { id: "statuses", value: [ProductionOrderStatus.Deleted] },
      { id: "sellOrderId", value: sellOrderId },
    ],
  };
  await page.goto(
    `/production-order?${new URLSearchParams({ [TABLE_PRODUCTION_ORDER_TEST_ID]: JSON.stringify(deletedState) })}`,
  );
  const actionsProductionOrder = getTableRowByTestId(tableProductionOrders, activeProductionOrderId).getByTestId(
    "actions",
  );
  await expect(actionsProductionOrder.getByTestId(BUTTON_DELETE_TEST_ID)).not.toBeAttached();

  await expect(actionsProductionOrder.getByTestId(BUTTON_RESTORE_TEST_ID)).toBeVisible();

  // Restoring it from its page makes it pending again, but it is not queued again
  await page.goto(`/production-order/${activeProductionOrderId}`);
  const badgeProductionOrderDeleted = page.getByTestId(BADGE_PRODUCTION_ORDER_DELETED_TEST_ID);
  await expect(badgeProductionOrderDeleted).toBeVisible();
  const buttonRestore = page.getByTestId(BUTTON_RESTORE_TEST_ID);
  // This button is in no row of actions, so only its dialog keeps it disabled once the dialog closes
  await holdRequestWhile({
    page,
    procedurePath: "productionOrder.restore",
    send: async () => openAndConfirmAlertDialog(page, buttonRestore, DIALOG_RESTORE_MODEL_CONTENT_TEST_ID),
    meanwhile: async () => expect(buttonRestore).toBeDisabled(),
  });
  await expect(badgeProductionOrderDeleted).not.toBeVisible();
  await expect(page.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeVisible();
  await page.goto("/production-order");
  expect(await dbGetProductionOrderStatus((await getProductionOrderById(activeProductionOrderId))!)).toBe(
    ProductionOrderStatus.Pending,
  );
  expect(await getMachineProductionOrderQueue(machine.id)).toHaveLength(0);
  await expect(getTableRowByTestId(tableProductionOrders, activeProductionOrderId).getByTestId("status")).toHaveText(
    STATUS_PENDING_LABEL,
  );
});

test("restoring a production order that another tab restores meanwhile is rejected", async ({ page }) => {
  const productionOrder = (await getProductionOrdersByStatuses([ProductionOrderStatus.Pending])).at(0)!;
  await gotoProductionOrdersWithStatuses(page, [ProductionOrderStatus.Pending]);
  await workflowDeleteProductionOrder(page, productionOrder.id);

  await gotoProductionOrdersWithStatuses(page, [ProductionOrderStatus.Deleted]);
  await holdRequestWhile({
    page,
    procedurePath: "productionOrder.restore",
    send: async () =>
      openAndConfirmAlertDialog(
        page,
        getTableRowByTestId(tableProductionOrders, productionOrder.id).getByTestId(BUTTON_RESTORE_TEST_ID),
        DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
      ),
    meanwhile: async () =>
      inAnotherTab(page, async (anotherPage) => workflowRestoreProductionOrder(anotherPage, productionOrder.id)),
  });

  const notRestorableMessage = `Orden de producción con ID ${productionOrder.id} no encontrada o no eliminada`;
  await expectRejectedToast(page, {
    code: "NOT_FOUND",
    message: notRestorableMessage,
    procedurePath: "productionOrder.restore",
  });
  expect((await getProductionOrderById(productionOrder.id))?.deletedAt).toBeNull();
});

test("count, sort and copy the production orders", async ({ page, db }) => {
  await test.step("the heading only counts the production orders once they are loaded", async () => {
    // The count of a loading table is only shown for a moment, so every heading is recorded as the page renders it
    await page.addInitScript((productionOrdersLabel) => {
      const headings = new Set<string>();
      (window as Window & { productionOrderHeadings?: Set<string> }).productionOrderHeadings = headings;
      new MutationObserver(() => {
        for (const heading of document.querySelectorAll("h2")) {
          if (heading.textContent.endsWith(productionOrdersLabel)) headings.add(heading.textContent);
        }
      }).observe(document, { characterData: true, childList: true, subtree: true });
    }, PRODUCTION_ORDERS_LABEL);
    await gotoProductionOrdersWithStatuses(page, Object.values(ProductionOrderStatus));

    await expect(page.getByRole("heading", { level: 2, name: new RegExp(`${PRODUCTION_ORDERS_LABEL}$`) })).toHaveText(
      `${mockProductionOrders.length} ${PRODUCTION_ORDERS_LABEL}`,
    );
    const headings = await page.evaluate(() => [
      ...(window as Window & { productionOrderHeadings?: Set<string> }).productionOrderHeadings!,
    ]);
    expect(headings).not.toContain(`0 ${PRODUCTION_ORDERS_LABEL}`);
  });

  await test.step("sort production orders by the numeric dimension of their part", async () => {
    const statuses = [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction];
    const filters: TTableProductionOrderState["filters"] = [{ id: "statuses", value: statuses }];
    const productionOrders = await getProductionOrdersByStatuses(statuses);
    const partIds = [...new Set(productionOrders.map((productionOrder) => productionOrder.partId))];
    expect(partIds.length, "The listed Órdenes de producción should belong to several Artículos").toBeGreaterThan(1);

    // As text they sort "10" < "100" < "9", so the narrowest Artículo would be listed last
    for (const [index, partId] of partIds.entries()) {
      const width = index === 0 ? "9" : String(10 ** index);
      await db.update(dbTablePart).set({ width }).where(eq(dbTablePart.id, partId));
    }
    const parts = await Promise.all(partIds.map(async (partId) => (await getPartById(partId))!));
    const getDimension = (productionOrder: BaseProductionOrder) =>
      formatPartDimension(parts.find((part) => part.id === productionOrder.partId));
    const ascendingDimensions = productionOrders
      .map(getDimension)
      .sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b));

    for (const desc of [false, true]) {
      const expectedDimensions = desc ? [...ascendingDimensions].reverse() : ascendingDimensions;
      const sorts = [{ desc, id: "dimension" }];

      expect((await getProductionOrdersByStatuses(statuses, { sorts })).map(getDimension)).toEqual(expectedDimensions);

      const state: TTableProductionOrderState = { filters, sorts };
      await page.goto(
        `/production-order?${new URLSearchParams({ [TABLE_PRODUCTION_ORDER_TEST_ID]: JSON.stringify(state) })}`,
      );
      await expect(getTableRows(tableProductionOrders).getByTestId("dimension")).toHaveText(expectedDimensions);
    }
  });

  // Last, as it leaves the page in another user mode
  await test.step("only admins can copy the reference of a production order", async () => {
    const statuses = [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction];
    const buttonsCopy = tableProductionOrders.getByTestId(BUTTON_COPY_TEST_ID);

    await gotoProductionOrdersWithStatuses(page, statuses);
    await expect(buttonsCopy.first()).toBeVisible();

    await setUserMode(page, UserMode.User);
    await gotoProductionOrdersWithStatuses(page, statuses);
    await expect(getTableRows(tableProductionOrders).first()).toBeVisible();
    await expect(buttonsCopy).toHaveCount(0);
  });
});

test("a list without completed production orders renders the rows scrolled into view and expands them", async ({
  page,
  db,
}) => {
  const addedProductionOrdersCount = 60;
  await db.insert(dbTableProductionOrder).values(
    Array.from({ length: addedProductionOrdersCount }, () => ({
      createdAt: MOCK_INITIAL_DATE,
      partId: mockParts[0].id,
      quantity: 1,
    })),
  );
  const statuses = Object.values(ProductionOrderStatus).filter((status) => status !== ProductionOrderStatus.Completed);
  const productionOrdersCount = (await getProductionOrdersByStatuses(statuses)).length;

  await gotoProductionOrdersWithStatuses(page, statuses);
  await assertTableRowCount(tableProductionOrders, productionOrdersCount);
  await expect(page.getByRole("button", { name: NEXT_PAGE_LABEL })).toHaveCount(0);
  const lastRow = getTableRows(tableProductionOrders).last();

  const getFades = async () =>
    tableProductionOrders.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        start: style.getPropertyValue("--fade-start"),
        end: style.getPropertyValue("--fade-end"),
      };
    });

  await test.step("the table grows with its rows instead of scrolling or fading them", async () => {
    const table = tableProductionOrders;
    await expect.poll(async () => table.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(false);
    expect(await getFades()).toMatchObject({ start: "0px", end: "0px" });
    await expect(lastRow).not.toHaveAttribute("data-index", String(productionOrdersCount - 1));
  });

  await test.step("scrolling the page to the end renders the last production order", async () => {
    await getTableRows(tableProductionOrders).first().hover();
    // The rows are measured as they are rendered, so the end of the table moves away while scrolling to it
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 100_000);
        return lastRow.getAttribute("data-index");
      })
      .toBe(String(productionOrdersCount - 1));
  });

  await test.step("a scrolled into view production order expands and collapses", async () => {
    const productionOrderId = Number(await lastRow.getAttribute("data-testid"));
    const subrow = getTableSubrowById(tableProductionOrders, productionOrderId);
    const getWidth = async (locator: Locator) => locator.evaluate((element) => element.getBoundingClientRect().width);
    const tableElement = tableProductionOrders.locator(":scope > table");
    const dimensionCell = lastRow.getByTestId("dimension");
    const dimensionCellWidth = await getWidth(dimensionCell);
    await lastRow.getByTestId(BUTTON_EXPANDER_TEST_ID).click();
    await expect(subrow).toBeVisible();
    const expandedTableWidth = await getWidth(tableElement);
    await lastRow.getByTestId(BUTTON_EXPANDER_TEST_ID).click();
    await expect(subrow).not.toBeAttached();
    expect(await getWidth(tableElement)).toBeGreaterThanOrEqual(expandedTableWidth);
    expect(await getWidth(dimensionCell)).toBe(dimensionCellWidth);
  });
});

test("the assign machine combobox and shortcut only offer the machines compatible with the part width", async ({
  page,
  db,
}) => {
  const productionOrder = (await getProductionOrdersByStatuses([ProductionOrderStatus.Pending])).find(
    (pendingProductionOrder) =>
      !mockMachineProductionOrderQueues.some((queue) => queue.productionOrderId === pendingProductionOrder.id),
  )!;
  expect(productionOrder, "A pending Orden de producción without Máquinas should exist").toBeDefined();
  const [machineInRange, machineAboveWidth, machineWithoutRange] = mockMachines;
  const ranges = new Map<number, { maxDiameter: number | null; minDiameter: number | null }>([
    [machineInRange.id, { maxDiameter: 45, minDiameter: 15 }],
    [machineAboveWidth.id, { maxDiameter: null, minDiameter: 40 }],
    [machineWithoutRange.id, { maxDiameter: null, minDiameter: null }],
  ]);
  for (const [machineId, range] of ranges) {
    await db.update(dbTableMachine).set(range).where(eq(dbTableMachine.id, machineId));
  }
  const assignableMachines = mockMachines.filter((machine) => machine.deletedAt === null);

  const setPartWidth = async (width: string | null) =>
    db.update(dbTablePart).set({ width }).where(eq(dbTablePart.id, productionOrder.partId));
  const comboboxAssignMachine = getTableRowByTestId(tableProductionOrders, productionOrder.id).getByTestId(
    COMBOBOX_ASSIGN_MACHINE_TEST_ID,
  );
  const checkboxCompatibleMachines = page.getByTestId(CHECKBOX_COMPATIBLE_MACHINES_TEST_ID);
  const expectOptions = async (machines: Array<BaseMachine>) => {
    await assertComboboxOptionsCount(page, machines.length);
    for (const machine of machines) {
      await expect(page.getByTestId(COMBOBOX_LIST_TEST_ID).getByRole("option", { name: machine.name })).toBeVisible();
    }
  };

  await setPartWidth("30");
  await setUserMode(page, UserMode.Admin);
  await page.goto("/production-order");

  await test.step("only the compatible machines are listed by default", async () => {
    await openCombobox(comboboxAssignMachine);
    await expect(checkboxCompatibleMachines).toBeChecked();
    await expectOptions(assignableMachines.filter((machine) => machine.id !== machineAboveWidth.id));
  });

  await test.step("uncheck and check the compatible machines checkbox", async () => {
    await checkboxCompatibleMachines.click();
    await expect(checkboxCompatibleMachines).not.toBeChecked();
    await expectOptions(assignableMachines);

    await checkboxCompatibleMachines.click();
    await expectOptions(assignableMachines.filter((machine) => machine.id !== machineAboveWidth.id));
    await closeCombobox(page);
  });

  await test.step("the limits of the range are inclusive and parts without a numeric width keep every machine", async () => {
    const widths: Array<[string | null, boolean]> = [
      ["40.0", true],
      ["39.9", false],
      [null, true],
      ["sin medida", true],
    ];
    for (const [width, isMachineAboveWidthListed] of widths) {
      await setPartWidth(width);
      await openCombobox(comboboxAssignMachine);
      await expectOptions(
        assignableMachines.filter((machine) => isMachineAboveWidthListed || machine.id !== machineAboveWidth.id),
      );
      await closeCombobox(page);
    }
  });

  await test.step("assign a compatible machine", async () => {
    await setPartWidth("30");
    await openCombobox(comboboxAssignMachine);
    await assertComboboxOptionsCount(page, assignableMachines.length - 1);
    await clickInComboboxOption(page, machineInRange.name);
    await expect(
      getTableRowByTestId(tableProductionOrders, productionOrder.id).getByTestId(
        getDivAssignedMachineTestId(machineInRange.id),
      ),
    ).toBeVisible();
    expect((await getMachineProductionOrderQueue(machineInRange.id)).at(-1)?.id).toBe(productionOrder.id);
  });

  await test.step("a machine assigns itself with one click only to a compatible production order without machines", async () => {
    const row = getTableRowByTestId(tableProductionOrders, productionOrder.id);
    const getButtonAssignToMachine = (machine: BaseMachine) =>
      row.getByRole("button", { name: getAssignToMachineLabel(machine.name), exact: true });
    const divAssignedMachineInRange = row.getByTestId(getDivAssignedMachineTestId(machineInRange.id));

    await setUserMode(page, UserMode.Machine, machineInRange.id);
    await page.reload();
    await expect(divAssignedMachineInRange).toBeVisible();
    await expect(getButtonAssignToMachine(machineInRange)).toBeHidden();
    await expect(
      divAssignedMachineInRange.getByRole("button", { name: machineInRange.name, exact: true }),
    ).toHaveAccessibleDescription(ASSIGNED_MACHINE_LABEL);

    await divAssignedMachineInRange.getByRole("button", { name: UNASSIGN_MACHINE_LABEL, exact: true }).click();
    await expectSingleSuccessToast(page, MACHINE_UNASSIGNED_MESSAGE);
    await expect(getButtonAssignToMachine(machineInRange)).toBeVisible();

    await setUserMode(page, UserMode.Machine, machineAboveWidth.id);
    await page.reload();
    await expect(comboboxAssignMachine).toBeVisible();
    await expect(getButtonAssignToMachine(machineAboveWidth)).toBeHidden();

    await setUserMode(page, UserMode.Machine, machineInRange.id);
    await page.reload();
    await holdRequestWhile({
      page,
      procedurePath: "machineProductionOrderQueue.create",
      send: async () => getButtonAssignToMachine(machineInRange).click(),
      meanwhile: async () =>
        expectAllDisabled(
          getButtonAssignToMachine(machineInRange).or(comboboxAssignMachine.getByTestId(BUTTON_TRIGGER_TEST_ID)),
        ),
    });
    await expectSingleSuccessToast(page, MACHINE_ASSIGNED_MESSAGE);
    await expect(divAssignedMachineInRange).toBeVisible();
    await expect(getButtonAssignToMachine(machineInRange)).toBeHidden();
    expect((await getMachineProductionOrderQueue(machineInRange.id)).at(-1)?.id).toBe(productionOrder.id);
  });
});

// The Medida column shows the width and the shape of the Artículo, which do not have to match the ones of its
// Materiales, while the Materia prima can only come from its Materiales
test("filter production orders by the reference, dimension and raw material of their part", async ({ page, db }) => {
  const getPart = (partId: number) => mockParts.find((part) => part.id === partId)!;
  const getMaterial = (materialId: number) => mockMaterials.find((material) => material.id === materialId)!;
  const getShape = (shapeId: number | null) => mockShapes.find((shape) => shape.id === shapeId)!;
  const hasRawMaterial = (part: (typeof mockParts)[number], rawMaterialId: number) =>
    mockPartMaterials.some(
      (partMaterial) =>
        partMaterial.partId === part.id && getMaterial(partMaterial.materialId).rawMaterialId === rawMaterialId,
    );
  // Computed from the Artículos instead of with the filter under test
  const getProductionOrderIds = (matchesPart: (part: (typeof mockParts)[number]) => boolean) =>
    mockProductionOrders
      .filter((productionOrder) => matchesPart(getPart(productionOrder.partId)))
      .map((productionOrder) => productionOrder.id);
  const setPartWidth = async (partId: number, width: string | null) =>
    db.update(dbTablePart).set({ width }).where(eq(dbTablePart.id, partId));
  const expectVisibleProductionOrders = async (filters: TProductionOrderFilters, productionOrderIds: Array<number>) => {
    expect(
      (await getProductionOrders({ filters })).map((productionOrder) => productionOrder.id),
      "The server should agree with the table",
    ).toEqual(productionOrderIds);
    if (productionOrderIds.length === 0) {
      await expect(getTableNoDataRow(tableProductionOrders)).toBeVisible();
    }
    await expect(getTableRows(tableProductionOrders)).toHaveCount(productionOrderIds.length);
    // The count is queried apart from the rows, so it could count an Orden de producción twice on its own
    await assertTableRowCount(tableProductionOrders, productionOrderIds.length);
    for (const productionOrderId of productionOrderIds) {
      await expect(getTableRowByTestId(tableProductionOrders, productionOrderId)).toBeVisible();
    }
  };

  const popoverMaterialFilters = tableProductionOrders.getByTestId(POPOVER_PART_MATERIAL_FILTERS_TEST_ID);
  const buttonClearMaterialFilters = popoverMaterialFilters.getByTestId(BUTTON_CLEAR_FILTERS_TEST_ID);
  const inputWidth = page.getByTestId(INPUT_FILTER_MATERIAL_WIDTH_TEST_ID);
  const comboboxRawMaterial = page.getByTestId(COMBOBOX_FILTER_MATERIAL_RAW_MATERIAL_TEST_ID);
  const comboboxShape = page.getByTestId(COMBOBOX_FILTER_MATERIAL_SHAPE_TEST_ID);
  // Every status is listed, so the statuses filter being kept when the material filters are cleared shows them all
  const expectAllProductionOrders = async () => {
    await assertTableRowCount(tableProductionOrders, mockProductionOrders.length);
    await expect(buttonClearMaterialFilters).not.toBeVisible();
  };
  const clearMaterialFilters = async () => {
    await page.keyboard.press("Escape");
    await buttonClearMaterialFilters.click();
    await expectAllProductionOrders();
  };

  await gotoProductionOrdersWithStatuses(page, Object.values(ProductionOrderStatus));
  await expectAllProductionOrders();

  await test.step("filter by the numeric value of the width of the part", async () => {
    // The width is free text, so it may be saved with any scale, with more decimals or without a number
    const partWidths: Array<[number, string]> = [
      [2, "29.0"],
      [3, "29"],
      [6, "29.5"],
      [1, "sin medida"],
    ];
    for (const [partId, width] of partWidths) {
      await setPartWidth(partId, width);
    }
    const getProductionOrderIdsOfParts = (partIds: Array<number>) =>
      mockProductionOrders
        .filter((productionOrder) => partIds.includes(productionOrder.partId))
        .map((productionOrder) => productionOrder.id);

    await popoverMaterialFilters.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
    // Typing the decimals goes through "29." first, which must not discard the filter of every status
    expect(
      await getProductionOrdersByStatuses([ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction], {
        filters: [{ id: "partWidth", value: "29" }],
      }),
      "Some of the listed Órdenes de producción should be hidden by the default statuses",
    ).not.toHaveLength(getProductionOrderIdsOfParts([2, 3]).length);
    const typedWidths: Array<[string, string, Array<number>]> = [
      ["29", "29", [2, 3]],
      ["29.0", "29,0", [2, 3]],
      ["29.5", "29,5", [6]],
    ];
    for (const [width, displayedWidth, partIds] of typedWidths) {
      await inputWidth.clear();
      await inputWidth.pressSequentially(width);
      await expect(inputWidth).toHaveValue(displayedWidth);
      await expectVisibleProductionOrders([{ id: "partWidth", value: width }], getProductionOrderIdsOfParts(partIds));
    }

    // Without a width there is nothing to compare, even with 0
    await setPartWidth(1, null);
    await inputWidth.clear();
    const productionOrderIdOfPart = getProductionOrderIdsOfParts([1])[0];
    await expect(
      getTableRowByTestId(tableProductionOrders, productionOrderIdOfPart).getByTestId("dimension"),
    ).not.toContainText("sin medida");
    await inputWidth.pressSequentially("0");
    await expectVisibleProductionOrders([{ id: "partWidth", value: "0" }], []);

    // Emptying the input removes the filter, like the clear button
    await inputWidth.clear();
    await expectAllProductionOrders();
    await page.keyboard.press("Escape");
  });

  await test.step("a filter that makes the table fit while scrolled to the side removes the fade of its left edge", async () => {
    const getScroll = async () =>
      tableProductionOrders.evaluate((element) => ({
        overflows: element.scrollWidth > element.clientWidth,
        fadeLeft: getComputedStyle(element, "::before").getPropertyValue("--fade-left"),
      }));
    // The headers of the empty table fit with no spare width, which fonts that are a few pixels wider take away
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ ...viewport, width: viewport.width + 200 });
    await getTableRows(tableProductionOrders).first().hover();
    await page.mouse.wheel(10_000, 0);
    await popoverMaterialFilters.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
    await expect.poll(getScroll).toMatchObject({ overflows: true, fadeLeft: expect.not.stringMatching(/^0px$/) });
    await inputWidth.pressSequentially("0");
    await expect(getTableNoDataRow(tableProductionOrders)).toBeVisible();
    await expect.poll(getScroll).toEqual({ overflows: false, fadeLeft: "0px" });
    await page.setViewportSize(viewport);
    await clearMaterialFilters();
  });

  await test.step("filter by the shape of the part, not by the ones of its materials", async () => {
    const isShapeOfAMaterial = (shapeId: number) =>
      mockPartMaterials.some((partMaterial) => getMaterial(partMaterial.materialId).shapeId === shapeId);

    const partShape = getShape(getPart(3).shapeId);
    expect(isShapeOfAMaterial(partShape.id), "No Material of an Artículo should have the shape").toBe(false);
    const materialShape = getShape(
      getMaterial(mockPartMaterials.find((partMaterial) => partMaterial.partId === 3)!.materialId).shapeId,
    );
    expect(materialShape.id, "The Material should have another shape than its Artículo").not.toBe(partShape.id);

    await popoverMaterialFilters.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
    await selectComboboxOption(page, comboboxShape, partShape.name);
    await expectVisibleProductionOrders(
      [{ id: "partShapeId", value: partShape.id }],
      getProductionOrderIds((part) => part.shapeId === partShape.id),
    );

    await selectComboboxOption(page, comboboxShape, materialShape.name);
    await expectVisibleProductionOrders(
      [{ id: "partShapeId", value: materialShape.id }],
      getProductionOrderIds((part) => part.shapeId === materialShape.id),
    );

    await getClearComboboxButton(comboboxShape).click();
    await expectAllProductionOrders();
    await page.keyboard.press("Escape");
  });

  await test.step("filter by the raw material of the materials of the part, combined with its shape", async () => {
    const rawMaterial = mockRawMaterials.find(
      (mockRawMaterial) => mockRawMaterial.id === getMaterial(2).rawMaterialId,
    )!;
    const rawMaterialFilter = { id: "materialRawMaterialId" as const, value: rawMaterial.id };
    const rawMaterialProductionOrderIds = getProductionOrderIds((part) => hasRawMaterial(part, rawMaterial.id));

    // An Artículo with several Materiales of the Materia prima must not duplicate its Órdenes de producción
    const repeatedPartIds = mockPartMaterials
      .filter((partMaterial) => getMaterial(partMaterial.materialId).rawMaterialId === rawMaterial.id)
      .map((partMaterial) => partMaterial.partId)
      .filter((partId, index, partIds) => partIds.indexOf(partId) !== index);
    expect(mockProductionOrders.some((productionOrder) => repeatedPartIds.includes(productionOrder.partId))).toBe(true);
    // An Artículo without Materiales has no Materia prima
    expect(mockParts.some((part) => !mockPartMaterials.some((partMaterial) => partMaterial.partId === part.id))).toBe(
      true,
    );

    await popoverMaterialFilters.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
    await selectComboboxOption(page, comboboxRawMaterial, rawMaterial.name);
    await expectVisibleProductionOrders([rawMaterialFilter], rawMaterialProductionOrderIds);

    const otherShape = getShape(getPart(2).shapeId);
    expect(
      getProductionOrderIds((part) => hasRawMaterial(part, rawMaterial.id) && part.shapeId === otherShape.id),
    ).toHaveLength(0);
    await selectComboboxOption(page, comboboxShape, otherShape.name);
    await expectVisibleProductionOrders([rawMaterialFilter, { id: "partShapeId", value: otherShape.id }], []);

    const shape = getShape(getPart(1).shapeId);
    const combinedProductionOrderIds = getProductionOrderIds(
      (part) => hasRawMaterial(part, rawMaterial.id) && part.shapeId === shape.id,
    );
    await selectComboboxOption(page, comboboxShape, shape.name);
    await expectVisibleProductionOrders(
      [rawMaterialFilter, { id: "partShapeId", value: shape.id }],
      combinedProductionOrderIds,
    );

    // The filters are kept in the URL
    await page.reload();
    await expectVisibleProductionOrders(
      [rawMaterialFilter, { id: "partShapeId", value: shape.id }],
      combinedProductionOrderIds,
    );
    await popoverMaterialFilters.getByTestId(POPOVER_TRIGGER_TEST_ID).click();
    await assertComboboxValue(comboboxRawMaterial, String(rawMaterial.id));
    await assertComboboxValue(comboboxShape, String(shape.id));
    await expect(inputWidth).toHaveValue("");

    await clearMaterialFilters();
  });

  await test.step("filter by the reference of the line, or by any of the part without a line", async () => {
    const inputReference = tableProductionOrders.getByTestId(getInputFilterTestId("partReference"));
    const { partId } = mockProductionOrders.find((productionOrder) => productionOrder.sellOrderLineId === null)!;
    const [lineReference, otherReference] = mockPartReferences.filter((reference) => reference.partId === partId);
    // Computed from the Líneas instead of with the filter under test
    const getShownReferenceIds = (productionOrder: (typeof mockProductionOrders)[number]) =>
      productionOrder.sellOrderLineId === null
        ? mockPartReferences
            .filter((reference) => reference.partId === productionOrder.partId)
            .map((reference) => reference.id)
        : [getMockSellOrderLineById(productionOrder.sellOrderLineId)!.partReferenceId];

    for (const reference of [lineReference, otherReference]) {
      const productionOrderIds = mockProductionOrders
        .filter((productionOrder) => getShownReferenceIds(productionOrder).includes(reference.id))
        .map((productionOrder) => productionOrder.id);
      expect(productionOrderIds, "Some Órdenes de producción should show the Referencia").not.toHaveLength(0);
      await inputReference.fill(reference.reference);
      await expectVisibleProductionOrders([{ id: "partReference", value: reference.reference }], productionOrderIds);
    }

    await inputReference.clear();
    await expectAllProductionOrders();
  });

  await test.step("a page holds as many production orders as its size, even when the join repeats them", async () => {
    const state: TTableProductionOrderState = {
      filters: [{ id: "materialRawMaterialId", value: getMaterial(2).rawMaterialId }],
      pagination: { pageSize: 2 },
    };
    const productionOrderIds = getProductionOrderIds((part) => hasRawMaterial(part, getMaterial(2).rawMaterialId));
    expect(productionOrderIds.length, "The Órdenes de producción should fill more than a page").toBeGreaterThan(2);

    await page.goto(
      `/production-order?${new URLSearchParams({ [TABLE_PRODUCTION_ORDER_TEST_ID]: JSON.stringify(state) })}`,
    );
    await expect(getTableRows(tableProductionOrders)).toHaveCount(2);
    await assertTableRowCount(tableProductionOrders, productionOrderIds.length);
  });
});

test("show and filter the status of the production orders without a quantity", async ({ page }) => {
  const startedProductionOrders = getMockStartedProductionOrdersWithoutQuantity();
  const unstartedProductionOrders = getMockUnstartedProductionOrdersWithoutQuantity();

  const assertStatuses = async (expectedStatuses: Array<[BaseProductionOrder, ProductionOrderStatus]>) => {
    await setUserMode(page, UserMode.Admin);
    await gotoProductionOrdersWithStatuses(page, Object.values(ProductionOrderStatus));
    for (const [productionOrder, expectedStatus] of expectedStatuses) {
      expect(await dbGetProductionOrderStatus((await getProductionOrderById(productionOrder.id))!)).toBe(
        expectedStatus,
      );
      await expect(getTableRowByTestId(tableProductionOrders, productionOrder.id).getByTestId("status")).toHaveText(
        translatedEnums.ProductionOrderStatus[expectedStatus],
      );
    }

    // The status filter of the table agrees with the status of every row
    for (const status of Object.values(ProductionOrderStatus)) {
      const expectedProductionOrders = await getProductionOrdersByStatuses([status]);
      await gotoProductionOrdersWithStatuses(page, [status]);
      await assertTableRowCount(tableProductionOrders, expectedProductionOrders.length);
      for (const productionOrder of expectedProductionOrders) {
        await expect(getTableRowByTestId(tableProductionOrders, productionOrder.id)).toBeVisible();
      }
    }
  };

  await test.step("without a machine, it is completed once it has produced", async () => {
    await assertStatuses([
      ...startedProductionOrders.map((productionOrder): [BaseProductionOrder, ProductionOrderStatus] => [
        productionOrder,
        ProductionOrderStatus.Completed,
      ]),
      ...unstartedProductionOrders.map((productionOrder): [BaseProductionOrder, ProductionOrderStatus] => [
        productionOrder,
        ProductionOrderStatus.Pending,
      ]),
    ]);
  });

  const idleMachines = mockMachines.filter(
    (machine) => machine.deletedAt === null && machine.activeProductionOrderId === null,
  );
  expect(idleMachines.length, "Wrong test set up: Some Máquinas should be idle").toBeGreaterThan(1);

  for (const productionOrder of unstartedProductionOrders) {
    await test.step(`while a machine runs ${productionOrder.id}, it is in production, even if it has already produced`, async () => {
      await workflowRunProductionOrderOnMachines(page, productionOrder.id, idleMachines);
      for (const machine of idleMachines.slice(0, -1)) {
        await workflowStopActiveProductionOrder(page, {
          expectedStatus: ProductionOrderStatus.InProduction,
          machine,
          producedQuantity: 3,
        });
      }

      await assertStatuses([[productionOrder, ProductionOrderStatus.InProduction]]);
    });

    await test.step(`once the last machine running ${productionOrder.id} stops, it is completed`, async () => {
      await workflowStopActiveProductionOrder(page, {
        expectedStatus: ProductionOrderStatus.Completed,
        machine: idleMachines.at(-1)!,
        producedQuantity: 0,
      });

      await assertStatuses([[productionOrder, ProductionOrderStatus.Completed]]);
    });
  }
});

test("only pending and in production orders can be assigned to a machine", async ({ page, db }) => {
  const assignableStatuses = [ProductionOrderStatus.Pending, ProductionOrderStatus.InProduction];
  const statuses = await Promise.all(
    mockProductionOrders.map(async (productionOrder) => dbGetProductionOrderStatus(productionOrder)),
  );
  expect(new Set(statuses), "Every status should be shown").toEqual(new Set(Object.values(ProductionOrderStatus)));

  await gotoProductionOrdersWithStatuses(page, Object.values(ProductionOrderStatus));
  for (const [index, productionOrder] of mockProductionOrders.entries()) {
    const row = getTableRowByTestId(tableProductionOrders, productionOrder.id);
    await expect(row).toBeVisible();
    await expect(row.getByTestId(COMBOBOX_ASSIGN_MACHINE_TEST_ID)).toBeAttached({
      attached: assignableStatuses.includes(statuses[index]),
    });
    const { quantity, totalProducedQuantity } = (await getProductionOrderById(productionOrder.id))!;
    await expect(row.getByTestId("pendingQuantity")).toHaveText(
      String(getProductionOrderPendingQuantity(quantity, totalProducedQuantity) ?? ""),
    );
  }

  // The server rejects them too, when the status changes while the page assigns them
  const productionOrder = (await getProductionOrdersByStatuses([ProductionOrderStatus.Pending])).find(
    (pendingProductionOrder) => pendingProductionOrder.sellOrderLineId !== null,
  )!;
  const { sellOrderId } = getMockSellOrderLineById(productionOrder.sellOrderLineId!)!;
  const activeMachines = mockMachines.filter((mockMachine) => mockMachine.deletedAt === null);
  const queues = await Promise.all(activeMachines.map(async (machine) => getQueuedProductionOrderIds(machine.id)));
  const machine = activeMachines.find((_, index) => !queues[index].includes(productionOrder.id))!;
  const statusChanges: Array<[ProductionOrderStatus, (deletedAt: Date | null) => Promise<void>]> = [
    [
      ProductionOrderStatus.Deleted,
      async (deletedAt) => {
        await db
          .update(dbTableProductionOrder)
          .set({ deletedAt })
          .where(eq(dbTableProductionOrder.id, productionOrder.id));
      },
    ],
    [
      ProductionOrderStatus.SellOrderLineDeleted,
      async (deletedAt) => {
        await db
          .update(dbTableSellOrderLine)
          .set({ deletedAt })
          .where(eq(dbTableSellOrderLine.id, productionOrder.sellOrderLineId!));
      },
    ],
    [
      ProductionOrderStatus.SellOrderDeleted,
      async (deletedAt) => {
        await db.update(dbTableSellOrder).set({ deletedAt }).where(eq(dbTableSellOrder.id, sellOrderId));
      },
    ],
  ];
  for (const [status, setDeletedAt] of statusChanges) {
    const message = PRODUCTION_ORDER_NOT_ASSIGNABLE_MESSAGE(
      productionOrder.id,
      translatedEnums.ProductionOrderStatus[status],
    );
    await holdRequestAndExpectRejection({
      page,
      procedurePath: "machineProductionOrderQueue.create",
      send: async () => workflowAssignMachineToProductionOrder(page, productionOrder.id, machine, message),
      meanwhile: async () => setDeletedAt(new Date()),
      code: "BAD_REQUEST",
      message,
    });
    await setDeletedAt(null);
  }
});

test("create production orders by hand and from a sell order line", async ({ page, db }) => {
  const lastMockProductionOrderId = Math.max(...mockProductionOrders.map((productionOrder) => productionOrder.id));
  const getNewProductionOrders = async () =>
    db
      .select()
      .from(dbTableProductionOrder)
      .where(gt(dbTableProductionOrder.id, lastMockProductionOrderId))
      .orderBy(dbTableProductionOrder.id);
  const getPartIdOfLine = (sellOrderLine: BaseSellOrderLine) =>
    mockPartReferences.find((partReference) => partReference.id === sellOrderLine.partReferenceId)!.partId;
  const isActivePart = (partId: number) => mockParts.find((part) => part.id === partId)!.deletedAt === null;
  const getPartBlueprints = (partId: number) => mockBlueprints.filter((blueprint) => blueprint.partId === partId);
  const deletedPart = mockParts.find((part) => part.deletedAt !== null)!;
  const inputQuantity = getFormInputByLabel(page, QUANTITY_TO_PRODUCE_LABEL, InputElementType.Number);
  const assertBlueprintsShown = async (partId: number) => {
    const blueprints = getPartBlueprints(partId);
    expect(blueprints.length, `Part ${partId} needs blueprints`).toBeGreaterThan(0);
    // The blueprints are stacked, so only one is shown at a time
    for (const [index, blueprint] of blueprints.entries()) {
      if (index > 0) await page.getByTestId(BUTTON_NEXT_FILE_TEST_ID).click();
      await expect(page.getByTestId(getCardBlueprintTestId(blueprint.id))).toBeVisible();
    }
  };

  await test.step("by hand, picking the part, whose blueprints are shown", async () => {
    const part = mockParts.find(
      (mockPart) => mockPart.deletedAt === null && getPartBlueprints(mockPart.id).length > 0,
    )!;
    await page.goto("/create-production-order");
    await assertFormLoaded(page);
    // An untouched form can be created as it is, but not without its part
    await expect(getFormInputByLabel(getInvalidFields(page), PART_LABEL, InputElementType.Picker)).toHaveCount(1);
    await expect(page.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();

    const { dialogPickerPartContent, tablePickerPart } = await openPartPicker(
      page,
      getFormInputByLabel(page, PART_LABEL, InputElementType.Picker),
    );
    const inputFilterDescription = tablePickerPart.getByTestId(getInputFilterTestId("description"));
    // A deleted part cannot be picked
    await inputFilterDescription.fill(deletedPart.description);
    await expect(getTableNoDataRow(tablePickerPart)).toBeVisible();

    await inputFilterDescription.fill(part.description);
    await getTableRowByTestId(tablePickerPart, part.id).getByTestId(BUTTON_SUCCESS_TEST_ID).click();
    await expect(dialogPickerPartContent).not.toBeVisible();
    await assertBlueprintsShown(part.id);
    // Nothing is produced of a quantity of 0
    await inputQuantity.fill("0");
    await expect(page.getByText(POSITIVE_QUANTITY_MESSAGE)).toBeVisible();
    await expect(page.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
    expect(await getNewProductionOrders()).toEqual([]);

    await inputQuantity.fill("7");
    await page.getByTestId(FORM_PRODUCTION_ORDER_URGENT_TEST_ID).click();
    await page.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

    await expect(page).toHaveURL(/\/production-order\/\d+$/);
    await expectSingleSuccessToast(page, PRODUCTION_ORDER_CREATED_MESSAGE);
    const [newProductionOrder] = await getNewProductionOrders();
    expect(newProductionOrder).toMatchObject({
      partId: part.id,
      quantity: 7,
      sellOrderLineId: null,
      urgent: true,
    });
    expect(page.url()).toMatch(new RegExp(`/production-order/${newProductionOrder.id}$`));
  });

  await test.step("from a sell order line, with its part, its blueprints and its pending quantity", async () => {
    const sellOrderLine = mockSellOrderLines.find(
      (mockSellOrderLine) =>
        mockSellOrderLine.deletedAt === null &&
        mockSellOrderLine.pendingQuantity > 0 &&
        getMockSellOrderById(mockSellOrderLine.sellOrderId)!.deletedAt === null &&
        !mockProductionOrders.some(
          (productionOrder) =>
            productionOrder.sellOrderLineId === mockSellOrderLine.id && productionOrder.deletedAt === null,
        ) &&
        getPartBlueprints(getPartIdOfLine(mockSellOrderLine)).length > 0,
    )!;
    const buttonCreateProductionOrder = getTableRowByTestId(
      page.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID),
      sellOrderLine.id,
    ).getByTestId(BUTTON_CREATE_PRODUCTION_ORDER_TEST_ID);
    await page.goto(`/sell-order/${sellOrderLine.sellOrderId}`);
    await buttonCreateProductionOrder.click();
    await expect(page).toHaveURL(new RegExp(`/create-production-order[?]sellOrderLineId=${sellOrderLine.id}$`));
    await assertFormLoaded(page);
    await expect(inputQuantity).toHaveValue(String(sellOrderLine.pendingQuantity));
    await assertBlueprintsShown(getPartIdOfLine(sellOrderLine));
    await page.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

    await expect(page).toHaveURL(/\/production-order\/\d+$/);
    await expectSingleSuccessToast(page, PRODUCTION_ORDER_CREATED_MESSAGE);
    const newProductionOrders = await getNewProductionOrders();
    expect(newProductionOrders).toHaveLength(2);
    expect(newProductionOrders[1]).toMatchObject({
      partId: getPartIdOfLine(sellOrderLine),
      quantity: sellOrderLine.pendingQuantity,
      sellOrderLineId: sellOrderLine.id,
      urgent: false,
    });

    // The line has an Orden de producción now, so its pending quantity cannot be produced twice from it
    await page.goto(`/sell-order/${sellOrderLine.sellOrderId}`);
    const rowSellOrderLine = getTableRowByTestId(page.getByTestId(TABLE_SELL_ORDER_LINE_TEST_ID), sellOrderLine.id);
    await rowSellOrderLine.getByTestId(BUTTON_PRODUCTION_ORDER_TEST_ID).click();
    await expect(page).toHaveURL(new RegExp(`/production-order/${newProductionOrders[1].id}$`));
    await page.goBack();
    await expect(rowSellOrderLine).toBeVisible();
    await expect(buttonCreateProductionOrder).not.toBeAttached();
  });

  await test.step("by hand without a quantity, which is produced until its machines stop", async () => {
    const part = mockParts.find((mockPart) => mockPart.deletedAt === null)!;
    const productionOrdersBefore = await getNewProductionOrders();
    await workflowCreateProductionOrder(page, { part, quantity: null });
    expect((await getNewProductionOrders()).slice(productionOrdersBefore.length)).toEqual([
      expect.objectContaining({ partId: part.id, quantity: null, sellOrderLineId: null }),
    ]);
  });

  await test.step("the server rejects deleted parts and lines that cannot be produced", async () => {
    // A line of an active part, so it is the line that is rejected and not its part
    const activeLine = mockSellOrderLines.find(
      (mockSellOrderLine) =>
        mockSellOrderLine.deletedAt === null &&
        isActivePart(getPartIdOfLine(mockSellOrderLine)) &&
        getMockSellOrderById(mockSellOrderLine.sellOrderId)!.deletedAt === null,
    )!;
    const otherPartReference = mockPartReferences.find(
      (partReference) => partReference.partId !== getPartIdOfLine(activeLine) && isActivePart(partReference.partId),
    )!;
    const otherPart = mockParts.find((part) => part.id === otherPartReference.partId)!;
    const [customLine] = await db
      .insert(dbTableSellOrderLine)
      .values({
        description: "Línea sin Artículo",
        pendingQuantity: 1,
        quantity: 1,
        sellOrderId: activeLine.sellOrderId,
      })
      .returning();
    const productionOrdersBefore = await getNewProductionOrders();
    const createWhile = async (
      { sellOrderLineId, part }: { sellOrderLineId?: number; part?: BasePart },
      expectedErrorMessage: string,
      meanwhile: () => Promise<void>,
      code: TErrorCode = "BAD_REQUEST",
    ) => {
      await holdRequestAndExpectRejection({
        page,
        procedurePath: "productionOrder.create",
        send: async () => workflowCreateProductionOrder(page, { part, sellOrderLineId }, expectedErrorMessage),
        meanwhile,
        code,
        message: expectedErrorMessage,
      });
    };
    const setPartDeletedAt = async (deletedAt: Date | null) => {
      await db.update(dbTablePart).set({ deletedAt }).where(eq(dbTablePart.id, otherPart.id));
    };
    const setActiveLine = async (values: Partial<BaseSellOrderLine>) => {
      await db.update(dbTableSellOrderLine).set(values).where(eq(dbTableSellOrderLine.id, activeLine.id));
    };
    const setSellOrderDeletedAt = async (deletedAt: Date | null) => {
      await db.update(dbTableSellOrder).set({ deletedAt }).where(eq(dbTableSellOrder.id, activeLine.sellOrderId));
    };

    await createWhile({ part: otherPart }, `El Artículo "${otherPart.description}" está eliminado`, async () =>
      setPartDeletedAt(new Date()),
    );
    await setPartDeletedAt(null);

    await createWhile(
      { sellOrderLineId: activeLine.id },
      `La Línea de pedido de venta ${activeLine.id} está eliminada`,
      async () => setActiveLine({ deletedAt: new Date() }),
    );
    await setActiveLine({ deletedAt: null });

    await createWhile(
      { sellOrderLineId: activeLine.id },
      `La Línea de pedido de venta ${activeLine.id} es una devolución`,
      async () => setActiveLine({ pendingQuantity: -5, quantity: -5 }),
    );
    await setActiveLine({ pendingQuantity: activeLine.pendingQuantity, quantity: activeLine.quantity });

    await createWhile(
      { sellOrderLineId: activeLine.id },
      `El Pedido de venta de la Línea ${activeLine.id} está eliminado`,
      async () => setSellOrderDeletedAt(new Date()),
    );
    await setSellOrderDeletedAt(null);

    await createWhile(
      { sellOrderLineId: activeLine.id },
      SELL_ORDER_LINE_NOT_OF_PART_MESSAGE(activeLine.id, getPartIdOfLine(activeLine)),
      async () => setActiveLine({ partReferenceId: otherPartReference.id }),
    );
    await setActiveLine({ partReferenceId: activeLine.partReferenceId });

    // Opened by its URL, a line without part leaves the part to pick, but no part is the one of the line
    const customLineMessage = SELL_ORDER_LINE_NOT_OF_PART_MESSAGE(customLine.id, otherPart.id);
    await workflowCreateProductionOrder(page, { part: otherPart, sellOrderLineId: customLine.id }, customLineMessage);
    expectRejectedMutation({
      code: "BAD_REQUEST",
      message: customLineMessage,
      procedurePath: "productionOrder.create",
    });

    await createWhile(
      { part: otherPart, sellOrderLineId: customLine.id },
      `Línea de pedido de venta ${customLine.id} no encontrada`,
      async () => {
        await db.delete(dbTableSellOrderLine).where(eq(dbTableSellOrderLine.id, customLine.id));
      },
      "NOT_FOUND",
    );

    expect(await getNewProductionOrders()).toEqual(productionOrdersBefore);
  });
});

test("urgent production orders are tinted and their urgency can be edited", async ({ page }) => {
  const urgentProductionOrder = mockProductionOrders.find((productionOrder) => productionOrder.urgent)!;
  const regularProductionOrder = (await getProductionOrdersByStatuses([ProductionOrderStatus.Pending])).find(
    (productionOrder) => !productionOrder.urgent,
  )!;

  const checkboxUrgent = page.getByTestId(FORM_PRODUCTION_ORDER_URGENT_TEST_ID);
  const getRow = (productionOrderId: number) => getTableRowByTestId(tableProductionOrders, productionOrderId);
  const submitUrgent = async (productionOrderId: number, urgent: boolean) => {
    await page.goto(`/production-order/${productionOrderId}`);
    await assertFormLoaded(page);
    await expect(checkboxUrgent).toBeChecked({ checked: !urgent });
    await checkboxUrgent.click();
    await page.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expectSingleSuccessToast(page, PRODUCTION_ORDER_EDITED_MESSAGE);
    expect((await getProductionOrderById(productionOrderId))?.urgent).toBe(urgent);
  };

  await test.step("mark a production order as urgent", async () => {
    await setUserMode(page, UserMode.Admin);
    await submitUrgent(regularProductionOrder.id, true);
    await gotoProductionOrdersWithStatuses(page, [ProductionOrderStatus.Pending]);
    await expect(getRow(regularProductionOrder.id)).toHaveAttribute("data-variant", "urgent");
  });

  await test.step("mark a production order as not urgent", async () => {
    await submitUrgent(urgentProductionOrder.id, false);
    await gotoProductionOrdersWithStatuses(page, [ProductionOrderStatus.Pending]);
    await expect(getRow(urgentProductionOrder.id)).not.toHaveAttribute("data-variant", "urgent");
  });
});

test("an expanded production order hides its empty Notas, Notas del Artículo and Unidades fabricadas", async ({
  page,
  db,
}) => {
  const isProduced = (productionOrder: BaseProductionOrder) =>
    mockPartProduction.some(({ productionOrderId }) => productionOrderId === productionOrder.id);
  const hasPartNotes = (productionOrder: BaseProductionOrder) =>
    mockParts.find((part) => part.id === productionOrder.partId)!.notes !== null;
  const activeProductionOrders = mockProductionOrders.filter(({ deletedAt }) => deletedAt === null);
  const emptyProductionOrder = activeProductionOrders.find((po) => !isProduced(po) && !hasPartNotes(po))!;
  const fullProductionOrder = activeProductionOrders.find(
    (po) => po.notes !== null && isProduced(po) && hasPartNotes(po),
  )!;
  expect(
    emptyProductionOrder,
    "Wrong test set up: Some order should be unproduced and of a part without notes",
  ).toBeDefined();
  expect(fullProductionOrder, "Wrong test set up: Some order should be produced and have notes").toBeDefined();
  await db
    .update(dbTableProductionOrder)
    .set({ notes: null })
    .where(eq(dbTableProductionOrder.id, emptyProductionOrder.id));

  await gotoProductionOrdersWithStatuses(page, Object.values(ProductionOrderStatus));
  for (const [productionOrder, visible] of [
    [emptyProductionOrder, false],
    [fullProductionOrder, true],
  ] as const) {
    await test.step(`order ${productionOrder.id} ${visible ? "shows" : "hides"} them`, async () => {
      await getTableRowByTestId(tableProductionOrders, productionOrder.id).getByTestId(BUTTON_EXPANDER_TEST_ID).click();
      const subrow = getTableSubrowById(tableProductionOrders, productionOrder.id);
      await expect(getFormInputByLabel(subrow, UNITS_TO_PRODUCE_LABEL)).toBeVisible();
      await expect(getFormInputByLabel(subrow, NOTES_LABEL, InputElementType.Textarea)).toBeVisible({ visible });
      await expect(getFormInputByLabel(subrow, PART_NOTES_LABEL, InputElementType.Textarea)).toBeVisible({ visible });
      await expect(getFormInputByLabel(subrow, UNITS_PRODUCED_LABEL)).toBeVisible({ visible });
    });
  }
});

test(
  "hovering a production order shows the blueprints of its part beside the table until one is clicked",
  { annotation: TestAnnotations.ResetBlueprints },
  async ({ page }) => {
    const productionOrders = await getProductionOrders();
    const getFirstBlueprint = (productionOrder: BaseProductionOrder) =>
      mockBlueprints.find((blueprint) => blueprint.partId === productionOrder.partId);
    const productionOrderWithBlueprints = productionOrders.find(getFirstBlueprint)!;
    const productionOrderWithoutBlueprints = productionOrders.find(
      (productionOrder) => !getFirstBlueprint(productionOrder),
    )!;
    const rowWithBlueprints = getTableRowByTestId(tableProductionOrders, productionOrderWithBlueprints.id);
    const rowWithoutBlueprints = getTableRowByTestId(tableProductionOrders, productionOrderWithoutBlueprints.id);
    const cardBlueprint = page.getByTestId(
      getCardBlueprintTestId(getFirstBlueprint(productionOrderWithBlueprints)!.id),
    );
    const noBlueprints = page.getByText(BLUEPRINTS_EMPTY_MESSAGE);

    await page.goto("/production-order");
    await tableProductionOrders.getByTestId(getButtonClearFilterTestId("statuses")).click();

    await test.step("hovering a row shows its blueprints", async () => {
      await rowWithBlueprints.hover();
      await expect(cardBlueprint).toBeVisible();
      await rowWithoutBlueprints.hover();
      await expect(noBlueprints).toBeVisible();
    });

    await test.step("clicking a button of a row does not pin it", async () => {
      await rowWithBlueprints.getByTestId(BUTTON_EXPANDER_TEST_ID).click();
      await expect(rowWithBlueprints).not.toHaveAttribute("data-selected");
      await rowWithBlueprints.getByTestId(BUTTON_EXPANDER_TEST_ID).click();
    });

    await test.step("clicking a row pins its blueprints, and hovering other rows no longer changes them", async () => {
      await rowWithBlueprints.getByTestId("dimension").click();
      await expect(rowWithBlueprints).toHaveAttribute("data-selected");
      await expect(cardBlueprint).toBeVisible();
      await rowWithoutBlueprints.hover();
      await expect(rowWithoutBlueprints).not.toHaveAttribute("data-selected");
      await expect(noBlueprints).not.toBeVisible();
      await expect(cardBlueprint).toBeVisible();
    });

    await test.step("pinching the pinned blueprint zooms it in and out", async () => {
      const pdfViewer = cardBlueprint.getByTestId(PDF_VIEWER_TEST_ID);
      await expect(pdfViewer).toHaveAttribute("data-scale", String(DEFAULT_PDF_SCALE));
      await workflowPinch(page, pdfViewer, 100, 200);
      await expect(pdfViewer).toHaveAttribute("data-scale", String(DEFAULT_PDF_SCALE * 2));
      await workflowPinch(page, pdfViewer, 200, 100);
      await expect(pdfViewer).toHaveAttribute("data-scale", String(DEFAULT_PDF_SCALE));
    });

    await test.step("clicking another row moves the pin", async () => {
      await rowWithoutBlueprints.getByTestId("dimension").click();
      await expect(rowWithBlueprints).not.toHaveAttribute("data-selected");
      await expect(rowWithoutBlueprints).toHaveAttribute("data-selected");
      await expect(noBlueprints).toBeVisible();
    });

    await test.step("clicking the pinned row again unpins it and hovering works again", async () => {
      await rowWithoutBlueprints.getByTestId("dimension").click();
      await expect(rowWithoutBlueprints).not.toHaveAttribute("data-selected");
      await expect(noBlueprints).toBeVisible();
      await rowWithBlueprints.hover();
      await expect(cardBlueprint).toBeVisible();
    });

    await test.step("a row loaded under a resting mouse shows its blueprints once the mouse moves", async () => {
      const getPartDescription = (productionOrder: BaseProductionOrder) =>
        mockParts.find((part) => part.id === productionOrder.partId)!.description;
      // An accessor column without an id takes its header as id
      const inputFilterDescription = tableProductionOrders.getByTestId(getInputFilterTestId(DESCRIPTION_LABEL));
      const firstRow = getTableRows(tableProductionOrders).first();

      await inputFilterDescription.fill(getPartDescription(productionOrderWithoutBlueprints));
      await expect(rowWithBlueprints).toHaveCount(0);
      await firstRow.hover();
      await expect(noBlueprints).toBeVisible();
      const pointer = await getElementCenter(firstRow);

      await inputFilterDescription.fill(getPartDescription(productionOrderWithBlueprints));
      await expect(rowWithBlueprints).toBeVisible();
      await expect(cardBlueprint).not.toBeVisible();
      await page.mouse.move(pointer.x + 1, pointer.y);
      await expect(cardBlueprint).toBeVisible();
    });

    await test.step("a blueprint position the shown files no longer reach shows the last one", async () => {
      const getBlueprints = (productionOrder: BaseProductionOrder) =>
        mockBlueprints.filter((blueprint) => blueprint.partId === productionOrder.partId);
      const orderWithTwo = productionOrders.find((productionOrder) => getBlueprints(productionOrder).length === 2)!;
      const orderWithOne = productionOrders.find((productionOrder) => getBlueprints(productionOrder).length === 1)!;
      const [first, second] = getBlueprints(orderWithTwo).map(({ id }) => page.getByTestId(getCardBlueprintTestId(id)));
      const only = page.getByTestId(getCardBlueprintTestId(getBlueprints(orderWithOne)[0].id));

      await page.goto("/production-order");
      await tableProductionOrders.getByTestId(getButtonClearFilterTestId("statuses")).click();
      await getTableRowByTestId(tableProductionOrders, orderWithTwo.id).getByTestId("dimension").click();
      await page.getByTestId(BUTTON_NEXT_FILE_TEST_ID).click();
      await expect(second).toBeVisible();
      await page.getByTestId(BUTTON_PREVIOUS_FILE_TEST_ID).click();
      await expect(first).toBeVisible();
      await page.getByTestId(BUTTON_PREVIOUS_FILE_TEST_ID).click();
      await expect(second).toBeVisible();
      await getTableRowByTestId(tableProductionOrders, orderWithOne.id).getByTestId("dimension").click();
      await expect(only).toBeVisible();

      await getTableRowByTestId(tableProductionOrders, orderWithTwo.id).getByTestId("dimension").click();
      await expect(second).toBeVisible();
      await openAndConfirmAlertDialog(
        page,
        second.getByTestId(BUTTON_DELETE_TEST_ID),
        DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
      );
      await expect(first).toBeVisible();
    });
  },
);

for (const [index, { userMode, machineId }] of [
  { userMode: UserMode.User, machineId: undefined },
  { userMode: UserMode.Machine, machineId: mockMachines[0].id },
].entries()) {
  test(`as ${userMode}, a production order can be edited, deleted and restored`, async ({ page }) => {
    const productionOrder = (await getProductionOrdersByStatuses([ProductionOrderStatus.Pending])).filter(
      ({ urgent }) => !urgent,
    )[index];
    await setUserMode(page, userMode, machineId);

    await page.goto(`/production-order/${productionOrder.id}`);
    await assertFormLoaded(page);
    await page.getByTestId(FORM_PRODUCTION_ORDER_URGENT_TEST_ID).click();
    await page.getByTestId(BUTTON_SUBMIT_TEST_ID).click();
    await expectSingleSuccessToast(page, PRODUCTION_ORDER_EDITED_MESSAGE);
    expect((await getProductionOrderById(productionOrder.id))?.urgent).toBe(true);

    await gotoProductionOrdersWithStatuses(page, [ProductionOrderStatus.Pending]);
    await expect(
      getTableRowByTestId(tableProductionOrders, productionOrder.id).getByTestId(BUTTON_EDIT_TEST_ID),
    ).toBeVisible();
    await expect(
      getTableRowByTestId(tableProductionOrders, productionOrder.id).getByTestId(BUTTON_RESTORE_TEST_ID),
    ).toHaveCount(0);
    await workflowDeleteProductionOrder(page, productionOrder.id);
    await workflowRestoreProductionOrder(page, productionOrder.id);
  });
}
