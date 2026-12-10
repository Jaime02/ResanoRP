import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { eq } from "drizzle-orm";

import { getMachineById } from "@/db/functions/machine";
import { getPartById } from "@/db/functions/part";
import { getProductionOrderById, getProductionOrderProducedQuantity } from "@/db/functions/production-order";
import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineById } from "@/db/functions/sell-order-line";
import { dbTableMachine, dbTableMachineProductionOrderQueue, dbTablePart, dbTableProductionOrder } from "@/db/schema";
import { formatDate } from "@/lib/formatters";
import { getNumericPartWidth, isMachineCompatible } from "@/lib/machine";
import { getTagClientText } from "@/lib/part-tag";
import {
  BUTTON_ADD_PRODUCTION_ORDER_TO_MACHINE_QUEUE_TEST_ID,
  BUTTON_CLOSE_TEST_ID,
  BUTTON_CONFIRM_STOP_PRODUCTION_ORDER_TEST_ID,
  BUTTON_DIALOG_TRIGGER_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  BUTTON_FULL_SCREEN_TEST_ID,
  BUTTON_MOVE_PRODUCTION_ORDER_TO_QUEUE_START_TEST_ID,
  BUTTON_PRINT_TAG_STOP_PRODUCTION_ORDER_TEST_ID,
  BUTTON_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
  BUTTON_START_PRODUCTION_ORDER_TEST_ID,
  DIALOG_CONTENT_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
  PDF_VIEWER_TEST_ID,
  TABLE_MACHINE_AVAILABLE_PRODUCTION_ORDERS_TEST_ID,
} from "@/lib/test-ids";
import {
  CLIENT_LABEL,
  EXIT_FULL_SCREEN_LABEL,
  FULL_SCREEN_LABEL,
  NOTES_LABEL,
  QUANTITY_LABEL,
} from "@/messages/common";
import { PART_NOTES_LABEL } from "@/messages/part";
import {
  NEXT_PRODUCTION_ORDER_STARTS_ON_STOP_MESSAGE,
  NO_AVAILABLE_PRODUCTION_ORDERS_MESSAGE,
  PRODUCTION_ORDER_EDITED_MESSAGE,
  PRODUCTION_ORDER_PRIORITIZED_MESSAGE,
  PRODUCTION_ORDER_QUEUED_MESSAGE,
  PRODUCTION_ORDER_REMOVED_FROM_QUEUE_MESSAGE,
  PRODUCTION_ORDER_STOPPED_MESSAGE,
  UNITS_PRODUCED_LABEL,
  UNITS_TO_PRODUCE_LABEL,
} from "@/messages/production-order";
import { DELIVERY_LABEL, SELL_ORDER_LABEL } from "@/messages/sell-order";
import { ASSIGNABLE_PRODUCTION_ORDER_STATUSES, ProductionOrderStatus } from "@/schemas/production-order";
import {
  MOCK_INITIAL_DATE,
  mockBlueprints,
  mockMachineProductionOrderQueues,
  mockMachines,
  mockPartReferences,
  mockParts,
  mockProductionOrders,
  mockSellOrderLines,
  mockSellOrders,
} from "@/tests/mock-data";
import { expectAllDisabled, getTestId } from "@/tests/utils/components";
import { openAndCancelAlertDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { InputElementType, getFormInputByLabel } from "@/tests/utils/components/form";
import {
  getTableNoDataRow,
  getTableRowByPosition,
  getTableRowByTestId,
  getTableRows,
} from "@/tests/utils/components/table";
import { expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { getMachineProductionOrderQueue, getProductionOrderAssignedMachines } from "@/tests/utils/db-readers";
import { TestAnnotations, inAnotherTab, test } from "@/tests/utils/fixtures";
import {
  getMockClientById,
  getMockProducedProductionOrderStatus,
  getMockUnstartedProductionOrdersWithoutQuantity,
  getProductionOrdersByStatuses,
} from "@/tests/utils/mock-data-utils";
import { holdSyncWhile } from "@/tests/utils/powersync";
import { holdRequestWhile } from "@/tests/utils/trpc";
import {
  assertProductionOrderStopped,
  getActiveProductionOrder,
  getProductionLocators,
  getQueueActionButtons,
  getProductionOrderClientName,
  getQueuedProductionOrderIds,
  workflowConfirmStopWithoutTag,
  workflowFillProducedQuantity,
  workflowOpenProduction,
  workflowOpenStopDialog,
  workflowPrintStopProductionOrderTag,
  workflowRunProductionOrderOnMachines,
  workflowStartProductionOrderFromQueue,
  workflowStopActiveProductionOrder,
} from "@/tests/workflows/production";
import { expectTagField, getTagSellOrderText } from "@/tests/workflows/tag";
import type { BaseMachine } from "@/types/machine";

const getMockQueue = (machine: BaseMachine) =>
  mockMachineProductionOrderQueues.filter((queue) => queue.machineId === machine.id);
const activeMachines = mockMachines.filter((machine) => machine.deletedAt === null);
// Máquinas working on an Orden de producción while others wait in their queue
const busyMachines = activeMachines.filter(
  (machine) => machine.activeProductionOrderId !== null && getMockQueue(machine).length > 1,
);
const idleMachines = activeMachines.filter((machine) => machine.activeProductionOrderId === null);

let formMachineProductionOrder: Locator;
let dialogContentStopProductionOrder: Locator;
let dialogContentNoTagPrinted: Locator;
let dialogContentMachineProductionOrderQueue: Locator;
let tableMachineProductionOrderQueue: Locator;
let inputProducedQuantity: Locator;

test.beforeEach(({ page }) => {
  ({
    dialogContentMachineProductionOrderQueue,
    dialogContentNoTagPrinted,
    dialogContentStopProductionOrder,
    formMachineProductionOrder,
    inputProducedQuantity,
    tableMachineProductionOrderQueue,
  } = getProductionLocators(page));
});

test(
  "work on the production orders of the machines",
  { annotation: [TestAnnotations.UserModeMachine, TestAnnotations.ResetTags] },
  async ({ page, toasts }) => {
    expect(busyMachines.length, "Wrong test set up: Some Máquina should work with others queued").toBeGreaterThan(0);

    for (const userMachine of busyMachines) {
      const machineProductionOrderQueue = await getMachineProductionOrderQueue(userMachine.id);
      const activeProductionOrderId = (await getMachineById(userMachine.id))!.activeProductionOrderId!;
      const queuedProductionOrder = machineProductionOrderQueue.find((po) => po.id !== activeProductionOrderId)!;
      expect(queuedProductionOrder).toBeDefined();

      await test.step(`update the production order of ${userMachine.name}`, async () => {
        await workflowOpenProduction(page, userMachine);

        const dbProductionOrder = await getActiveProductionOrder(userMachine);

        const inputClient = getFormInputByLabel(formMachineProductionOrder, CLIENT_LABEL, InputElementType.Input);
        await expect(inputClient).toHaveValue(await getProductionOrderClientName(dbProductionOrder));
        const partNotes = mockParts.find((part) => part.id === dbProductionOrder.partId)!.notes;
        const inputPartNotes = getFormInputByLabel(page, PART_NOTES_LABEL, InputElementType.Textarea);
        await (partNotes === null
          ? expect(inputPartNotes).toHaveCount(0)
          : expect(inputPartNotes).toHaveValue(partNotes));
        const producedQuantity = await getProductionOrderProducedQuantity(dbProductionOrder.id);
        expect(producedQuantity, "Wrong test set up: The active order should have produced units").toBeGreaterThan(0);
        await expect(getFormInputByLabel(formMachineProductionOrder, UNITS_PRODUCED_LABEL)).toHaveValue(
          String(producedQuantity),
        );

        const newNotes = `Updated production order notes of ${userMachine.name}`;
        const inputNotes = getFormInputByLabel(formMachineProductionOrder, NOTES_LABEL, InputElementType.Textarea);
        await expect(inputNotes).toBeVisible();
        await expect(inputNotes).toHaveValue(dbProductionOrder.notes ?? "");

        await inputNotes.clear();
        await inputNotes.fill(newNotes);
        await inputNotes.blur();

        await expectSingleSuccessToast(page, PRODUCTION_ORDER_EDITED_MESSAGE);

        const updatedDbProductionOrder = await getProductionOrderById(dbProductionOrder.id);
        expect(updatedDbProductionOrder).toBeDefined();
        expect(updatedDbProductionOrder!.notes).toBe(newNotes);
      });

      await test.step(`move to the queue start a production order of ${userMachine.name}`, async () => {
        const lastProductionOrderInQueue = machineProductionOrderQueue[machineProductionOrderQueue.length - 1];

        const buttonDialogTriggerMachineProductionOrderQueue = page.getByTestId(
          BUTTON_DIALOG_TRIGGER_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
        );
        await buttonDialogTriggerMachineProductionOrderQueue.click();

        await expect(dialogContentMachineProductionOrderQueue).toBeVisible();
        await expect(tableMachineProductionOrderQueue).toBeVisible();

        // Assert that the production orders are displayed in the queue
        const tableRows = await getTableRows(tableMachineProductionOrderQueue).all();
        expect(tableRows.length).toBe(machineProductionOrderQueue.length);
        expect(new Set(await Promise.all(tableRows.map(async (row) => getTestId(row))))).toEqual(
          new Set(machineProductionOrderQueue.map((item) => item.id)),
        );

        const rowToMove = getTableRowByTestId(tableMachineProductionOrderQueue, lastProductionOrderInQueue.id);
        await expect(rowToMove).toBeVisible();

        const expectQueueActionsDisabled = async () =>
          expectAllDisabled(getQueueActionButtons(tableMachineProductionOrderQueue));
        // Disabled before the server answers, and still after it has, until this page syncs the change
        await holdSyncWhile({
          page,
          send: async () =>
            holdRequestWhile({
              page,
              procedurePath: "machineProductionOrderQueue.moveProductionOrderToMachineQueueStart",
              send: async () => rowToMove.getByTestId(BUTTON_MOVE_PRODUCTION_ORDER_TO_QUEUE_START_TEST_ID).click(),
              meanwhile: expectQueueActionsDisabled,
            }),
          meanwhile: expectQueueActionsDisabled,
        });
        await expectSingleSuccessToast(page, PRODUCTION_ORDER_PRIORITIZED_MESSAGE);

        const dbUpdatedMachineProductionOrdersQueue = await getMachineProductionOrderQueue(userMachine.id);
        expect(dbUpdatedMachineProductionOrdersQueue.length).toBe(machineProductionOrderQueue.length);
        expect(dbUpdatedMachineProductionOrdersQueue[0].id).toBe(lastProductionOrderInQueue.id);

        expect(await getTestId(getTableRowByPosition(tableMachineProductionOrderQueue, 0))).toBe(
          lastProductionOrderInQueue.id,
        );

        // The active one has to be stopped to record what was produced, not removed from the queue
        await expect(
          getTableRowByTestId(tableMachineProductionOrderQueue, activeProductionOrderId).getByTestId(
            BUTTON_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
          ),
        ).toBeDisabled();
      });

      await test.step(`cancel stopping the production order of ${userMachine.name} when no tag has been printed`, async () => {
        await workflowOpenProduction(page, userMachine);
        const producedQuantityBefore = await getProductionOrderProducedQuantity(activeProductionOrderId);

        await workflowOpenStopDialog(page);
        await inputProducedQuantity.fill("1");
        await expect(inputProducedQuantity).toHaveValue("1");

        await dialogContentStopProductionOrder.getByTestId(BUTTON_CONFIRM_STOP_PRODUCTION_ORDER_TEST_ID).click();

        await expect(dialogContentNoTagPrinted).toBeVisible();
        await dialogContentNoTagPrinted.getByTestId(BUTTON_CLOSE_TEST_ID).click();

        // Only the warning is closed, the stop dialog keeps the filled in quantity
        await expect(dialogContentNoTagPrinted).toBeHidden();
        await expect(dialogContentStopProductionOrder).toBeVisible();
        await expect(inputProducedQuantity).toHaveValue("1");
        await expect(toasts).toHaveCount(0);

        expect((await getMachineById(userMachine.id))?.activeProductionOrderId).toBe(activeProductionOrderId);
        expect(await getProductionOrderProducedQuantity(activeProductionOrderId)).toBe(producedQuantityBefore);
      });

      await test.step(`stop the production order of ${userMachine.name} without producing or with an empty quantity, no tag is required`, async () => {
        await workflowOpenProduction(page, userMachine);
        const producedQuantityBefore = await getProductionOrderProducedQuantity(activeProductionOrderId);

        await workflowOpenStopDialog(page);

        // A tag cannot be printed without produced units
        const printTagButton = dialogContentStopProductionOrder.getByTestId(
          BUTTON_PRINT_TAG_STOP_PRODUCTION_ORDER_TEST_ID,
        );
        await expect(printTagButton).toBeDisabled();
        await inputProducedQuantity.fill("0");
        await expect(inputProducedQuantity).toHaveValue("0");
        await expect(printTagButton).toBeDisabled();

        // An empty quantity is stopped as nothing produced
        await inputProducedQuantity.clear();
        await expect(inputProducedQuantity).toHaveValue("");
        await expect(printTagButton).toBeDisabled();

        await dialogContentStopProductionOrder.getByTestId(BUTTON_CONFIRM_STOP_PRODUCTION_ORDER_TEST_ID).click();

        await expect(dialogContentNoTagPrinted).toBeHidden();
        await expect(dialogContentStopProductionOrder).toBeHidden();

        await expectSingleSuccessToast(page, PRODUCTION_ORDER_STOPPED_MESSAGE);

        expect((await getMachineById(userMachine.id))?.activeProductionOrderId).toBeNull();
        expect(await getProductionOrderProducedQuantity(activeProductionOrderId)).toBe(producedQuantityBefore);
        // A stopped production order stays in the queue of the machine
        expect(await getQueuedProductionOrderIds(userMachine.id)).toContain(activeProductionOrderId);
      });

      await test.step(`stop the production order of ${userMachine.name}, produce less than the pending quantity`, async () => {
        await workflowStartProductionOrderFromQueue(page, userMachine, activeProductionOrderId);
        const dbProductionOrder = await getActiveProductionOrder(userMachine);
        const producedQuantityBefore = await getProductionOrderProducedQuantity(dbProductionOrder.id);
        const producedQuantity = Math.floor(((dbProductionOrder.quantity ?? 0) - producedQuantityBefore) / 2);
        expect(producedQuantity, "Wrong test set up: At least 2 units should be pending").toBeGreaterThan(0);

        await workflowStopActiveProductionOrder(page, {
          expectedStatus: ProductionOrderStatus.Pending,
          machine: userMachine,
          producedQuantity,
        });
      });

      await test.step(`start another production order of ${userMachine.name}, which stops the active one producing the whole remaining quantity`, async () => {
        await workflowStartProductionOrderFromQueue(page, userMachine, activeProductionOrderId);
        const dbProductionOrder = await getActiveProductionOrder(userMachine);

        await page.getByTestId(BUTTON_DIALOG_TRIGGER_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID).click();
        await getTableRowByTestId(tableMachineProductionOrderQueue, queuedProductionOrder.id)
          .getByTestId(BUTTON_START_PRODUCTION_ORDER_TEST_ID)
          .click();
        // The active one has to be stopped first to record what was produced
        await expect(dialogContentMachineProductionOrderQueue).toBeHidden();
        await expect(dialogContentStopProductionOrder).toBeVisible();
        await expect(
          dialogContentStopProductionOrder.getByText(
            NEXT_PRODUCTION_ORDER_STARTS_ON_STOP_MESSAGE(queuedProductionOrder.id),
          ),
        ).toBeVisible();
        expect((await getMachineById(userMachine.id))?.activeProductionOrderId).toBe(activeProductionOrderId);

        const producedQuantityBefore = await getProductionOrderProducedQuantity(dbProductionOrder.id);
        const producedQuantity = (dbProductionOrder.quantity ?? 0) - producedQuantityBefore;
        await workflowFillProducedQuantity(page, producedQuantity);

        // The tag of an Orden de producción of a Pedido names it and its Cliente
        expect(dbProductionOrder.sellOrderLineId, "Wrong test set up: the order should be of a Pedido").not.toBeNull();
        const sellOrderLine = (await getSellOrderLineById(dbProductionOrder.sellOrderLineId!))!;
        const sellOrder = (await getSellOrderById(sellOrderLine.sellOrderId))!;
        const [tag, ...otherTags] = await workflowPrintStopProductionOrderTag(page, dbProductionOrder.id);
        expect(otherTags).toEqual([]);
        expect(tag).toContain(getTagClientText(await getProductionOrderClientName(dbProductionOrder)));
        expectTagField(tag, DELIVERY_LABEL, formatDate(sellOrderLine.requestedDeliveryDate));
        expect(tag).toContain(
          getTagSellOrderText(sellOrder.clientReference ?? String(sellOrder.id), producedQuantity, 1),
        );

        const confirmStopButton = dialogContentStopProductionOrder.getByTestId(
          BUTTON_CONFIRM_STOP_PRODUCTION_ORDER_TEST_ID,
        );
        await confirmStopButton.click();

        // The tag has already been printed, so the production order is stopped without asking for confirmation
        await expect(dialogContentNoTagPrinted).toBeHidden();

        await assertProductionOrderStopped(page, {
          expectedStatus: getMockProducedProductionOrderStatus(dbProductionOrder.id),
          machine: userMachine,
          nextProductionOrderId: queuedProductionOrder.id,
          producedQuantity,
          producedQuantityBefore,
          productionOrder: dbProductionOrder,
        });
      });

      await test.step(`stop the production order of ${userMachine.name}, produce more than the pending quantity`, async () => {
        const dbProductionOrder = await getActiveProductionOrder(userMachine);
        expect(dbProductionOrder.id).toBe(queuedProductionOrder.id);
        const producedQuantityBefore = await getProductionOrderProducedQuantity(dbProductionOrder.id);
        // Nothing produced yet, so the field is hidden. Checked once the screen shows this order, it is hidden while loading too
        expect(producedQuantityBefore, "Wrong test set up: The queued order should have nothing produced").toBe(0);
        await expect(getFormInputByLabel(formMachineProductionOrder, UNITS_TO_PRODUCE_LABEL)).toHaveValue(
          String(dbProductionOrder.quantity),
        );
        await expect(getFormInputByLabel(formMachineProductionOrder, UNITS_PRODUCED_LABEL)).toHaveCount(0);

        await workflowStopActiveProductionOrder(page, {
          expectedStatus: getMockProducedProductionOrderStatus(dbProductionOrder.id),
          machine: userMachine,
          producedQuantity: ((dbProductionOrder.quantity ?? 0) - producedQuantityBefore) * 2,
        });
      });
    }
  },
);

test("a stop keeps what was produced when the production order picked to start next leaves the queue meanwhile", async ({
  page,
}) => {
  const [machine] = busyMachines;
  const nextProductionOrderId = getMockQueue(machine).find(
    (queue) => queue.productionOrderId !== machine.activeProductionOrderId,
  )!.productionOrderId;

  await workflowOpenProduction(page, machine);
  const productionOrder = await getActiveProductionOrder(machine);
  const producedQuantityBefore = await getProductionOrderProducedQuantity(productionOrder.id);

  await page.getByTestId(BUTTON_DIALOG_TRIGGER_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID).click();
  await dialogContentMachineProductionOrderQueue.getByTestId(BUTTON_CLOSE_TEST_ID).click();
  // With an active Orden de producción, closing the queue stays on the panel
  await expect(dialogContentMachineProductionOrderQueue).toBeHidden();
  await expect(page).toHaveURL(/\/production$/);

  await page.getByTestId(BUTTON_DIALOG_TRIGGER_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID).click();
  await getTableRowByTestId(tableMachineProductionOrderQueue, nextProductionOrderId)
    .getByTestId(BUTTON_START_PRODUCTION_ORDER_TEST_ID)
    .click();
  await expect(
    dialogContentStopProductionOrder.getByText(NEXT_PRODUCTION_ORDER_STARTS_ON_STOP_MESSAGE(nextProductionOrderId)),
  ).toBeVisible();

  await inAnotherTab(page, async (anotherPage) => {
    await anotherPage.goto("/production");
    await anotherPage.getByTestId(BUTTON_DIALOG_TRIGGER_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID).click();
    await openAndConfirmAlertDialog(
      anotherPage,
      getTableRowByTestId(
        getProductionLocators(anotherPage).tableMachineProductionOrderQueue,
        nextProductionOrderId,
      ).getByTestId(BUTTON_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID),
      DIALOG_CONTENT_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
    );
    await expectSingleSuccessToast(anotherPage, PRODUCTION_ORDER_REMOVED_FROM_QUEUE_MESSAGE);
  });
  expect(await getQueuedProductionOrderIds(machine.id)).not.toContain(nextProductionOrderId);

  const producedQuantity = (productionOrder.quantity ?? 0) - producedQuantityBefore;
  await workflowFillProducedQuantity(page, producedQuantity);
  await dialogContentStopProductionOrder.getByTestId(BUTTON_CONFIRM_STOP_PRODUCTION_ORDER_TEST_ID).click();
  await workflowConfirmStopWithoutTag(page);

  await assertProductionOrderStopped(page, {
    expectedStatus: getMockProducedProductionOrderStatus(productionOrder.id),
    machine,
    producedQuantity,
    producedQuantityBefore,
    productionOrder,
  });
});

test(
  "the tag of a production order without a sell order names the client of the only reference of its part",
  { annotation: TestAnnotations.ResetTags },
  async ({ db, page }) => {
    const machine = idleMachines.find((idleMachine) => getMockQueue(idleMachine).length === 0)!;
    const getPartReferences = (partId: number) =>
      mockPartReferences.filter((partReference) => partReference.partId === partId && partReference.deletedAt === null);
    const activeParts = mockParts.filter((part) => part.deletedAt === null);
    const partWithClientReference = activeParts.find((part) => {
      const partReferences = getPartReferences(part.id);
      return partReferences.length === 1 && partReferences[0].clientId !== null;
    })!;
    const partWithReferences = activeParts.find((part) => getPartReferences(part.id).length > 1)!;
    expect(
      [machine, partWithClientReference, partWithReferences],
      "Wrong test set up: an idle Máquina, an Artículo with a single Referencia of a Cliente and an Artículo with " +
        "several Referencias are needed",
    ).not.toContain(undefined);
    const producedQuantity = 4;

    for (const { part, clientName } of [
      {
        clientName: getMockClientById(getPartReferences(partWithClientReference.id)[0].clientId!)!.name,
        part: partWithClientReference,
      },
      // With several Referencias, the Cliente is not known
      { clientName: undefined, part: partWithReferences },
    ]) {
      await test.step(`the tag of a production order of ${part.description}`, async () => {
        const [productionOrder] = await db
          .insert(dbTableProductionOrder)
          .values({ createdAt: MOCK_INITIAL_DATE, partId: part.id, quantity: producedQuantity * 2 })
          .returning();
        await workflowRunProductionOrderOnMachines(page, productionOrder.id, [machine]);
        await workflowOpenProduction(page, machine);
        await workflowOpenStopDialog(page);
        await workflowFillProducedQuantity(page, producedQuantity);

        const [tag, ...otherTags] = await workflowPrintStopProductionOrderTag(page, productionOrder.id);
        expect(otherTags).toEqual([]);
        if (clientName === undefined) expectTagField(tag, CLIENT_LABEL, null);
        else expect(tag).toContain(getTagClientText(clientName));
        expectTagField(tag, DELIVERY_LABEL, null);
        expectTagField(tag, QUANTITY_LABEL, producedQuantity);
        expect(tag).not.toContain(SELL_ORDER_LABEL);

        await dialogContentStopProductionOrder.getByTestId(BUTTON_CONFIRM_STOP_PRODUCTION_ORDER_TEST_ID).click();
        await assertProductionOrderStopped(page, {
          expectedStatus: ProductionOrderStatus.Pending,
          machine,
          producedQuantity,
          producedQuantityBefore: 0,
          productionOrder,
        });
      });
    }
  },
);

test("start the queued production orders of the idle machines and work on the ones without a quantity", async ({
  page,
}) => {
  await test.step("start every queued production order of the machines with no active production order", async () => {
    const idleMachinesWithQueue = idleMachines.filter((machine) => getMockQueue(machine).length > 0);
    expect(idleMachinesWithQueue.length, "Wrong test set up: Some idle Máquina should have a queue").toBeGreaterThan(0);

    for (const machine of idleMachinesWithQueue) {
      for (const queue of getMockQueue(machine)) {
        await workflowStartProductionOrderFromQueue(page, machine, queue.productionOrderId);

        // Stopping it without producing keeps it queued for the next one
        await workflowStopActiveProductionOrder(page, {
          expectedStatus: ProductionOrderStatus.Pending,
          machine,
          producedQuantity: 0,
        });
      }
    }
  });

  const machinesWithoutQueue = idleMachines.filter((machine) => getMockQueue(machine).length === 0);
  expect(machinesWithoutQueue.length, "Wrong test set up: Some Máquina should be idle").toBeGreaterThan(0);

  for (const [index, productionOrder] of getMockUnstartedProductionOrdersWithoutQuantity().entries()) {
    const machine = machinesWithoutQueue[index % machinesWithoutQueue.length];
    await workflowRunProductionOrderOnMachines(page, productionOrder.id, [machine]);

    await test.step(`stop ${productionOrder.id} without producing, it is still pending`, async () => {
      await workflowStopActiveProductionOrder(page, {
        expectedStatus: ProductionOrderStatus.Pending,
        machine,
        producedQuantity: 0,
      });
    });

    await test.step(`stop ${productionOrder.id} after producing, it is completed`, async () => {
      await workflowStartProductionOrderFromQueue(page, machine, productionOrder.id);
      await workflowStopActiveProductionOrder(page, {
        expectedStatus: getMockProducedProductionOrderStatus(productionOrder.id),
        machine,
        producedQuantity: 4,
      });
    });
  }
});

test("work on a production order running on several machines", async ({ page }) => {
  expect(idleMachines.length, "Wrong test set up: Some Máquinas should be idle").toBeGreaterThan(1);
  const [firstMachine, ...otherMachines] = idleMachines;

  await test.step("with a quantity, it leaves the queues of the machines not running it once completed", async () => {
    // Queued, but not active, in a Máquina that is not used to run it
    const otherMachineQueues = mockMachineProductionOrderQueues.filter(
      (queue) =>
        !idleMachines.some((machine) => machine.id === queue.machineId) &&
        mockMachines.find((machine) => machine.id === queue.machineId)?.activeProductionOrderId !==
          queue.productionOrderId &&
        mockProductionOrders.find((productionOrder) => productionOrder.id === queue.productionOrderId)?.quantity !==
          null,
    );
    expect(otherMachineQueues.length, "Wrong test set up: Some Orden de producción should be queued").toBeGreaterThan(
      0,
    );

    for (const otherMachineQueue of otherMachineQueues) {
      const productionOrder = (await getProductionOrderById(otherMachineQueue.productionOrderId))!;
      await workflowRunProductionOrderOnMachines(page, productionOrder.id, idleMachines);

      const producedQuantityBefore = await getProductionOrderProducedQuantity(productionOrder.id);
      await workflowStopActiveProductionOrder(page, {
        expectedStatus: getMockProducedProductionOrderStatus(productionOrder.id),
        machine: firstMachine,
        producedQuantity: productionOrder.quantity! - producedQuantityBefore,
      });
      expect(await getQueuedProductionOrderIds(otherMachineQueue.machineId)).not.toContain(productionOrder.id);

      // The other Máquinas running it can still report what they have produced
      for (const machine of otherMachines) {
        expect(await getQueuedProductionOrderIds(machine.id)).toContain(productionOrder.id);
        expect((await getMachineById(machine.id))?.activeProductionOrderId).toBe(productionOrder.id);
      }
      for (const machine of otherMachines) {
        await workflowStopActiveProductionOrder(page, {
          expectedStatus: getMockProducedProductionOrderStatus(productionOrder.id),
          machine,
          producedQuantity: 0,
        });
      }
    }
  });

  await test.step("without a quantity, it is in production until the last machine running it stops", async () => {
    for (const productionOrder of getMockUnstartedProductionOrdersWithoutQuantity()) {
      await workflowRunProductionOrderOnMachines(page, productionOrder.id, idleMachines);

      for (const machine of idleMachines.slice(0, -1)) {
        await workflowStopActiveProductionOrder(page, {
          expectedStatus: ProductionOrderStatus.InProduction,
          machine,
          producedQuantity: 5,
        });
      }

      await workflowStopActiveProductionOrder(page, {
        expectedStatus: getMockProducedProductionOrderStatus(productionOrder.id),
        machine: idleMachines.at(-1)!,
        producedQuantity: 0,
      });
      for (const machine of idleMachines) {
        expect(await getQueuedProductionOrderIds(machine.id)).not.toContain(productionOrder.id);
      }
    }
  });
});

test(
  "a machine adds the production orders it can produce to the bottom of its queue",
  { annotation: [TestAnnotations.UserModeMachine] },
  async ({ page, db }) => {
    const tableAvailableProductionOrders = page.getByTestId(TABLE_MACHINE_AVAILABLE_PRODUCTION_ORDERS_TEST_ID);
    // Without a queue of its own, every Orden de producción of its queue is one of this test
    const machine = idleMachines.find((idleMachine) => getMockQueue(idleMachine).length === 0)!;
    expect(machine, "Wrong test set up: Some idle Máquina should have an empty queue").toBeDefined();
    const otherMachines = activeMachines.filter((activeMachine) => activeMachine.id !== machine.id);
    expect(otherMachines.length, "Wrong test set up: Two other Máquinas should exist").toBeGreaterThanOrEqual(2);
    const [partInRange, partOutOfRange, partWithoutWidth] = mockParts.filter((part) => part.deletedAt === null);
    const [earlierLine, laterLine] = mockSellOrderLines
      .filter(
        (line) =>
          line.deletedAt === null &&
          line.requestedDeliveryDate !== null &&
          mockSellOrders.find((sellOrder) => sellOrder.id === line.sellOrderId)?.deletedAt === null,
      )
      .sort((a, b) => a.requestedDeliveryDate!.getTime() - b.requestedDeliveryDate!.getTime());
    expect(
      laterLine.requestedDeliveryDate!.getTime(),
      "Wrong test set up: Two live lines should have different delivery dates",
    ).toBeGreaterThan(earlierLine.requestedDeliveryDate!.getTime());

    await db.update(dbTableMachine).set({ maxDiameter: 50, minDiameter: 20 }).where(eq(dbTableMachine.id, machine.id));
    for (const [part, width] of [
      [partInRange, "30"],
      [partOutOfRange, "60"],
      [partWithoutWidth, "sin medida"],
    ] as const) {
      await db.update(dbTablePart).set({ width }).where(eq(dbTablePart.id, part.id));
    }
    const insertProductionOrder = async (
      partId: number,
      {
        sellOrderLineId = null,
        queuedMachines = [],
      }: { sellOrderLineId?: number | null; queuedMachines?: Array<BaseMachine> } = {},
    ) => {
      const [productionOrder] = await db
        .insert(dbTableProductionOrder)
        .values({ createdAt: MOCK_INITIAL_DATE, partId, quantity: 10, sellOrderLineId })
        .returning();
      for (const queuedMachine of queuedMachines) {
        await db
          .insert(dbTableMachineProductionOrderQueue)
          .values({ machineId: queuedMachine.id, productionOrderId: productionOrder.id, timestamp: MOCK_INITIAL_DATE });
      }
      return productionOrder.id;
    };
    const earlierId = await insertProductionOrder(partInRange.id, { sellOrderLineId: earlierLine.id });
    const laterWithoutWidthId = await insertProductionOrder(partWithoutWidth.id, { sellOrderLineId: laterLine.id });
    const outOfRangeId = await insertProductionOrder(partOutOfRange.id);
    const queuedId = await insertProductionOrder(partInRange.id, {
      queuedMachines: [machine],
      sellOrderLineId: earlierLine.id,
    });
    const sharedId = await insertProductionOrder(partInRange.id, { queuedMachines: otherMachines });
    const datedSharedId = await insertProductionOrder(partInRange.id, {
      queuedMachines: [otherMachines[0]],
      sellOrderLineId: earlierLine.id,
    });

    const getAvailableProductionOrders = async () => {
      const dbMachine = (await getMachineById(machine.id))!;
      const queuedIds = await getQueuedProductionOrderIds(machine.id);
      const availableProductionOrders = [];
      for (const productionOrder of await getProductionOrdersByStatuses(ASSIGNABLE_PRODUCTION_ORDER_STATUSES)) {
        const part = await getPartById(productionOrder.partId);
        if (
          queuedIds.includes(productionOrder.id) ||
          !isMachineCompatible(dbMachine, getNumericPartWidth(part?.width))
        ) {
          continue;
        }
        const sellOrderLine =
          productionOrder.sellOrderLineId === null
            ? undefined
            : await getSellOrderLineById(productionOrder.sellOrderLineId);
        availableProductionOrders.push({
          id: productionOrder.id,
          otherMachines: await getProductionOrderAssignedMachines(productionOrder.id),
          requestedDeliveryTime: sellOrderLine?.requestedDeliveryDate?.getTime() ?? Number.MAX_SAFE_INTEGER,
        });
      }
      return availableProductionOrders;
    };
    const expectAvailableProductionOrders = async () => {
      const availableProductionOrders = await getAvailableProductionOrders();
      await expect(getTableRows(tableAvailableProductionOrders)).toHaveCount(availableProductionOrders.length);
      const rowIds = await Promise.all((await getTableRows(tableAvailableProductionOrders).all()).map(getTestId));
      expect(new Set(rowIds)).toEqual(new Set(availableProductionOrders.map((productionOrder) => productionOrder.id)));
      // The ones no other Máquina has first, each group by delivery date and the ones without it last
      const sortKeys = rowIds.map((id) => {
        const productionOrder = availableProductionOrders.find((available) => available.id === id)!;
        return [Number(productionOrder.otherMachines.length > 0), productionOrder.requestedDeliveryTime];
      });
      expect(sortKeys).toEqual(
        [...sortKeys].sort(([groupA, timeA], [groupB, timeB]) => groupA - groupB || timeA - timeB),
      );
      return rowIds;
    };

    await test.step("list the compatible production orders out of the queue, the ones without machines first", async () => {
      await workflowOpenProduction(page, machine);
      const rowIds = await expectAvailableProductionOrders();
      expect(rowIds).toEqual(expect.arrayContaining([earlierId, laterWithoutWidthId, sharedId, datedSharedId]));
      expect(rowIds).not.toContain(outOfRangeId);
      expect(rowIds).not.toContain(queuedId);
      expect(rowIds.slice(0, 2)).toEqual([earlierId, laterWithoutWidthId]);
      expect(rowIds.indexOf(datedSharedId)).toBeLessThan(rowIds.indexOf(sharedId));

      for (const row of [
        getTableRowByTestId(tableAvailableProductionOrders, earlierId),
        getTableRowByTestId(tableMachineProductionOrderQueue, queuedId),
      ]) {
        await expect(row.getByTestId("partReference").getByRole("link")).toHaveAttribute(
          "href",
          `/part/${partInRange.id}`,
        );
      }

      const cellOtherMachines = getTableRowByTestId(tableAvailableProductionOrders, sharedId).getByTestId(
        "otherMachines",
      );
      for (const otherMachine of otherMachines) {
        await expect(cellOtherMachines).toContainText(otherMachine.name);
      }
    });

    await test.step("add a production order other machines have to the bottom of the queue", async () => {
      const queuedIdsBefore = await getQueuedProductionOrderIds(machine.id);
      expect(queuedIdsBefore).toEqual([queuedId]);
      await holdRequestWhile({
        page,
        procedurePath: "machineProductionOrderQueue.create",
        send: async () =>
          getTableRowByTestId(tableAvailableProductionOrders, sharedId)
            .getByTestId(BUTTON_ADD_PRODUCTION_ORDER_TO_MACHINE_QUEUE_TEST_ID)
            .click(),
        meanwhile: async () =>
          expectAllDisabled(
            tableAvailableProductionOrders.getByTestId(BUTTON_ADD_PRODUCTION_ORDER_TO_MACHINE_QUEUE_TEST_ID),
          ),
      });
      await expectSingleSuccessToast(page, PRODUCTION_ORDER_QUEUED_MESSAGE);

      expect(await getQueuedProductionOrderIds(machine.id)).toEqual([...queuedIdsBefore, sharedId]);
      await expect(getTableRowByTestId(tableAvailableProductionOrders, sharedId)).toBeHidden();
      await expect(getTableRowByPosition(tableMachineProductionOrderQueue, queuedIdsBefore.length)).toHaveAttribute(
        "data-testid",
        String(sharedId),
      );
      await expectAvailableProductionOrders();
    });

    await test.step("remove it from the queue after confirming, which makes it available again", async () => {
      const queuedIdsBefore = await getQueuedProductionOrderIds(machine.id);
      const buttonRemove = getTableRowByTestId(tableMachineProductionOrderQueue, sharedId).getByTestId(
        BUTTON_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
      );

      await openAndCancelAlertDialog(
        page,
        buttonRemove,
        DIALOG_CONTENT_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
      );
      expect(await getQueuedProductionOrderIds(machine.id)).toEqual(queuedIdsBefore);

      await holdRequestWhile({
        page,
        procedurePath: "machineProductionOrderQueue.delete",
        send: async () =>
          openAndConfirmAlertDialog(
            page,
            buttonRemove,
            DIALOG_CONTENT_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
          ),
        meanwhile: async () => expectAllDisabled(getQueueActionButtons(tableMachineProductionOrderQueue)),
      });
      await expectSingleSuccessToast(page, PRODUCTION_ORDER_REMOVED_FROM_QUEUE_MESSAGE);

      expect(await getQueuedProductionOrderIds(machine.id)).toEqual(queuedIdsBefore.filter((id) => id !== sharedId));
      await expect(getTableRowByTestId(tableMachineProductionOrderQueue, sharedId)).toBeHidden();
      await expectAvailableProductionOrders();
    });

    await test.step("follow the changes of the machine and the parts until none fits", async () => {
      await db
        .update(dbTableMachine)
        .set({ maxDiameter: null, minDiameter: 1000 })
        .where(eq(dbTableMachine.id, machine.id));
      await db.update(dbTablePart).set({ width: "10" }).where(eq(dbTablePart.id, partWithoutWidth.id));
      expect(await getAvailableProductionOrders(), "Wrong test set up: No part should fit the machine").toHaveLength(0);

      await expect(getTableNoDataRow(tableAvailableProductionOrders)).toContainText(
        NO_AVAILABLE_PRODUCTION_ORDERS_MESSAGE,
      );
    });
  },
);

test("closing the queue of a machine with no active production order leaves the production panel", async ({ page }) => {
  await workflowOpenProduction(page, idleMachines[0]);

  for (const close of [
    async () => dialogContentMachineProductionOrderQueue.getByTestId(BUTTON_CLOSE_TEST_ID).click(),
    async () => page.keyboard.press("Escape"),
    // The corner of the page is outside the dialog
    async () => page.mouse.click(1, 1),
  ]) {
    await expect(dialogContentMachineProductionOrderQueue).toBeVisible();
    await close();
    await expect(page).toHaveURL("/");
    await page.goBack();
  }

  // Opening the queue by itself adds no history entry, which would bring the panel back
  await expect(dialogContentMachineProductionOrderQueue).toBeVisible();
  await page.goBack();
  await expect(page).not.toHaveURL(/\/production/);
});

test("a machine browses in full screen, which a blueprint leaves again on its own", async ({ page }) => {
  const machine = busyMachines.find(({ activeProductionOrderId }) => {
    const { partId } = mockProductionOrders.find(({ id }) => id === activeProductionOrderId)!;
    return mockBlueprints.some((blueprint) => blueprint.partId === partId);
  })!;
  const buttonFullScreen = page.getByTestId(BUTTON_FULL_SCREEN_TEST_ID);
  // While not in full screen the viewer's buttons are in the header of its card, next to the viewer
  const pdfViewer = page.getByTestId(PDF_VIEWER_TEST_ID).first();

  await workflowOpenProduction(page, machine);

  await test.step("the header puts the page in full screen", async () => {
    await expect(buttonFullScreen).toHaveAccessibleName(FULL_SCREEN_LABEL);
    await buttonFullScreen.click();
    await expect(buttonFullScreen).toHaveAccessibleName(EXIT_FULL_SCREEN_LABEL);
  });

  await test.step("a blueprint goes in full screen and back to the page in full screen", async () => {
    await page.getByRole("button", { name: FULL_SCREEN_LABEL, exact: true }).first().click();
    await pdfViewer.getByRole("button", { name: EXIT_FULL_SCREEN_LABEL }).click();
    await expect(pdfViewer.getByRole("button", { name: EXIT_FULL_SCREEN_LABEL })).toHaveCount(0);
    await expect(buttonFullScreen).toHaveAccessibleName(EXIT_FULL_SCREEN_LABEL);
  });

  await test.step("the header leaves full screen", async () => {
    await buttonFullScreen.click();
    await expect(buttonFullScreen).toHaveAccessibleName(FULL_SCREEN_LABEL);
  });
});
