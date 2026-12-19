import type { Column } from "@tanstack/react-table";

import type { TBaseTableFeatures } from "@/components/table/base-table";
import type { TBaseModel } from "@/schemas";

export function getHeaderControls<TRow extends TBaseModel = TBaseModel>(column: Column<TBaseTableFeatures, TRow>) {
  return {
    canBeFiltered: column.getCanFilter() && column.columnDef.meta?.dataType !== undefined,
    canBeSorted: column.getCanSort(),
  };
}
