import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceConfiguration from "@/components/maintenance/configuration";
import TableMaintenanceCoating from "@/components/maintenance/table-coating";
import TableMaintenanceDeliveryMethod from "@/components/maintenance/table-delivery-method";
import TableMaintenanceMachine from "@/components/maintenance/table-machine";
import TableMaintenanceMaterial from "@/components/maintenance/table-material";
import TableMaintenancePaymentMethod from "@/components/maintenance/table-payment-method";
import TableMaintenancePrinter from "@/components/maintenance/table-printer";
import TableMaintenanceRawMaterial from "@/components/maintenance/table-raw-material";
import TableClient from "@/components/table/client";
import ButtonLink from "@/components/ui/button-link";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  BUTTON_LINK_BACKOFFICE_TEST_ID,
  TABLE_CLIENT_TEST_ID,
  TABLE_COATING_TEST_ID,
  TABLE_DELIVERY_METHOD_TEST_ID,
  TABLE_MACHINE_TEST_ID,
  TABLE_MATERIAL_TEST_ID,
  TABLE_PAYMENT_METHOD_TEST_ID,
  TABLE_PRINTER_TEST_ID,
  TABLE_RAW_MATERIAL_TEST_ID,
} from "@/lib/test-ids";
import { BACKOFFICE_LABEL } from "@/messages/backoffice";
import {
  CLIENTS_LABEL,
  COATINGS_LABEL,
  CONFIGURATION_LABEL,
  DELIVERY_METHODS_LABEL,
  MACHINES_LABEL,
  PAYMENT_METHODS_LABEL,
  PRINTERS_LABEL,
  RAW_MATERIALS_LABEL,
} from "@/messages/maintenance";
import { MATERIALS_LABEL } from "@/messages/material";

export default function OtherModels() {
  const navigate = useNavigate();
  const {
    tab,
    editDeliveryMethodId,
    [TABLE_COATING_TEST_ID]: tableCoatingState,
    [TABLE_DELIVERY_METHOD_TEST_ID]: tableDeliveryMethodState,
    [TABLE_MACHINE_TEST_ID]: tableMachineState,
    [TABLE_MATERIAL_TEST_ID]: tableMaterialState,
    [TABLE_PAYMENT_METHOD_TEST_ID]: tablePaymentMethodState,
    [TABLE_PRINTER_TEST_ID]: tablePrinterState,
    [TABLE_RAW_MATERIAL_TEST_ID]: tableRawMaterialState,
    createClient,
    [TABLE_CLIENT_TEST_ID]: tableClientState,
    createDeliveryMethod,
    editPaymentMethodId,
    createPaymentMethod,
    editPrinterId,
    createPrinter,
    createMachine,
    editCoatingId,
    createCoating,
    createMaterial,
    editRawMaterialId,
    createRawMaterial,
  } = useSearch({
    from: "/maintenance",
  });

  const defaultTab = "client";

  const handleTabChange = useCallback(
    async (value: string) => {
      await navigate({
        replace: true,
        search: (prev) => ({ ...prev, tab: value !== defaultTab ? value : undefined }),
        to: ".",
      });
    },
    [navigate],
  );

  return (
    <Tabs value={tab ?? defaultTab} onValueChange={handleTabChange}>
      <TabsList className="self-center">
        <TabsTrigger value="client">{CLIENTS_LABEL}</TabsTrigger>
        <TabsTrigger value="deliveryMethod">{DELIVERY_METHODS_LABEL}</TabsTrigger>
        <TabsTrigger value="paymentMethod">{PAYMENT_METHODS_LABEL}</TabsTrigger>
        <TabsTrigger value="machine">{MACHINES_LABEL}</TabsTrigger>
        <TabsTrigger value="coating">{COATINGS_LABEL}</TabsTrigger>
        <TabsTrigger value="material">{MATERIALS_LABEL}</TabsTrigger>
        <TabsTrigger value="rawMaterial">{RAW_MATERIALS_LABEL}</TabsTrigger>
        <TabsTrigger value="printer">{PRINTERS_LABEL}</TabsTrigger>
        <TabsTrigger value="configuration">{CONFIGURATION_LABEL}</TabsTrigger>
      </TabsList>
      <TabsContent value="client">
        <TableClient createClient={createClient} state={tableClientState} />
      </TabsContent>
      <TabsContent value="deliveryMethod">
        <TableMaintenanceDeliveryMethod
          editDeliveryMethodId={editDeliveryMethodId}
          createDeliveryMethod={createDeliveryMethod}
          state={tableDeliveryMethodState}
        />
      </TabsContent>
      <TabsContent value="paymentMethod">
        <TableMaintenancePaymentMethod
          editPaymentMethodId={editPaymentMethodId}
          createPaymentMethod={createPaymentMethod}
          state={tablePaymentMethodState}
        />
      </TabsContent>
      <TabsContent value="machine">
        <TableMaintenanceMachine createMachine={createMachine} state={tableMachineState} />
      </TabsContent>
      <TabsContent value="coating">
        <TableMaintenanceCoating
          editCoatingId={editCoatingId}
          createCoating={createCoating}
          state={tableCoatingState}
        />
      </TabsContent>
      <TabsContent value="material">
        <TableMaintenanceMaterial createMaterial={createMaterial} state={tableMaterialState} />
      </TabsContent>
      <TabsContent value="rawMaterial">
        <TableMaintenanceRawMaterial
          editRawMaterialId={editRawMaterialId}
          createRawMaterial={createRawMaterial}
          state={tableRawMaterialState}
        />
      </TabsContent>
      <TabsContent value="printer">
        <TableMaintenancePrinter
          editPrinterId={editPrinterId}
          createPrinter={createPrinter}
          state={tablePrinterState}
        />
      </TabsContent>
      <TabsContent value="configuration">
        <MaintenanceConfiguration />
        <ButtonLink testId={BUTTON_LINK_BACKOFFICE_TEST_ID} to="/backoffice" className="self-start">
          {BACKOFFICE_LABEL}
        </ButtonLink>
      </TabsContent>
    </Tabs>
  );
}
