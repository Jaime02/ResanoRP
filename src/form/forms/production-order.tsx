import { useDbClient } from "@tanstack/react-db";
import { useSelector } from "@tanstack/react-store";
import { TriangleAlertIcon } from "lucide-react";

import productionOrderCollection from "@/collections/production-order";
import LayoutBlueprintViewer from "@/components/pdf/layout-blueprint-viewer";
import ButtonDeleteModel from "@/components/table/button-delete-model";
import ButtonRestoreModel from "@/components/table/button-restore-model";
import TablePartProductionHistory from "@/components/table/part-production-history";
import TableQualityControl from "@/components/table/quality-control";
import { Badge } from "@/components/ui/badge";
import ButtonLink from "@/components/ui/button-link";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import DateInput from "@/components/ui/date-input";
import Header from "@/components/ui/header";
import { ResizablePanel, ResizablePanelGroup, ResizablePanelSeparator } from "@/components/ui/resizable";
import { Separator } from "@/components/ui/separator";
import { useAppContext } from "@/contexts/app-context";
import { FormContextProvider } from "@/form";
import FieldLabel from "@/form/components/field-label";
import FieldLayoutContainer from "@/form/components/field-layout-container";
import PartFields from "@/form/components/part-fields";
import ProductionOrderFields from "@/form/components/production-order-fields";
import type { UseProductionOrderFormProps } from "@/form/hooks/use-production-order";
import useProductionOrderForm from "@/form/hooks/use-production-order";
import { hasDefaultQualityControl } from "@/lib/production-order";
import { serializeProductionOrder } from "@/lib/serializers";
import {
  BADGE_PRODUCTION_ORDER_DELETED_TEST_ID,
  BUTTON_LINK_PART_TEST_ID,
  FORM_PRODUCTION_ORDER_NOTES_TEST_ID,
  FORM_PRODUCTION_ORDER_PART_TEST_ID,
  FORM_PRODUCTION_ORDER_QUALITY_CONTROL_TEST_ID,
  FORM_PRODUCTION_ORDER_QUANTITY_TEST_ID,
  FORM_PRODUCTION_ORDER_URGENT_TEST_ID,
} from "@/lib/test-ids";
import { cn } from "@/lib/utils";
import { BLUEPRINTS_TITLE } from "@/messages/blueprint";
import {
  DELETE_LABEL,
  DELIVERY_DATE_LABEL,
  NOT_SPECIFIED_MESSAGE,
  NOTES_LABEL,
  PART_LABEL,
  REFERENCE_LABEL,
  RESTORE_LABEL,
} from "@/messages/common";
import {
  PRODUCTION_HISTORY_TITLE,
  PRODUCTION_ORDER_DELETE_MESSAGE,
  PRODUCTION_ORDER_DELETE_TITLE,
  PRODUCTION_ORDER_DELETED_MESSAGE,
  PRODUCTION_ORDER_RESTORE_MESSAGE,
  PRODUCTION_ORDER_RESTORE_TITLE,
  PRODUCTION_ORDER_RESTORED_MESSAGE,
  QUALITY_CONTROL_LABEL,
  QUANTITY_TO_PRODUCE_LABEL,
  URGENT_LABEL,
} from "@/messages/production-order";
import { SELL_ORDER_LABEL, VIEW_SELL_ORDER_LABEL } from "@/messages/sell-order";
import { useQueryPartBlueprints } from "@/queries/part";
import { useQueryActiveProductionOrder } from "@/queries/production-order";
import trpc from "@/trpc/trpc-client";
import { FormMode, TablePartPickerMode } from "@/types";

interface FormProductionOrderProps extends Pick<
  UseProductionOrderFormProps,
  "requestedFormMode" | "onSubmit" | "createSellOrderLineId"
> {
  productionOrderId?: number;
  showBlueprints?: boolean;
  alignStart?: boolean;
}

