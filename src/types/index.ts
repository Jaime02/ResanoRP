import type { EditableCellRenderProps } from "@/components/table/editable-cell";
import type { translatedEnums } from "@/lib/translations";
import type { TBaseFilters, TBaseModel, TFilterValue, TPagination, TSort } from "@/schemas";

export enum CellDataType {
  String = "string",
  Number = "number",
  Price = "price",
  Decimal = "decimal",
  Boolean = "boolean",
  Date = "date",
  Combobox = "combobox",
  Picker = "picker",
  Enum = "enum",
}

export enum TableMode {
  Disabled = "disabled",
  ReadOnly = "readonly",
  Editable = "editable",
  Picker = "picker",
  Radio = "radio",
}

export enum FormMode {
  ReadOnly = "readOnly",
  Create = "create",
  Update = "update",
  NotApplicable = "notApplicable",
}

export enum TablePartPickerMode {
  PickReferences,
  PickParts,
}

export enum PartTab {
  Info = "info",
  Blueprints = "blueprints",
  Prices = "prices",
  Materials = "materials",
  Components = "components",
  History = "history",
}

export enum MaintenanceTab {
  Client = "client",
  DeliveryMethod = "deliveryMethod",
  PaymentMethod = "paymentMethod",
  Machine = "machine",
  Coating = "coating",
  Material = "material",
  RawMaterial = "rawMaterial",
  Printer = "printer",
  Configuration = "configuration",
}

export enum BackofficeTab {
  Audit = "audit",
  Errors = "errors",
  Debug = "debug",
  Users = "users",
}

export interface TRenderFilterProps {
  value: number | undefined;
  onChange: (value: number | null) => void;
  getFilterValue: (filterId: string) => TFilterValue | undefined;
  setFilterValues: (filterValues: Record<string, TFilterValue>) => void;
}

declare module "@tanstack/react-table" {
  interface ColumnMeta<TFeatures, TData, TValue> {
    dataType?: CellDataType;
    editable?: boolean | ((row: TData) => boolean);
    min?: number;
    filterFieldName?: string;
    cellClassName?: string;
    mergeRowGroup?: boolean;
    // Takes the width the table has beyond its content, so data wider than `size` on another page fits without a shift
    fillWidth?: boolean;
    renderFilter?: (props: TRenderFilterProps) => React.ReactNode;
    renderEditableCell?: (props: EditableCellRenderProps<TData & TBaseModel>) => React.ReactNode;
    renderDate?: (date: Date, row: TData) => React.ReactNode;
    enumName?: keyof typeof translatedEnums;
  }
}

export interface TBaseQueryProps<TFilters extends TBaseFilters> {
  filters?: TFilters;
  sorts?: Array<TSort>;
  pagination?: TPagination | null;
}
export const DEFAULT_PAGINATION: TPagination = { pageIndex: 0, pageSize: 10 };
// Shared by the tables sorted by name and the loader that preloads them, which only matches queries built the same way
export const DEFAULT_NAME_SORTING: Array<TSort> = [{ desc: false, id: "name" }];

export type TFormFieldLabel<TModel> = Partial<Record<keyof TModel, string>>;

type SerializeDateField<T> = T extends Date ? string : T;
export type SerializeDateFields<T> = {
  [K in keyof T]: SerializeDateField<T[K]>;
};

export interface TStatusDisplay {
  statusText: string;
  statusClassName: string;
  tooltipDescription: string | null;
}
