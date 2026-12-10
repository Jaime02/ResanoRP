import { KeyboardMusicIcon, ListPlusIcon } from "lucide-react";
import { useMemo } from "react";

import BaseTable from "@/components/table/base-table";
import { createTableColumnHelper } from "@/components/table/column-helper";
import {
  getProductionOrderSummaryColumns,
  renderProductionOrderBlueprintViewer,
} from "@/components/table/production-order-summary-columns";
import { Button } from "@/components/ui/button";
import ButtonLink from "@/components/ui/button-link";
import { ModelActions } from "@/components/ui/model-actions";
import { PendingScope } from "@/components/ui/pending-scope";
import { useAppContext } from "@/contexts/app-context";
import {
  BUTTON_ADD_PRODUCTION_ORDER_TO_MACHINE_QUEUE_TEST_ID,
  TABLE_MACHINE_AVAILABLE_PRODUCTION_ORDERS_TEST_ID,
} from "@/lib/test-ids";
import { ACTIONS_LABEL } from "@/messages/common";
import { MACHINES_LABEL } from "@/messages/maintenance";
import {
  ADD_TO_QUEUE_LABEL,
  AVAILABLE_PRODUCTION_ORDERS_TITLE,
  NO_AVAILABLE_PRODUCTION_ORDERS_MESSAGE,
  PRODUCTION_ORDER_QUEUED_MESSAGE,
  PRODUCTION_ORDERS_LABEL,
} from "@/messages/production-order";
import type { TMachineAvailableProductionOrder } from "@/queries/production-order";
import { useQueryMachineAvailableProductionOrders } from "@/queries/production-order";
import type { TTableState } from "@/schemas";
import trpc from "@/trpc/trpc-client";

const columnHelper = createTableColumnHelper<TMachineAvailableProductionOrder>();
const summaryColumns = getProductionOrderSummaryColumns<TMachineAvailableProductionOrder>();
const STATE: TTableState = { pagination: null };

export default function TableMachineAvailableProductionOrders() {
  const { userModeMachine, showToastOnTRPCMutation } = useAppContext();
  const { data: availableProductionOrders, isLoading } = useQueryMachineAvailableProductionOrders(userModeMachine);

  const columns = useMemo(
    () => [
      summaryColumns.reference,
      summaryColumns.description,
      summaryColumns.dimension,
      summaryColumns.delivery,
      columnHelper.accessor((row) => row.otherMachines.map((machine) => machine.name).join(", "), {
        header: MACHINES_LABEL,
        id: "otherMachines",
      }),
      columnHelper.display({
        cell: ({ row }) => (
          <ModelActions
            disabled={isLoading}
            extraComponentsStart={
              <>
                {renderProductionOrderBlueprintViewer(row.original)}
                <Button
                  testId={BUTTON_ADD_PRODUCTION_ORDER_TO_MACHINE_QUEUE_TEST_ID}
                  size="icon"
                  variant="success"
                  title={ADD_TO_QUEUE_LABEL}
                  onClick={async () => {
                    if (!userModeMachine) {
                      return;
                    }
                    await showToastOnTRPCMutation({
                      mutation: trpc.machineProductionOrderQueue.create.mutate({
                        machineId: userModeMachine.id,
                        productionOrderId: row.original.id,
                      }),
                      onSuccess: { title: PRODUCTION_ORDER_QUEUED_MESSAGE },
                    });
                  }}
                >
                  <ListPlusIcon />
                </Button>
              </>
            }
          />
        ),
        header: ACTIONS_LABEL,
        id: "actions",
      }),
    ],
    [isLoading, userModeMachine, showToastOnTRPCMutation],
  );

  return (
    <PendingScope>
      <BaseTable
        testId={TABLE_MACHINE_AVAILABLE_PRODUCTION_ORDERS_TEST_ID}
        // Shrinks before the dialog does, so that the table scrolls only once the dialog reaches its max height
        className="min-h-0"
        title={AVAILABLE_PRODUCTION_ORDERS_TITLE}
        headerEndContent={
          <ButtonLink to="/production-order">
            <KeyboardMusicIcon /> {PRODUCTION_ORDERS_LABEL}
          </ButtonLink>
        }
        rows={availableProductionOrders}
        columns={columns}
        state={STATE}
        isLoading={isLoading}
        skeletonRowsCount={3}
        noDataMessage={NO_AVAILABLE_PRODUCTION_ORDERS_MESSAGE}
      />
    </PendingScope>
  );
}