export default function FormProductionOrder({
  requestedFormMode,
  productionOrderId,
  createSellOrderLineId,
  onSubmit,
  showBlueprints = true,
  alignStart = false,
}: FormProductionOrderProps) {
  const dbClient = useDbClient();
  const { showToastOnTransaction, showToastOnTRPCMutation } = useAppContext();
  const { form, formMode, isLoading, productionOrder, sellOrderLine, validationSchema } = useProductionOrderForm({
    createSellOrderLineId,
    editProductionOrderId: productionOrderId,
    onSubmit,
    requestedFormMode,
  });
  const { data: productionOrderDetail } = useQueryActiveProductionOrder({ productionOrderId });
  const partReferenceToProduce =
    sellOrderLine != null && "partReference" in sellOrderLine ? sellOrderLine.partReference : undefined;
  const pickedPartId = useSelector(form.store, (state) => state.values.partId);
  const { data: pickedPartBlueprints } = useQueryPartBlueprints(pickedPartId);
  const notesField = (
    <form.AppField
      name="notes"
      children={(field) => <field.TextareaInput id={FORM_PRODUCTION_ORDER_NOTES_TEST_ID} label={NOTES_LABEL} />}
    />
  );
  const checkboxFields = (formMode === FormMode.Create || formMode === FormMode.Update) && (
    <div className="flex flex-row gap-4">
      <form.AppField
        name="qualityControl"
        children={(field) => (
          <field.Checkbox id={FORM_PRODUCTION_ORDER_QUALITY_CONTROL_TEST_ID} label={QUALITY_CONTROL_LABEL} />
        )}
      />
      <form.AppField
        name="urgent"
        children={(field) => <field.Checkbox id={FORM_PRODUCTION_ORDER_URGENT_TEST_ID} label={URGENT_LABEL} />}
      />
    </div>
  );

  return (
    <FormContextProvider form={form} formMode={formMode} validationSchema={validationSchema} className="w-full grow">
      <ResizablePanelGroup orientation="horizontal" className="h-auto grow">
        <ResizablePanel className={cn("flex min-w-0 flex-col", alignStart ? "items-start" : "items-center")}>
          <div className={cn("flex w-fit max-w-full flex-col gap-3", alignStart ? "items-start" : "items-center")}>
            <div className={cn("flex flex-col gap-3", alignStart ? "items-start" : "items-center")}>
              {productionOrder?.deletedAt && (
                <Badge variant="destructive" size="lg" testId={BADGE_PRODUCTION_ORDER_DELETED_TEST_ID}>
                  <TriangleAlertIcon className="size-icon" />
                  {PRODUCTION_ORDER_DELETED_MESSAGE}
                </Badge>
              )}
              {formMode !== FormMode.Create && (
                <div
                  className={cn(
                    "flex flex-row flex-wrap items-start gap-3",
                    alignStart ? "justify-start" : "justify-center",
                  )}
                >
                  <Card>
                    <CardHeader>
                      <CardTitle>
                        <ButtonLink
                          testId={BUTTON_LINK_PART_TEST_ID}
                          to="/part/$id"
                          params={{ id: productionOrderDetail?.part?.id }}
                          target="_blank"
                          disabled={productionOrderDetail?.part === undefined}
                        >
                          {PART_LABEL}
                        </ButtonLink>
                      </CardTitle>
                    </CardHeader>
                    <PartFields
                      part={productionOrderDetail?.part}
                      productionOrderId={productionOrderDetail?.id}
                      canTakeMaterial={formMode !== FormMode.ReadOnly}
                      hideEmptyFields={formMode === FormMode.ReadOnly}
                    />
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>Orden de producción {productionOrder?.id}</CardTitle>
                    </CardHeader>
                    <ProductionOrderFields
                      productionOrder={productionOrderDetail}
                      producedQuantity={productionOrder?.producedQuantity?.producedQuantity}
                      hideEmptyFields={formMode === FormMode.ReadOnly}
                    />
                    {!(formMode === FormMode.ReadOnly && (productionOrder?.notes ?? "") === "") && notesField}
                    {checkboxFields}
                  </Card>
                  {productionOrderDetail?.qualityControl === true && (
                    <TableQualityControl
                      key={productionOrderDetail.id}
                      productionOrder={productionOrderDetail}
                      readOnly
                    />
                  )}
                </div>
              )}
              {/* Created by hand there is no Pedido to show yet */}
              {formMode === FormMode.Create && sellOrderLine != null && (
                <div className="flex flex-row flex-wrap justify-center gap-2">
                  {partReferenceToProduce != null && (
                    <FieldLayoutContainer>
                      <FieldLabel>{REFERENCE_LABEL}</FieldLabel>
                      <ButtonLink to="/part/$id" params={{ id: partReferenceToProduce.partId }} target="_blank">
                        {partReferenceToProduce.reference}
                      </ButtonLink>
                    </FieldLayoutContainer>
                  )}
                  <FieldLayoutContainer>
                    <FieldLabel>{SELL_ORDER_LABEL}</FieldLabel>
                    <ButtonLink to="/sell-order/$id" params={{ id: sellOrderLine.sellOrder?.id }} target="_blank">
                      {sellOrderLine.sellOrder?.clientReference ??
                        (sellOrderLine.sellOrder?.id !== undefined
                          ? String(sellOrderLine.sellOrder.id)
                          : VIEW_SELL_ORDER_LABEL)}
                    </ButtonLink>
                  </FieldLayoutContainer>
                  <FieldLayoutContainer>
                    <FieldLabel>{DELIVERY_DATE_LABEL}</FieldLabel>
                    <DateInput
                      date={sellOrderLine.requestedDeliveryDate}
                      disabled
                      emptyMessage={NOT_SPECIFIED_MESSAGE}
                    />
                  </FieldLayoutContainer>
                </div>
              )}
              {formMode === FormMode.Create && (
                <>
                  {partReferenceToProduce == null && (
                    <form.AppField
                      name="partId"
                      children={(field) => (
                        <field.PickerPart
                          id={FORM_PRODUCTION_ORDER_PART_TEST_ID}
                          label={PART_LABEL}
                          pickerMode={TablePartPickerMode.PickParts}
                          onRowSelect={(row) => field.handleChange(row?.partId ?? null)}
                        />
                      )}
                    />
                  )}
                  <div className="flex flex-row flex-wrap items-start justify-center gap-3">
                    <form.AppField
                      name="quantity"
                      listeners={{
                        onChange: ({ value }) => form.setFieldValue("qualityControl", hasDefaultQualityControl(value)),
                      }}
                      children={(field) => (
                        <field.NumberInput
                          id={FORM_PRODUCTION_ORDER_QUANTITY_TEST_ID}
                          label={QUANTITY_TO_PRODUCE_LABEL}
                        />
                      )}
                    />
                    {notesField}
                  </div>
                  {checkboxFields}
                </>
              )}
              {formMode !== FormMode.ReadOnly && (
                <div className="flex w-full flex-row justify-end gap-2">
                  {formMode !== FormMode.Create && (
                    <ButtonDeleteModel
                      dialogTitle={PRODUCTION_ORDER_DELETE_TITLE}
                      dialogDescription={PRODUCTION_ORDER_DELETE_MESSAGE}
                      serializedModel={productionOrder && serializeProductionOrder(productionOrder)}
                      onConfirm={async () => {
                        if (productionOrder?.id === undefined) return;
                        await showToastOnTransaction({
                          transaction: () =>
                            dbClient.collection(productionOrderCollection).delete(productionOrder.id, {
                              optimistic: import.meta.env.VITE_ENV_NAME !== "test",
                            }),
                          onSuccess: { title: PRODUCTION_ORDER_DELETED_MESSAGE },
                        });
                      }}
                      triggerExtraComponents={DELETE_LABEL}
                      size="default"
                    />
                  )}
                  <form.ButtonSubmit disableIfPristine={formMode !== FormMode.Create} />
                </div>
              )}
              {productionOrder?.deletedAt && (
                <div className="flex w-full flex-row justify-end gap-2">
                  <ButtonRestoreModel
                    dialogTitle={PRODUCTION_ORDER_RESTORE_TITLE}
                    dialogDescription={PRODUCTION_ORDER_RESTORE_MESSAGE}
                    serializedModel={serializeProductionOrder(productionOrder)}
                    triggerExtraComponents={RESTORE_LABEL}
                    size="default"
                    onConfirm={async () =>
                      showToastOnTRPCMutation({
                        mutation: trpc.productionOrder.restore.mutate({ id: productionOrder.id }),
                        onSuccess: { title: PRODUCTION_ORDER_RESTORED_MESSAGE },
                      })
                    }
                  />
                </div>
              )}
            </div>
            <Separator orientation="horizontal" />
            <TablePartProductionHistory
              title={PRODUCTION_HISTORY_TITLE}
              partId={productionOrder?.part?.id ?? pickedPartId ?? undefined}
              skipQueries={isLoading}
            />
          </div>
        </ResizablePanel>
        {showBlueprints && (
          <>
            <ResizablePanelSeparator />
            <ResizablePanel className="flex min-h-0 min-w-0 flex-col gap-3">
              <Header>{BLUEPRINTS_TITLE}</Header>
              <LayoutBlueprintViewer
                blueprints={productionOrder?.part?.blueprints ?? pickedPartBlueprints}
                stackedFiles
                layoutClassName="grow basis-0"
                pdfViewerClassName="grow w-full"
              />
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
    </FormContextProvider>
  );
}
