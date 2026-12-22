import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { eq } from "drizzle-orm";

import { UserMode } from "@/contexts/app-context";
import { getMachineById } from "@/db/functions/machine";
import {
  MACHINE_NAME_CONSTRAINT,
  dbTableMachine,
  dbTableMachineProductionOrderQueue,
  dbTablePartProduction,
  dbTableProductionOrder,
} from "@/db/schema";
import {
  BUTTON_DELETE_TEST_ID,
  BUTTON_RESTORE_TEST_ID,
  BUTTON_SUBMIT_TEST_ID,
  COMBOBOX_FILTER_MACHINE_TEST_ID,
  DIALOG_CREATE_EDIT_MACHINE_NAME_TEST_ID,
  DIALOG_CREATE_MACHINE_TEST_ID,
  DIALOG_DELETE_MODEL_CONTENT_TEST_ID,
  DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
  FORM_LOGIN_TEST_ID,
  FORM_MACHINE_SELECTION_TEST_ID,
  FORM_MACHINE_TEST_ID,
  SPAN_CURRENT_USER_MODE_TEST_ID,
  TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID,
  TABLE_MACHINE_TEST_ID,
  TABLE_PRODUCTION_ORDER_TEST_ID,
  getDivAssignedMachineTestId,
  getInputFilterTestId,
} from "@/lib/test-ids";
import { includesIgnoringAccents } from "@/lib/utils";
import { NO_MACHINES_MESSAGE } from "@/messages/combobox";
import { CLOSE_LABEL, NAME_LABEL, NOT_AVAILABLE_MESSAGE, STATUS_PENDING_LABEL } from "@/messages/common";
import {
  MACHINE_CREATE_TITLE,
  MACHINE_DIAMETER_RANGE_ERROR_MESSAGE,
  MACHINE_DELETED_MESSAGE,
  MACHINE_RESTORED_MESSAGE,
  SHOW_DELETED_MACHINES_LABEL,
  VIEW_MACHINES_LABEL,
  MACHINE_MAX_DIAMETER_LABEL,
  MACHINE_MIN_DIAMETER_LABEL,
  MACHINE_CREATED_MESSAGE,
  MACHINE_EDITED_MESSAGE,
  MACHINE_NAME_TAKEN_MESSAGE,
} from "@/messages/machine";
import { ProductionOrderStatus } from "@/schemas/production-order";
import {
  MOCK_INITIAL_DATE,
  mockMachineProductionOrderQueues,
  mockMachines,
  mockPartProduction,
  mockPartReferences,
  mockParts,
  mockProductionOrders,
} from "@/tests/mock-data";
import { closeDialog, openAndConfirmAlertDialog } from "@/tests/utils/components/alert-dialog";
import { getClearComboboxButton } from "@/tests/utils/components/combobox";
import { assertFormLoaded, getFormInputByLabel } from "@/tests/utils/components/form";
import {
  assertTableRowCount,
  filterByExactText,
  findTableRowByText,
  getTableRowByTestId,
  getTableRows,
} from "@/tests/utils/components/table";
import { expectSingleToast, expectSingleSuccessToast } from "@/tests/utils/components/toast";
import { expectUniqueViolationRejected, uniqueNameViolation } from "@/tests/utils/errors-log";
import { test } from "@/tests/utils/fixtures";
import {
  getMockClientById,
  getMockPartReferenceById,
  getMockSellOrderById,
  getMockSellOrderLineById,
} from "@/tests/utils/mock-data-utils";
import {
  EditButtonVisibility,
  workflowDeletedFilterAndRestore,
  workflowRejectRestoreOfTaken,
} from "@/tests/workflows/deleted-filter";
import {
  workflowCreateMachine,
  workflowDeleteMachine,
  workflowEditMachine,
  workflowOpenMachineProductionHistory,
} from "@/tests/workflows/machine";
import { workflowRejectCreateWithTakenName, workflowRejectRenameToTakenName } from "@/tests/workflows/unique-name";
import { MaintenanceTab } from "@/types";
import { MACHINE_PRODUCTION_HISTORY_PAGE_SIZE } from "@/types/machine";
import type { BaseMachineProductionOrderQueue } from "@/types/machine-production-order-queue";

