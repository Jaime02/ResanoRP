import type { InitialQueryBuilder } from "@tanstack/react-db";
import { useLiveQuery, inArray, isNull, not, eq, materialize, sum } from "@tanstack/react-db";
import { useMemo } from "react";

import machineCollection from "@/collections/machine";
import machineProductionOrderQueueCollection from "@/collections/machine-production-order-queue";
import partProductionCollection from "@/collections/part-production";
import productionOrderCollection from "@/collections/production-order";
import { isMachineCompatible } from "@/lib/machine";
import { optionalLiveQuery } from "@/lib/preload-live-queries";
import { includesIgnoringAccents } from "@/lib/utils";
import { productionOrderSummaryFields } from "@/queries/production-order";
import type { TSort } from "@/schemas";
import type { TMachineFilters } from "@/schemas/machine";
import { getFilterValue } from "@/schemas/utils";
import type { TBaseQueryProps } from "@/types";

const DEFAULT_SORTING: Array<TSort> = [
  { id: "maxDiameter", desc: false },
  { id: "id", desc: false },
];

// Shared with the loader of the production history, which preloads the machines its Máquina filter shows
export function machinesQuery({ filters, sorts }: TBaseQueryProps<TMachineFilters> = {}) {
  return {
    queryKey: ["machines", filters, sorts],
    query: (q: InitialQueryBuilder) => {
      let query = q.from({ machine: machineCollection });
      const name = getFilterValue(filters, "name");
      if (name != null) {
        query = query.fn.where(({ machine }) => includesIgnoringAccents(machine.name, name));
      }
      if (getFilterValue(filters, "activeProductionOrderIds") != null) {
        query = query.where(({ machine }) =>
          inArray(machine.activeProductionOrderId, getFilterValue(filters, "activeProductionOrderIds") ?? []),
        );
      }
      if (getFilterValue(filters, "excludeItemIds") != null) {
        query = query.where(({ machine }) => not(inArray(machine.id, getFilterValue(filters, "excludeItemIds") ?? [])));
      }
      const compatiblePartWidth = getFilterValue(filters, "compatiblePartWidth");
      if (compatiblePartWidth != null) {
        query = query.fn.where(({ machine }) => isMachineCompatible(machine, compatiblePartWidth));
      }
      if (getFilterValue(filters, "deletedAt") !== true) {
        query = query.where(({ machine }) => isNull(machine.deletedAt));
      }

      for (const sort of sorts ?? DEFAULT_SORTING) {
        query = query.orderBy(({ machine }) => machine[sort.id as keyof typeof machine], {
          direction: sort.desc ? "desc" : "asc",
          nulls: "last",
        });
      }

      return query
        .select(({ machine }) => ({
          ...machine,
        }))
        .distinct();
    },
  };
}

export function useQueryMachines({
  skip = false,
  ...props
}: TBaseQueryProps<TMachineFilters> & { skip?: boolean } = {}) {
  const { data, ...rest } = useLiveQuery(optionalLiveQuery(skip ? undefined : machinesQuery(props)));
  const machines = useMemo(() => data ?? [], [data]);
  return { ...rest, data: machines };
}

// Shared with the root loader, which preloads the machine of the user mode on the server
export function machineByIdQuery(id: number) {
  return {
    queryKey: ["machineById", id],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ machine: machineCollection })
        .where(({ machine }) => eq(machine.id, id))
        .findOne(),
  };
}

export function useQueryMachineById(id?: number) {
  return useLiveQuery(optionalLiveQuery(id === undefined ? undefined : machineByIdQuery(id)));
}

// Shared with the loader of the production panel
export function machineProductionOrderQueueQuery(machineId: number) {
  return {
    queryKey: ["machineProductionOrderQueue", machineId],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ machineProductionOrderQueue: machineProductionOrderQueueCollection })
        .where(({ machineProductionOrderQueue }) => eq(machineProductionOrderQueue.machineId, machineId))
        .innerJoin({ productionOrder: productionOrderCollection }, ({ productionOrder, machineProductionOrderQueue }) =>
          eq(machineProductionOrderQueue.productionOrderId, productionOrder.id),
        )
        .select(({ productionOrder }) => ({
          ...productionOrder,
          ...productionOrderSummaryFields(q, productionOrder),
          producedQuantity: materialize(
            q
              .from({ partProduction: partProductionCollection })
              .where(({ partProduction }) => eq(partProduction.productionOrderId, productionOrder.id))
              .select(({ partProduction }) => ({ producedQuantity: sum(partProduction.quantity) }))
              .findOne(),
          ),
        }))
        .orderBy(({ machineProductionOrderQueue }) => machineProductionOrderQueue.timestamp, "desc"),
  };
}

export function useQueryMachineProductionOrderQueue({ machineId }: { machineId?: number }) {
  return useLiveQuery(
    optionalLiveQuery(machineId === undefined ? undefined : machineProductionOrderQueueQuery(machineId)),
  );
}
export type TMachineProductionOrderQueueItem = NonNullable<
  ReturnType<typeof useQueryMachineProductionOrderQueue>["data"]
>[number];
