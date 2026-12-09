import { KeyboardMusicIcon, ListIcon } from "lucide-react";

import TableMachineAvailableProductionOrders from "@/components/table/machine-available-production-orders";
import TableMachineProductionOrderQueue from "@/components/table/machine-production-order-queue";
import ButtonLink from "@/components/ui/button-link";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useAppContext } from "@/contexts/app-context";
import {
  BUTTON_DIALOG_TRIGGER_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
  DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID,
} from "@/lib/test-ids";
import {
  PRODUCTION_ORDERS_LABEL,
  QUEUE_LABEL,
  PRODUCTION_ORDER_QUEUE_DESCRIPTION,
  QUEUE_TITLE_PREFIX,
} from "@/messages/production-order";
import type { TMachineProductionOrderQueueItem } from "@/queries/machine";

interface DialogMachineProductionOrderQueueProps extends React.ComponentProps<typeof Dialog> {
  activeProductionOrderId?: number;
  productionOrdersQueue?: Array<TMachineProductionOrderQueueItem>;
  isLoading: boolean;
}

export default function DialogMachineProductionOrderQueue({
  activeProductionOrderId,
  productionOrdersQueue,
  isLoading,
  ...props
}: DialogMachineProductionOrderQueueProps) {
  const { userModeMachine } = useAppContext();

  return (
    <Dialog {...props}>
      <DialogTrigger
        testId={BUTTON_DIALOG_TRIGGER_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID}
        variant="secondary"
        disabled={isLoading}
      >
        <ListIcon className="size-icon-sm" />
        {QUEUE_LABEL}
      </DialogTrigger>
      <DialogContent data-testid={DIALOG_CONTENT_MACHINE_PRODUCTION_ORDER_QUEUE_TEST_ID}>
        <DialogHeader closable={activeProductionOrderId !== undefined}>
          <DialogTitle>
            {QUEUE_TITLE_PREFIX} {userModeMachine?.name ?? "..."}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription>{PRODUCTION_ORDER_QUEUE_DESCRIPTION}</DialogDescription>
        <TableMachineProductionOrderQueue
          productionOrdersQueue={productionOrdersQueue}
          activeProductionOrderId={activeProductionOrderId}
          isLoading={isLoading}
        />
        <TableMachineAvailableProductionOrders />
        <DialogFooter>
          <ButtonLink to="/production-order">
            <KeyboardMusicIcon /> {PRODUCTION_ORDERS_LABEL}
          </ButtonLink>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