const MAINTENANCE_MACHINE_URL = `/maintenance?tab=${MaintenanceTab.Machine}`;
const NEW_MACHINE_ID = Math.max(...mockMachines.map((machine) => machine.id)) + 1;

const activeMachines = mockMachines.filter((machine) => machine.deletedAt === null);

type TQueueKey = Pick<BaseMachineProductionOrderQueue, "machineId" | "productionOrderId">;
const compareQueues = (a: TQueueKey, b: TQueueKey) =>
  a.machineId - b.machineId || a.productionOrderId - b.productionOrderId;

let tableMaintenanceMachine: Locator;
let dialogCreateMachine: Locator;
let formMachine: Locator;
let tableMachineProductionHistory: Locator;

test.beforeEach(({ page }) => {
  tableMaintenanceMachine = page.getByTestId(TABLE_MACHINE_TEST_ID);
  dialogCreateMachine = page.getByTestId(DIALOG_CREATE_MACHINE_TEST_ID);
  formMachine = page.getByTestId(FORM_MACHINE_TEST_ID);
  tableMachineProductionHistory = page.getByTestId(TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID);
});

test("manage the machines", async ({ page, db, toasts }) => {
  const newMachineName = "ID-4 Fresadora";
  const openCreateMachine = async () => {
    await page.getByRole("button", { name: MACHINE_CREATE_TITLE }).click();
    await expect(dialogCreateMachine).toBeVisible();
  };

  await test.step("render the machines table at /maintenance", async () => {
    await page.goto(MAINTENANCE_MACHINE_URL);

    for (const machine of activeMachines) {
      await expect(tableMaintenanceMachine.getByText(machine.name, { exact: true })).toBeVisible();
    }
  });

  await test.step("render the machine form at /machine/$id", async () => {
    expect(
      activeMachines.some((machine) => mockPartProduction.some((production) => production.machineId === machine.id)),
      "Wrong test set up: Some Máquina should have produced",
    ).toBe(true);

    for (const machine of activeMachines) {
      const machineProductions = mockPartProduction.filter((production) => production.machineId === machine.id);
      await page.goto(`/machine/${machine.id}`);

      await expect(formMachine).toBeVisible();
      await assertFormLoaded(formMachine);
      await expect(getFormInputByLabel(formMachine, NAME_LABEL)).toHaveValue(machine.name);
      await expect(getFormInputByLabel(formMachine, NAME_LABEL)).toHaveAttribute("autocomplete", "off");

      await workflowOpenMachineProductionHistory(page);
      await assertTableRowCount(tableMachineProductionHistory, machineProductions.length);
      await page.goBack();

      await formMachine.getByRole("button", { name: VIEW_MACHINES_LABEL }).click();

      await expect(page).toHaveURL(MAINTENANCE_MACHINE_URL);
      await expect(tableMaintenanceMachine.getByText(machine.name, { exact: true })).toBeVisible();
    }
  });

  await test.step("filter the production history by Máquina, Referencia, Descripción, Pedido and Cliente", async () => {
    type TPartProduction = (typeof mockPartProduction)[number];
    const getProductionOrder = (production: TPartProduction) =>
      mockProductionOrders.find(({ id }) => id === production.productionOrderId)!;
    const getSellOrderLine = ({ sellOrderLineId }: ReturnType<typeof getProductionOrder>) =>
      sellOrderLineId === null ? undefined : getMockSellOrderLineById(sellOrderLineId);
    const getSellOrder = (production: TPartProduction) => {
      const sellOrderLine = getSellOrderLine(getProductionOrder(production));
      return sellOrderLine && getMockSellOrderById(sellOrderLine.sellOrderId);
    };
    const getPartDescription = (production: TPartProduction) =>
      mockParts.find(({ id }) => id === getProductionOrder(production).partId)!.description;
    // A production without Línea is found by any Referencia of its Artículo, as its tooltip lists them all
    const matchesReference = (production: TPartProduction, reference: string) => {
      const productionOrder = getProductionOrder(production);
      const sellOrderLine = getSellOrderLine(productionOrder);
      return sellOrderLine === undefined
        ? mockPartReferences.some(
            (partReference) =>
              partReference.partId === productionOrder.partId &&
              includesIgnoringAccents(partReference.reference, reference),
          )
        : includesIgnoringAccents(
            getMockPartReferenceById(sellOrderLine.partReferenceId)?.reference ?? null,
            reference,
          );
    };

    const production = mockPartProduction.find((partProduction) => getSellOrder(partProduction) !== undefined)!;
    const sellOrder = getSellOrder(production)!;
    const reference = getMockPartReferenceById(
      getSellOrderLine(getProductionOrder(production))!.partReferenceId,
    )!.reference;
    const description = getPartDescription(production);
    const sellOrderReference = sellOrder.clientReference ?? String(sellOrder.id);
    const clientName = getMockClientById(sellOrder.clientId)!.name;

    await page.goto(`/machine/${activeMachines[0].id}`);
    await workflowOpenMachineProductionHistory(page);
    await getClearComboboxButton(tableMachineProductionHistory.getByTestId(COMBOBOX_FILTER_MACHINE_TEST_ID)).click();
    await assertTableRowCount(tableMachineProductionHistory, mockPartProduction.length);

    for (const { columnId, value, matches } of [
      { columnId: "partReference", value: reference, matches: (p: TPartProduction) => matchesReference(p, reference) },
      {
        columnId: "partDescription",
        value: description,
        matches: (p: TPartProduction) => includesIgnoringAccents(getPartDescription(p), description),
      },
      {
        columnId: "sellOrderReference",
        value: sellOrderReference,
        matches: (p: TPartProduction) => {
          const pSellOrder = getSellOrder(p);
          return (
            pSellOrder !== undefined &&
            includesIgnoringAccents(pSellOrder.clientReference ?? String(pSellOrder.id), sellOrderReference)
          );
        },
      },
      {
        columnId: "clientName",
        value: clientName,
        matches: (p: TPartProduction) => {
          const pSellOrder = getSellOrder(p);
          return (
            pSellOrder !== undefined &&
            includesIgnoringAccents(getMockClientById(pSellOrder.clientId)!.name, clientName)
          );
        },
      },
    ]) {
      const inputFilter = tableMachineProductionHistory.getByTestId(getInputFilterTestId(columnId));
      await inputFilter.fill(value);
      await assertTableRowCount(tableMachineProductionHistory, mockPartProduction.filter(matches).length);
      await inputFilter.clear();
      await assertTableRowCount(tableMachineProductionHistory, mockPartProduction.length);
    }
  });

  await test.step("page the production history of a machine", async () => {
    const [machine] = activeMachines;
    const productionCount =
      mockPartProduction.filter((production) => production.machineId === machine.id).length +
      MACHINE_PRODUCTION_HISTORY_PAGE_SIZE;
    await db.insert(dbTablePartProduction).values(
      Array.from({ length: MACHINE_PRODUCTION_HISTORY_PAGE_SIZE }, () => ({
        date: MOCK_INITIAL_DATE,
        machineId: machine.id,
        productionOrderId: mockPartProduction[0].productionOrderId,
        quantity: 1,
      })),
    );

    await page.goto(`/machine/${machine.id}`);
    await workflowOpenMachineProductionHistory(page);
    await expect(getTableRows(tableMachineProductionHistory)).toHaveCount(MACHINE_PRODUCTION_HISTORY_PAGE_SIZE);
    await expect(
      page.getByText(`Página 1 de ${Math.ceil(productionCount / MACHINE_PRODUCTION_HISTORY_PAGE_SIZE)}`),
    ).toBeVisible();
  });

  await test.step("open create dialog when createMachine search param is true", async () => {
    await page.goto(`/maintenance?tab=${MaintenanceTab.Machine}&createMachine=true`);
    await expect(dialogCreateMachine).toBeVisible();
  });

  await test.step("create a new machine with only a minimum diameter", async () => {
    await workflowCreateMachine(page, NEW_MACHINE_ID, newMachineName, 15);

    // The delete dialog lists the diameters of the machine
    await (
      await findTableRowByText(tableMaintenanceMachine, newMachineName)
    )
      .getByTestId(BUTTON_DELETE_TEST_ID)
      .click();
    const dialogDeleteMachine = page.getByTestId(DIALOG_DELETE_MODEL_CONTENT_TEST_ID);
    await expect(dialogDeleteMachine).toContainText(new RegExp(String.raw`${MACHINE_MIN_DIAMETER_LABEL}:\s*15`));
    await expect(dialogDeleteMachine).toContainText(
      new RegExp(String.raw`${MACHINE_MAX_DIAMETER_LABEL}:\s*${NOT_AVAILABLE_MESSAGE}`),
    );
    await dialogDeleteMachine.getByRole("button", { name: CLOSE_LABEL }).click();
    await expect(dialogDeleteMachine).not.toBeVisible();
  });

  for (const machine of activeMachines) {
    await test.step(`reject a maximum diameter lower than the minimum of ${machine.name}`, async () => {
      await page.goto(`/machine/${machine.id}`);
      await assertFormLoaded(formMachine);

      await getFormInputByLabel(formMachine, MACHINE_MIN_DIAMETER_LABEL).fill("50");
      await getFormInputByLabel(formMachine, MACHINE_MAX_DIAMETER_LABEL).fill("20");

      await expect(formMachine.getByText(MACHINE_DIAMETER_RANGE_ERROR_MESSAGE)).toBeVisible();
      await expect(formMachine.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
      await expect(toasts).toHaveCount(0);
      const notUpdatedMachine = await getMachineById(machine.id);
      expect(notUpdatedMachine?.minDiameter).toBe(machine.minDiameter);
      expect(notUpdatedMachine?.maxDiameter).toBe(machine.maxDiameter);
    });

    await test.step(`update the diameter range of ${machine.name}`, async () => {
      await getFormInputByLabel(formMachine, MACHINE_MAX_DIAMETER_LABEL).fill("80");
      await formMachine.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expectSingleSuccessToast(page, MACHINE_EDITED_MESSAGE);
      const updatedMachine = await getMachineById(machine.id);
      expect(updatedMachine?.minDiameter).toBe(50);
      expect(updatedMachine?.maxDiameter).toBe(80);

      await page.reload();
      await assertFormLoaded(formMachine);
      await expect(getFormInputByLabel(formMachine, MACHINE_MIN_DIAMETER_LABEL)).toHaveValue("50 mm");
      await expect(getFormInputByLabel(formMachine, MACHINE_MAX_DIAMETER_LABEL)).toHaveValue("80 mm");
    });

    await test.step(`both diameters of ${machine.name} are optional`, async () => {
      await getFormInputByLabel(formMachine, MACHINE_MIN_DIAMETER_LABEL).clear();
      await getFormInputByLabel(formMachine, MACHINE_MAX_DIAMETER_LABEL).clear();
      await formMachine.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expectSingleSuccessToast(page, MACHINE_EDITED_MESSAGE);
      const updatedMachine = await getMachineById(machine.id);
      expect(updatedMachine?.minDiameter).toBeNull();
      expect(updatedMachine?.maxDiameter).toBeNull();
    });

    await test.step(`a diameter of 0 mm is rejected for ${machine.name}`, async () => {
      for (const label of [MACHINE_MIN_DIAMETER_LABEL, MACHINE_MAX_DIAMETER_LABEL]) {
        const inputDiameter = getFormInputByLabel(formMachine, label);
        await inputDiameter.fill("0");
        await expect(formMachine.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeDisabled();
        await expect(toasts).toHaveCount(0);
        expect(await getMachineById(machine.id)).toMatchObject({ maxDiameter: null, minDiameter: null });
        await inputDiameter.clear();
      }
    });
  }

  await test.step("update the name of every machine", async () => {
    for (const machine of activeMachines) {
      const updatedName = `${machine.name} actualizado`;

      await workflowEditMachine(page, machine.id, machine.name, updatedName);

      await formMachine.getByRole("button", { name: VIEW_MACHINES_LABEL }).click();

      await expect(tableMaintenanceMachine.getByText(updatedName, { exact: true })).toBeVisible();
      await expect(tableMaintenanceMachine.getByText(machine.name, { exact: true })).not.toBeVisible();
    }

    expect(
      await db.query.dbTableMachine.findMany({ columns: { id: true, name: true }, orderBy: { id: "asc" } }),
    ).toEqual([
      ...mockMachines.map(({ id, name, deletedAt }) => ({
        id,
        name: deletedAt === null ? `${name} actualizado` : name,
      })),
      { id: NEW_MACHINE_ID, name: newMachineName },
    ]);
  });

  await test.step("keep the name of a Máquina unique while it is not deleted", async () => {
    const machines = await db.query.dbTableMachine.findMany({
      orderBy: { id: "asc" },
      where: { deletedAt: { isNull: true } },
    });
    expect(machines).toHaveLength(activeMachines.length + 1);

    await page.goto(MAINTENANCE_MACHINE_URL);
    await workflowRejectCreateWithTakenName({
      page,
      items: machines,
      form: dialogCreateMachine,
      openCreate: openCreateMachine,
      closeCreate: async () => {
        await closeDialog(dialogCreateMachine);
      },
      insertDuplicate: async (name) => db.insert(dbTableMachine).values({ name }),
      constraintName: MACHINE_NAME_CONSTRAINT,
      table: dbTableMachine,
      errorMessage: MACHINE_NAME_TAKEN_MESSAGE,
    });

    await workflowRejectRenameToTakenName({
      page,
      items: machines,
      form: formMachine,
      openEdit: async (machine) => {
        await page.goto(`/machine/${machine.id}`);
      },
      getName: async (id) => (await getMachineById(id))?.name,
      table: dbTableMachine,
      constraintName: MACHINE_NAME_CONSTRAINT,
      errorMessage: MACHINE_NAME_TAKEN_MESSAGE,
    });

    for (const machine of machines) {
      // Deleting a Máquina frees its name, also typed with spaces around it...
      await workflowDeleteMachine(page, machine.id, machine.name);

      await openCreateMachine();
      await getFormInputByLabel(dialogCreateMachine, NAME_LABEL).fill(`  ${machine.name}  `);
      await dialogCreateMachine.getByTestId(BUTTON_SUBMIT_TEST_ID).click();

      await expect(dialogCreateMachine).not.toBeVisible();
      await expectSingleSuccessToast(page, MACHINE_CREATED_MESSAGE);
      await expect(tableMaintenanceMachine.getByText(machine.name, { exact: true })).toBeVisible();

      // ...so the deleted Máquina can no longer be restored
      await page.goto(`/machine/${machine.id}`);
      await assertFormLoaded(formMachine);
      await expect(formMachine.getByTestId(BUTTON_SUBMIT_TEST_ID)).not.toBeVisible();
      await openAndConfirmAlertDialog(
        page,
        formMachine.getByTestId(BUTTON_RESTORE_TEST_ID),
        DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
      );
      await expectSingleToast(page, MACHINE_NAME_TAKEN_MESSAGE);
      expectUniqueViolationRejected(
        uniqueNameViolation(MACHINE_NAME_CONSTRAINT, dbTableMachine, machine.name),
        MACHINE_NAME_TAKEN_MESSAGE,
      );

      expect((await getMachineById(machine.id))?.deletedAt).toBeInstanceOf(Date);
    }
  });

  await test.step("a deleted machine cannot be restored from the table while another one has its name", async () => {
    await page.goto(DELETED_MACHINE_FILTER_PARAMS.url);
    await workflowRejectRestoreOfTaken({
      ...DELETED_MACHINE_FILTER_PARAMS,
      page,
      id: activeMachines[0].id,
      uniqueViolation: uniqueNameViolation(
        MACHINE_NAME_CONSTRAINT,
        dbTableMachine,
        `${activeMachines[0].name} actualizado`,
      ),
      errorMessage: MACHINE_NAME_TAKEN_MESSAGE,
    });
  });
});

test("delete every machine and restore it, and close the session of the ones deleted while in use", async ({
  page,
  db,
  openPage,
}) => {
  await test.step("delete every machine, emptying its queue but keeping what it produced, and restore it", async () => {
    expect(
      activeMachines.some(
        (machine) =>
          machine.activeProductionOrderId !== null &&
          mockMachineProductionOrderQueues.filter((queue) => queue.machineId === machine.id).length > 1,
      ),
      "Wrong test set up: Some Máquina should work on an Orden de producción and have others queued",
    ).toBe(true);

    const deletedMachineIds = new Set(mockMachines.filter((machine) => machine.deletedAt !== null).map(({ id }) => id));
    const getActiveMachines = () => mockMachines.filter((machine) => !deletedMachineIds.has(machine.id));
    const tableProductionOrder = page.getByTestId(TABLE_PRODUCTION_ORDER_TEST_ID);
    const inProductionState = { filters: [{ id: "statuses", value: [ProductionOrderStatus.InProduction] }] };
    const productionOrderInProductionUrl = `/production-order?${new URLSearchParams({ [TABLE_PRODUCTION_ORDER_TEST_ID]: JSON.stringify(inProductionState) })}`;

    for (const machine of activeMachines) {
      await workflowDeleteMachine(page, machine.id, machine.name);
      deletedMachineIds.add(machine.id);

      for (const otherMachine of getActiveMachines()) {
        await expect(tableMaintenanceMachine.getByText(otherMachine.name, { exact: true })).toBeVisible();
      }

      // Its queue is emptied and it stops working on its Orden de producción...
      expect(
        await db.query.dbTableMachine.findMany({
          columns: { activeProductionOrderId: true, id: true },
          orderBy: { id: "asc" },
        }),
      ).toEqual(
        mockMachines.map(({ activeProductionOrderId, id }) => ({
          activeProductionOrderId: deletedMachineIds.has(id) ? null : activeProductionOrderId,
          id,
        })),
      );
      expect(
        (
          await db.query.dbTableMachineProductionOrderQueue.findMany({
            columns: { machineId: true, productionOrderId: true },
          })
        ).sort(compareQueues),
      ).toEqual(
        mockMachineProductionOrderQueues
          .filter((queue) => !deletedMachineIds.has(queue.machineId))
          .map(({ machineId, productionOrderId }) => ({ machineId, productionOrderId }))
          .sort(compareQueues),
      );

      // ...but what it produced is kept
      expect(
        await db.query.dbTablePartProduction.findMany({
          columns: { id: true, machineId: true },
          orderBy: { id: "asc" },
        }),
      ).toEqual(mockPartProduction.map(({ id, machineId }) => ({ id, machineId })));

      await page.goto("/production-order");
      for (const queue of mockMachineProductionOrderQueues.filter((mockQueue) => mockQueue.machineId === machine.id)) {
        await expect(
          getTableRowByTestId(tableProductionOrder, queue.productionOrderId).getByTestId(
            getDivAssignedMachineTestId(machine.id),
          ),
        ).toHaveCount(0);
      }
      if (machine.activeProductionOrderId !== null) {
        await expect(
          getTableRowByTestId(tableProductionOrder, machine.activeProductionOrderId).getByTestId("status"),
        ).toHaveText(STATUS_PENDING_LABEL);
      }

      // Only the Órdenes de producción of the remaining Máquinas are still in production
      const inProductionOrderIds = new Set(
        getActiveMachines().flatMap(({ activeProductionOrderId }) =>
          activeProductionOrderId === null ? [] : [activeProductionOrderId],
        ),
      );
      await page.goto(productionOrderInProductionUrl);
      await assertTableRowCount(tableProductionOrder, inProductionOrderIds.size);

      await page.goto(`/machine/${machine.id}`);
      await assertFormLoaded(formMachine);

      // A deleted machine is read only until it is restored
      await expect(formMachine.getByText(MACHINE_DELETED_MESSAGE, { exact: true })).toBeVisible();
      await expect(formMachine.getByTestId(BUTTON_SUBMIT_TEST_ID)).toHaveCount(0);

      // The restore dialog lists the machine, and cancelling it keeps the machine deleted
      await formMachine.getByTestId(BUTTON_RESTORE_TEST_ID).click();
      const dialogRestoreMachine = page.getByTestId(DIALOG_RESTORE_MODEL_CONTENT_TEST_ID);
      await expect(dialogRestoreMachine).toContainText(machine.name);
      await closeDialog(dialogRestoreMachine);
      await expect(formMachine.getByText(MACHINE_DELETED_MESSAGE, { exact: true })).toBeVisible();
      expect((await getMachineById(machine.id))?.deletedAt).toBeInstanceOf(Date);

      await openAndConfirmAlertDialog(
        page,
        formMachine.getByTestId(BUTTON_RESTORE_TEST_ID),
        DIALOG_RESTORE_MODEL_CONTENT_TEST_ID,
      );
      await expectSingleSuccessToast(page, MACHINE_RESTORED_MESSAGE);

      await expect(formMachine.getByText(MACHINE_DELETED_MESSAGE, { exact: true })).not.toBeVisible();
      await expect(formMachine.getByTestId(BUTTON_SUBMIT_TEST_ID)).toBeVisible();

      // Restoring it does not bring its queue nor its Orden de producción back
      const restoredMachine = await getMachineById(machine.id);
      expect(restoredMachine?.deletedAt).toBeNull();
      expect(restoredMachine?.activeProductionOrderId).toBeNull();
      expect(
        await db.query.dbTableMachineProductionOrderQueue.findMany({ where: { machineId: machine.id } }),
      ).toHaveLength(0);
    }
  });

  await test.step("close the session of every Machine that is deleted while in use", async () => {
    for (const [index, machine] of activeMachines.entries()) {
      const remainingMachines = activeMachines.slice(index + 1);
      const machinePage = await openPage({ machineId: machine.id, userMode: UserMode.Machine });
      await machinePage.goto("/production");

      await expect(machinePage.getByTestId(SPAN_CURRENT_USER_MODE_TEST_ID)).toHaveText(machine.name);
      await expect(machinePage.getByTestId(FORM_LOGIN_TEST_ID)).not.toBeVisible();

      await workflowDeleteMachine(page, machine.id, machine.name);

      // The session is closed and the user mode has to be picked again
      await expect(machinePage.getByTestId(FORM_LOGIN_TEST_ID)).toBeVisible();
      await expect(machinePage.getByTestId(SPAN_CURRENT_USER_MODE_TEST_ID)).toBeEmpty();
      await expect(machinePage).toHaveURL("/");

      // The deleted Machine is no longer selectable, only the remaining ones are
      await machinePage.getByRole("button", { name: UserMode.Machine }).click();
      const dialogMachineSelection = machinePage.getByTestId(FORM_MACHINE_SELECTION_TEST_ID);
      await expect(dialogMachineSelection).toBeVisible();
      const machineButtons = dialogMachineSelection.getByRole("button");
      await expect(machineButtons).toHaveCount(remainingMachines.length);
      for (const remainingMachine of remainingMachines) {
        await expect(filterByExactText(machineButtons, remainingMachine.name)).toHaveCount(1);
      }
      await expect(filterByExactText(machineButtons, machine.name)).toHaveCount(0);
      if (remainingMachines.length === 0) {
        await expect(dialogMachineSelection.getByText(NO_MACHINES_MESSAGE)).toBeVisible();
      }
    }
  });
});

test("show the machine as it is in the database when its page is opened again", async ({ page, db }) => {
  // A stale name is replaced right after the form stops loading, so it is read in the same DOM change
  await page.addInitScript(
    ({ formTestId, nameInputTestId }) => {
      const observer = new MutationObserver(() => {
        const loadedForm = document.querySelector(`[data-testid="${formTestId}"][data-loading="false"]`);
        if (loadedForm === null) return;
        (window as Window & { firstLoadedName?: string }).firstLoadedName = loadedForm.querySelector<HTMLInputElement>(
          `#${nameInputTestId}`,
        )?.value;
        observer.disconnect();
      });
      observer.observe(document, { attributes: true, childList: true, subtree: true });
    },
    { formTestId: FORM_MACHINE_TEST_ID, nameInputTestId: DIALOG_CREATE_EDIT_MACHINE_NAME_TEST_ID },
  );

  for (const machine of activeMachines) {
    const nameInDatabase = `${machine.name} renombrado en otro equipo`;

    await page.goto(`/machine/${machine.id}`);
    await assertFormLoaded(formMachine);
    await expect(getFormInputByLabel(formMachine, NAME_LABEL)).toHaveValue(machine.name);

    // Leaving the page cancels its pending live request, so the change cannot arrive in a response the browser kept
    await page.evaluate(() => {
      window.location.href = "about:blank";
    });
    await page.waitForURL("about:blank");
    await db.update(dbTableMachine).set({ name: nameInDatabase }).where(eq(dbTableMachine.id, machine.id));

    await page.goto(`/machine/${machine.id}`);

    await expect
      .poll(async () => page.evaluate(() => (window as Window & { firstLoadedName?: string }).firstLoadedName))
      .toBe(nameInDatabase);
  }
});

const DELETED_MACHINE_FILTER_PARAMS = {
  url: MAINTENANCE_MACHINE_URL,
  tableTestId: TABLE_MACHINE_TEST_ID,
  filterLabel: SHOW_DELETED_MACHINES_LABEL,
  getDeletedAt: async (id: number) => (await getMachineById(id))?.deletedAt,
};

test("list the deleted machines only when asked for and restore them from the table", async ({ page }) => {
  await workflowDeletedFilterAndRestore({
    ...DELETED_MACHINE_FILTER_PARAMS,
    page,
    router: "machine",
    ids: activeMachines.map(({ id }) => id),
    // The page of a deleted Máquina shows it read only, with its own restore button
    editButton: EditButtonVisibility.Always,
    deletedToastTitle: MACHINE_DELETED_MESSAGE,
    restoredToastTitle: MACHINE_RESTORED_MESSAGE,
  });
});

test("deleting a Máquina takes the Orden it finishes out of the other queues", async ({ page, db }) => {
  const machine = activeMachines.find((activeMachine) => activeMachine.activeProductionOrderId !== null)!;
  const productionOrderId = machine.activeProductionOrderId!;
  const otherMachine = activeMachines.find((activeMachine) => activeMachine.activeProductionOrderId === null)!;
  // Without quantity, it is finished once it produced something and no Máquina runs it
  await db
    .update(dbTableProductionOrder)
    .set({ quantity: null })
    .where(eq(dbTableProductionOrder.id, productionOrderId));
  await db
    .insert(dbTableMachineProductionOrderQueue)
    .values({ machineId: otherMachine.id, productionOrderId, timestamp: new Date() })
    .onConflictDoNothing();

  await workflowDeleteMachine(page, machine.id, machine.name);

  expect(await db.query.dbTableMachineProductionOrderQueue.findMany({ where: { productionOrderId } })).toEqual([]);
});
