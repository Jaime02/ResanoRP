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
import { MaintenanceTab } from "@/types";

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

  const handleTabChange = useCallback(
    async (value: string) => {
      await navigate({
        replace: true,
        search: (prev) => ({ ...prev, tab: value !== MaintenanceTab.Client ? value : undefined }),
        to: ".",
      });
    },
    [navigate],
  );

  return (
    <Tabs value={tab ?? MaintenanceTab.Client} onValueChange={handleTabChange}>
      <TabsList className="self-center">
        <TabsTrigger value={MaintenanceTab.Client}>{CLIENTS_LABEL}</TabsTrigger>
        <TabsTrigger value={MaintenanceTab.DeliveryMethod}>{DELIVERY_METHODS_LABEL}</TabsTrigger>
        <TabsTrigger value={MaintenanceTab.PaymentMethod}>{PAYMENT_METHODS_LABEL}</TabsTrigger>
        <TabsTrigger value={MaintenanceTab.Machine}>{MACHINES_LABEL}</TabsTrigger>
        <TabsTrigger value={MaintenanceTab.Coating}>{COATINGS_LABEL}</TabsTrigger>
        <TabsTrigger value={MaintenanceTab.Material}>{MATERIALS_LABEL}</TabsTrigger>
        <TabsTrigger value={MaintenanceTab.RawMaterial}>{RAW_MATERIALS_LABEL}</TabsTrigger>
        <TabsTrigger value={MaintenanceTab.Printer}>{PRINTERS_LABEL}</TabsTrigger>
        <TabsTrigger value={MaintenanceTab.Configuration}>{CONFIGURATION_LABEL}</TabsTrigger>
      </TabsList>
      <TabsContent value={MaintenanceTab.Client}>
        <TableClient createClient={createClient} state={tableClientState} />
      </TabsContent>
      <TabsContent value={MaintenanceTab.DeliveryMethod}>
        <TableMaintenanceDeliveryMethod
          editDeliveryMethodId={editDeliveryMethodId}
          createDeliveryMethod={createDeliveryMethod}
          state={tableDeliveryMethodState}
        />
      </TabsContent>
      <TabsContent value={MaintenanceTab.PaymentMethod}>
        <TableMaintenancePaymentMethod
          editPaymentMethodId={editPaymentMethodId}
          createPaymentMethod={createPaymentMethod}
          state={tablePaymentMethodState}
        />
      </TabsContent>
      <TabsContent value={MaintenanceTab.Machine}>
        <TableMaintenanceMachine createMachine={createMachine} state={tableMachineState} />
      </TabsContent>
      <TabsContent value={MaintenanceTab.Coating}>
        <TableMaintenanceCoating
          editCoatingId={editCoatingId}
          createCoating={createCoating}
          state={tableCoatingState}
        />
      </TabsContent>
      <TabsContent value={MaintenanceTab.Material}>
        <TableMaintenanceMaterial createMaterial={createMaterial} state={tableMaterialState} />
      </TabsContent>
      <TabsContent value={MaintenanceTab.RawMaterial}>
        <TableMaintenanceRawMaterial
          editRawMaterialId={editRawMaterialId}
          createRawMaterial={createRawMaterial}
          state={tableRawMaterialState}
        />
      </TabsContent>
      <TabsContent value={MaintenanceTab.Printer}>
        <TableMaintenancePrinter
          editPrinterId={editPrinterId}
          createPrinter={createPrinter}
          state={tablePrinterState}
        />
      </TabsContent>
      <TabsContent value={MaintenanceTab.Configuration}>
        <ButtonLink testId={BUTTON_LINK_BACKOFFICE_TEST_ID} to="/backoffice" className="self-center">
          {BACKOFFICE_LABEL}
        </ButtonLink>
        <MaintenanceConfiguration />
      </TabsContent>
    </Tabs>
  );
}
