import type { LiveQueryOptions } from "@tanstack/react-db";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import GridMaintenanceOtherModels from "@/components/maintenance/other-models";
import { UserMode } from "@/contexts/app-context";
import { preloadLiveQueries } from "@/lib/preload-live-queries";
import {
  TABLE_CLIENT_TEST_ID,
  TABLE_COATING_TEST_ID,
  TABLE_DELIVERY_METHOD_TEST_ID,
  TABLE_MACHINE_TEST_ID,
  TABLE_MATERIAL_TEST_ID,
  TABLE_PAYMENT_METHOD_TEST_ID,
  TABLE_PRINTER_TEST_ID,
  TABLE_RAW_MATERIAL_TEST_ID,
} from "@/lib/test-ids";
import { MAINTENANCE_LABEL } from "@/messages/home";
import { clientsQuery } from "@/queries/client";
import { coatingsQuery } from "@/queries/coating";
import { deliveryMethodsQuery } from "@/queries/delivery-method";
import { machinesQuery } from "@/queries/machine";
import { materialsQuery } from "@/queries/material";
import { paymentMethodsQuery } from "@/queries/payment-method";
import { printersQuery } from "@/queries/printer";
import { rawMaterialsQuery } from "@/queries/raw-material";
import { optionalIdSchema } from "@/schemas";
import type { TSort } from "@/schemas";
import { tableClientStateSchema } from "@/schemas/client";
import { tableCoatingStateSchema } from "@/schemas/coating";
import { tableDeliveryMethodStateSchema } from "@/schemas/delivery-method";
import { tableMachineStateSchema } from "@/schemas/machine";
import { tableMaterialStateSchema } from "@/schemas/material";
import { tablePaymentMethodStateSchema } from "@/schemas/payment-method";
import { tablePrinterStateSchema } from "@/schemas/printer";
import { tableRawMaterialStateSchema } from "@/schemas/raw-material";
import { dropParamsOfHiddenTabs } from "@/schemas/utils";
import { DEFAULT_NAME_SORTING, MaintenanceTab } from "@/types";

const routeSearchSchema = z
  .object({
    createClient: z.boolean().optional().catch(undefined),
    createMaterial: z.boolean().optional().catch(undefined),
    createCoating: z.boolean().optional().catch(undefined),
    createDeliveryMethod: z.boolean().optional().catch(undefined),
    createMachine: z.boolean().optional().catch(undefined),
    createPaymentMethod: z.boolean().optional().catch(undefined),
    createPrinter: z.boolean().optional().catch(undefined),
    createRawMaterial: z.boolean().optional().catch(undefined),
    editCoatingId: optionalIdSchema.catch(undefined),
    editDeliveryMethodId: optionalIdSchema.catch(undefined),
    editPaymentMethodId: optionalIdSchema.catch(undefined),
    editPrinterId: optionalIdSchema.catch(undefined),
    editRawMaterialId: optionalIdSchema.catch(undefined),
    [TABLE_CLIENT_TEST_ID]: tableClientStateSchema.optional().catch(undefined),
    [TABLE_COATING_TEST_ID]: tableCoatingStateSchema.optional().catch(undefined),
    [TABLE_DELIVERY_METHOD_TEST_ID]: tableDeliveryMethodStateSchema.optional().catch(undefined),
    [TABLE_MACHINE_TEST_ID]: tableMachineStateSchema.optional().catch(undefined),
    [TABLE_MATERIAL_TEST_ID]: tableMaterialStateSchema.optional().catch(undefined),
    [TABLE_PAYMENT_METHOD_TEST_ID]: tablePaymentMethodStateSchema.optional().catch(undefined),
    [TABLE_PRINTER_TEST_ID]: tablePrinterStateSchema.optional().catch(undefined),
    [TABLE_RAW_MATERIAL_TEST_ID]: tableRawMaterialStateSchema.optional().catch(undefined),
    tab: z.string().optional().catch(undefined),
  })
  .transform((search) =>
    dropParamsOfHiddenTabs(search, MaintenanceTab.Client, {
      createClient: MaintenanceTab.Client,
      createMaterial: MaintenanceTab.Material,
      createCoating: MaintenanceTab.Coating,
      createDeliveryMethod: MaintenanceTab.DeliveryMethod,
      createMachine: MaintenanceTab.Machine,
      createPaymentMethod: MaintenanceTab.PaymentMethod,
      createPrinter: MaintenanceTab.Printer,
      createRawMaterial: MaintenanceTab.RawMaterial,
      editCoatingId: MaintenanceTab.Coating,
      editDeliveryMethodId: MaintenanceTab.DeliveryMethod,
      editPaymentMethodId: MaintenanceTab.PaymentMethod,
      editPrinterId: MaintenanceTab.Printer,
      editRawMaterialId: MaintenanceTab.RawMaterial,
    }),
  );

function withNameSorting<TState extends { sorts?: Array<TSort> }>(state: TState | undefined) {
  return { ...state, sorts: state?.sorts ?? DEFAULT_NAME_SORTING };
}

// Only the table of the shown tab renders
function getShownTableQuery(search: z.infer<typeof routeSearchSchema>): LiveQueryOptions | undefined {
  switch (search.tab ?? MaintenanceTab.Client) {
    case MaintenanceTab.Client:
      return clientsQuery(withNameSorting(search[TABLE_CLIENT_TEST_ID]));
    case MaintenanceTab.DeliveryMethod:
      return deliveryMethodsQuery(withNameSorting(search[TABLE_DELIVERY_METHOD_TEST_ID]));
    case MaintenanceTab.PaymentMethod:
      return paymentMethodsQuery(withNameSorting(search[TABLE_PAYMENT_METHOD_TEST_ID]));
    case MaintenanceTab.Machine:
      return machinesQuery(withNameSorting(search[TABLE_MACHINE_TEST_ID]));
    case MaintenanceTab.Coating:
      return coatingsQuery(withNameSorting(search[TABLE_COATING_TEST_ID]));
    case MaintenanceTab.Material:
      return materialsQuery({ ...search[TABLE_MATERIAL_TEST_ID] });
    case MaintenanceTab.RawMaterial:
      return rawMaterialsQuery(withNameSorting(search[TABLE_RAW_MATERIAL_TEST_ID]));
    case MaintenanceTab.Printer:
      return printersQuery(withNameSorting(search[TABLE_PRINTER_TEST_ID]));
    default:
      return undefined;
  }
}

export const Route = createFileRoute("/maintenance")({
  beforeLoad: () => ({
    title: MAINTENANCE_LABEL,
  }),
  loaderDeps: ({ search }) => ({ search }),
  loader: async ({ context, deps }) => {
    const query = getShownTableQuery(deps.search);
    if (query !== undefined) await preloadLiveQueries(context.dbClient, [query]);
  },
  component: GridMaintenanceOtherModels,
  staticData: { userModes: [UserMode.Admin] },
  validateSearch: routeSearchSchema,
});
