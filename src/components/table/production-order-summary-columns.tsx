import DialogBlueprintViewer from "@/components/dialog/blueprint-viewer";
import ShapeIcon from "@/components/icons/shape";
import { createTableColumnHelper } from "@/components/table/column-helper";
import ButtonLink from "@/components/ui/button-link";
import { formatDate, formatPartDimension } from "@/lib/formatters";
import { BLUEPRINTS_OF_PART_TITLE } from "@/messages/blueprint";
import { DESCRIPTION_LABEL, REFERENCE_LABEL, SIZE_LABEL } from "@/messages/common";
import { DELIVERY_LABEL } from "@/messages/sell-order";
import type { TMachineProductionOrderQueueItem } from "@/queries/machine";
import { CellDataType } from "@/types";

type TProductionOrderSummaryRow = Pick<TMachineProductionOrderQueueItem, "part" | "sellOrderLine">;

// Shared by the tables of the queue dialog of a Máquina
export function getProductionOrderSummaryColumns<TRow extends TProductionOrderSummaryRow>() {
  const columnHelper = createTableColumnHelper<TRow>();
  return {
    reference: columnHelper.accessor((row) => row.sellOrderLine?.partReference?.reference, {
      cell: (info) =>
        info.getValue() !== undefined ? (
          <ButtonLink to="/part/$id" params={{ id: info.row.original.part?.id }} target="_blank">
            {info.getValue()}
          </ButtonLink>
        ) : null,
      header: REFERENCE_LABEL,
      id: "partReference",
    }),
    description: columnHelper.accessor((row) => row.part?.description, {
      header: DESCRIPTION_LABEL,
    }),
    dimension: columnHelper.accessor(
      (row) =>
        formatPartDimension({
          width: row.part?.width,
          length: row.part?.length,
        }),
      {
        cell: (info) => (
          <span className="inline-flex items-center gap-1">
            <ShapeIcon shapeName={info.row.original.part?.shape?.name} />
            {info.getValue()}
          </span>
        ),
        header: SIZE_LABEL,
        id: "dimension",
      },
    ),
    delivery: columnHelper.accessor((row) => row.sellOrderLine?.requestedDeliveryDate ?? "", {
      cell: (info) => formatDate(info.getValue()),
      header: DELIVERY_LABEL,
      meta: { dataType: CellDataType.Date, filterFieldName: "requestedDeliveryDate" },
    }),
  };
}

export function renderProductionOrderBlueprintViewer(row: TProductionOrderSummaryRow) {
  return (
    <DialogBlueprintViewer
      title={`${BLUEPRINTS_OF_PART_TITLE} "${row.sellOrderLine?.partReference?.reference ?? row.part?.description}"`}
      blueprints={row.part?.blueprints}
    />
  );
}
