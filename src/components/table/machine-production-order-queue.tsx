import { useNavigate } from "@tanstack/react-router";
import { ArrowUpToLineIcon, MinusIcon, PlayIcon } from "lucide-react";
import { useCallback, useMemo } from "react";

import CogWorking from "@/components/icons/cog-working";
import BaseTable from "@/components/table/base-table";
import ButtonModelAction from "@/components/table/button-model-action";
import { createTableColumnHelper } from "@/components/table/column-helper";
import {
  getProductionOrderSummaryColumns,
  renderProductionOrderBlueprintViewer,
} from "@/components/table/production-order-summary-columns";
import { Button } from "@/components/ui/button";
import { ModelActions } from "@/components/ui/model-actions";
import { PendingScope } from "@/components/ui/pending-scope";
import { useAppContext } from "@/contexts/app-context";
import { serializeProductionOrder } from "@/lib/serializers";
import {
  BUTTON_MOVE_PRODUCTION_ORDER_TO_QUEUE_START_TEST_ID,
  BUTTON_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
  BUTTON_START_PRODUCTION_ORDER_TEST_ID,
  DIALOG_CONTENT_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID,
  TABLE_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
} from "@/lib/test-ids";
import log from "@/logging/log";
import { LoggerLevels } from "@/logging/types";
import { ACTIONS_LABEL, CLIENT_LABEL, QUANTITY_LABEL, STATUS_PENDING_LABEL } from "@/messages/common";
import {
  ASSIGN_PRODUCTION_ORDER_NO_ACTIVE_MACHINE_MESSAGE,
  ASSIGN_PRODUCTION_ORDER_REQUIRES_STOP_MESSAGE,
  MOVE_TO_QUEUE_START_LABEL,
  NO_QUEUED_PRODUCTION_ORDERS_MESSAGE,
  PRODUCING_MACHINE_LABEL,
  PRODUCTION_ORDER_ASSIGNED_MESSAGE,
  PRODUCTION_ORDER_PRIORITIZED_MESSAGE,
  PRODUCTION_ORDER_REMOVED_FROM_QUEUE_MESSAGE,
  REMOVE_FROM_QUEUE_DESCRIPTION,
  REMOVE_FROM_QUEUE_LABEL,
  REMOVE_LABEL,
  START_PRODUCTION_LABEL,
} from "@/messages/production-order";
import type { TMachineProductionOrderQueueItem } from "@/queries/machine";
import trpc from "@/trpc/trpc-client";
import { CellDataType } from "@/types";

interface TableMachineProductionOrderQueueProps {
  activeProductionOrderId?: number;
  productionOrdersQueue?: Array<TMachineProductionOrderQueueItem>;
  isLoading?: boolean;
}

const columnHelper = createTableColumnHelper<TMachineProductionOrderQueueItem>();
const summaryColumns = getProductionOrderSummaryColumns<TMachineProductionOrderQueueItem>();

export default function TableMachineProductionOrderQueue({
  activeProductionOrderId,
  productionOrdersQueue,
  isLoading,
}: TableMachineProductionOrderQueueProps) {
  const { toaster, userModeMachine, showToastOnTRPCMutation } = useAppContext();
  const navigate = useNavigate();

  const onAssignProductionOrderButtonClick = useCallback(
    async (productionOrderId: number) => {
      if (activeProductionOrderId !== undefined) {
        await navigate({
          search: (prev) => ({
            ...prev,
            dialogMachineProductionOrderQueueOpen: undefined,
            dialogStopProductionOrderOpen: true,
          }),
          to: ".",
        });
        // The toasts are closed on a route change, so it has to be shown after the navigation
        toaster.info({ title: ASSIGN_PRODUCTION_ORDER_REQUIRES_STOP_MESSAGE });
        return;
      }

      if (userModeMachine === undefined) {
        await log(LoggerLevels.error, ASSIGN_PRODUCTION_ORDER_NO_ACTIVE_MACHINE_MESSAGE);
        return;
      }

      await showToastOnTRPCMutation({
        mutation: trpc.machine.updateActiveProductionOrder.mutate({
          machineId: userModeMachine.id,
          productionOrderId,
        }),
        onSuccess: { title: PRODUCTION_ORDER_ASSIGNED_MESSAGE },
        onSubmit: async () =>
          navigate({
            search: (prev) => ({ ...prev, dialogMachineProductionOrderQueueOpen: undefined }),
            to: ".",
          }),
      });
    },
    [activeProductionOrderId, navigate, toaster, userModeMachine, showToastOnTRPCMutation],
  );

  const columns = useMemo(
    () => [
      summaryColumns.reference,
      summaryColumns.description,
      columnHelper.accessor((row) => row.sellOrderLine?.sellOrder?.client?.name ?? "", {
        header: CLIENT_LABEL,
        id: "clientName",
        meta: { dataType: CellDataType.String, filterFieldName: "clientName" },
      }),
      columnHelper.accessor("quantity", {
        header: QUANTITY_LABEL,
      }),
      columnHelper.accessor(
        (row) =>
          row.quantity !== null ? Math.max(row.quantity - (row.producedQuantity?.producedQuantity ?? 0), 0) : undefined,
        {
          header: STATUS_PENDING_LABEL,
          id: "pendingQuantity",
        },
      ),
      summaryColumns.dimension,
      summaryColumns.delivery,
      columnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            disabled={isLoading}
            extraComponentsStart={
              <>
                <ButtonModelAction
                  dialogTriggerTestId={BUTTON_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID}
                  dialogContentTestId={DIALOG_CONTENT_REMOVE_PRODUCTION_ORDER_FROM_MACHINE_QUEUE_TEST_ID}
                  dialogTitle={REMOVE_FROM_QUEUE_LABEL}
                  dialogDescription={REMOVE_FROM_QUEUE_DESCRIPTION}
                  serializedModel={serializeProductionOrder(row.original)}
                  variant="destructive"
                  icon={<MinusIcon />}
                  actionText={REMOVE_LABEL}
                  // Removing the active one would end its production without recording what was produced
                  disabled={row.original.id === activeProductionOrderId}
                  onConfirm={async () => {
                    if (!userModeMachine) {
                      return;
                    }
                    await showToastOnTRPCMutation({
                      mutation: trpc.machineProductionOrderQueue.delete.mutate({
                        machineId: userModeMachine.id,
                        productionOrderId: row.original.id,
                      }),
                      onSuccess: { title: PRODUCTION_ORDER_REMOVED_FROM_QUEUE_MESSAGE },
                    });
                  }}
                />
                {renderProductionOrderBlueprintViewer(row.original)}
                <Button
                  testId={BUTTON_MOVE_PRODUCTION_ORDER_TO_QUEUE_START_TEST_ID}
                  size="icon"
                  title={MOVE_TO_QUEUE_START_LABEL}
                  disabled={row.original.id === productionOrdersQueue?.at(0)?.id}
                  onClick={async () => {
                    if (!userModeMachine) {
                      return;
                    }
                    await showToastOnTRPCMutation({
                      mutation: trpc.machineProductionOrderQueue.moveProductionOrderToMachineQueueStart.mutate({
                        machineId: userModeMachine.id,
                        productionOrderId: row.original.id,
                      }),
                      onSuccess: { title: PRODUCTION_ORDER_PRIORITIZED_MESSAGE },
                    });
                  }}
                >
                  <ArrowUpToLineIcon />
                </Button>
                <Button
                  testId={BUTTON_START_PRODUCTION_ORDER_TEST_ID}
                  size="icon"
                  variant={row.original.id === activeProductionOrderId ? "default" : "success"}
                  title={row.original.id === activeProductionOrderId ? PRODUCING_MACHINE_LABEL : START_PRODUCTION_LABEL}
                  onClick={async () => onAssignProductionOrderButtonClick(row.original.id)}
                  disabled={row.original.id === activeProductionOrderId}
                  clickable={row.original.id !== activeProductionOrderId}
                >
                  {row.original.id === activeProductionOrderId ? <CogWorking /> : <PlayIcon />}
                </Button>
              </>
            }
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
      }),
    ],
    [
      activeProductionOrderId,
      isLoading,
      onAssignProductionOrderButtonClick,
      productionOrdersQueue,
      userModeMachine,
      showToastOnTRPCMutation,
    ],
  );

  return (
    <PendingScope>
      <BaseTable
        testId={TABLE_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID}
        rows={productionOrdersQueue}
        columns={columns}
        skeletonRowsCount={3}
        noDataMessage={NO_QUEUED_PRODUCTION_ORDERS_MESSAGE}
      />
    </PendingScope>
  );
}
