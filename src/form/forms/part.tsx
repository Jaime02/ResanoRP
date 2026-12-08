import { useNavigate } from "@tanstack/react-router";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useCallback, useRef } from "react";

import DialogCreateBlueprint from "@/components/dialog/create-blueprint";
import LayoutBlueprint from "@/components/pdf/layout-blueprint-viewer";
import ButtonRestoreModel from "@/components/table/button-restore-model";
import TablePartComponents from "@/components/table/part-component";
import TablePartFeatures from "@/components/table/part-feature";
import TablePartMaterials from "@/components/table/part-material";
import TablePartPrice from "@/components/table/part-price";
import TablePartProductionHistory from "@/components/table/part-production-history";
import PartReferencesTable from "@/components/table/part-reference";
import TablePartTransactions from "@/components/table/part-transactions";
import { Badge } from "@/components/ui/badge";
import ButtonLink from "@/components/ui/button-link";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAppContext } from "@/contexts/app-context";
import { FormContextProvider } from "@/form";
import { FormCreateBlueprint } from "@/form/forms/blueprint";
import FormCreatePartPrices from "@/form/forms/create-part-prices";
import type usePartForm from "@/form/hooks/use-part";
import { serializePart } from "@/lib/serializers";
import {
  BADGE_PART_DELETED_TEST_ID,
  BUTTON_ADD_BLUEPRINT_TEST_ID,
  CARD_CREATE_PART_REFERENCE_TEST_ID,
  COMBOBOX_CLIENT_TEST_ID,
  COMBOBOX_COATING_TEST_ID,
  COMBOBOX_SHAPE_TEST_ID,
  DIALOG_CREATE_EDIT_PART_COATING_TEST_ID,
  DIALOG_CREATE_EDIT_PART_DESCRIPTION_TEST_ID,
  DIALOG_CREATE_EDIT_PART_NOTES_TEST_ID,
  DIALOG_CREATE_EDIT_PART_REFERENCE_CLIENT_DESCRIPTION_TEST_ID,
  DIALOG_CREATE_EDIT_PART_REFERENCE_CLIENT_ID_TEST_ID,
  DIALOG_CREATE_EDIT_PART_REFERENCE_REFERENCE_TEST_ID,
  DIALOG_CREATE_EDIT_PART_SHAPE_TEST_ID,
  FORM_PART_TEST_ID,
  INPUT_LENGTH_CREATE_EDIT_PART_DIALOG_TEST_ID,
  INPUT_LENGTH_TEST_ID,
  INPUT_WIDTH_CREATE_EDIT_PART_DIALOG_TEST_ID,
  INPUT_WIDTH_TEST_ID,
  TABLE_PART_DELIVERY_NOTE_CONSUMPTIONS_TEST_ID,
  TABLE_PART_PRICES_TEST_ID,
} from "@/lib/test-ids";
import { ADD_BLUEPRINT_LABEL, BLUEPRINTS_TITLE } from "@/messages/blueprint";
import { DESCRIPTION_LABEL, HISTORY_LABEL, NOTES_LABEL, REFERENCE_LABEL, RESTORE_LABEL } from "@/messages/common";
import { MATERIALS_LABEL } from "@/messages/material";
import {
  CLIENT_REFERENCE_DESCRIPTION_LABEL,
  PART_COMPONENTS_TITLE,
  PART_CREATE_TITLE,
  PART_EDIT_TITLE,
  PART_FEATURES_TITLE,
  PART_LENGTH_LABEL,
  PART_REFERENCES_TITLE,
  PART_RESTORE_MESSAGE,
  PART_RESTORE_TITLE,
  PART_RESTORED_MESSAGE,
  PART_DELETED_MESSAGE,
  GENERAL_LABEL,
  PART_TRANSACTIONS_TITLE,
} from "@/messages/part";
import { PRICES_TITLE } from "@/messages/part-price";
import { PRODUCTION_HISTORY_TITLE } from "@/messages/production-order";
import type { TPartForm } from "@/queries/part";
import type { TCompatiblePartMaterial } from "@/queries/part-material";
import trpc from "@/trpc/trpc-client";
import { FormMode, PartTab, TableMode } from "@/types";

const formModeToTableModeMap: Record<FormMode, TableMode> = {
  [FormMode.Create]: TableMode.Disabled,
  [FormMode.Update]: TableMode.Editable,
  [FormMode.ReadOnly]: TableMode.ReadOnly,
  [FormMode.NotApplicable]: TableMode.ReadOnly,
};

interface FormPartProps extends Pick<
  ReturnType<typeof usePartForm>,
  "form" | "isLoading" | "validationSchema" | "formMode"
> {
  testId?: string;
  part?: TPartForm;
  tab?: string;
  showCreatePartPrice?: boolean;
  createBlueprint?: boolean;
  createPartReference?: boolean;
  createPartFeature?: boolean;
  createPartComponent?: boolean;
  editPartReferenceId?: number;
  leftHeaderComponents?: React.ReactNode;
  rightHeaderComponents?: React.ReactNode;
}

export default function FormPart({
  testId = FORM_PART_TEST_ID,
  formMode,
  tab = PartTab.Info,
  showCreatePartPrice = true,
  part,
  createBlueprint,
  createPartReference,
  createPartFeature,
  createPartComponent,
  editPartReferenceId,
  leftHeaderComponents,
  rightHeaderComponents,
  form,
  validationSchema,
  isLoading,
}: FormPartProps) {
  const navigate = useNavigate();
  const { isAdmin, showToastOnTRPCMutation } = useAppContext();
  const lastMirroredDescription = useRef<string | null>(null);

  const handleTabChange = useCallback(
    (value: string) => {
      void navigate({
        replace: true,
        search: (prev) => ({ ...prev, tab: value !== PartTab.Info ? value : undefined }),
        to: ".",
      });
    },
    [navigate],
  );

  // A new handler on each render rebuilds the material columns, which remounts the add button under a click
  const handleMaterialsChange = useCallback(
    (materials: Array<TCompatiblePartMaterial>) => form.setFieldValue("materials", materials),
    [form],
  );

  const infoSection = {
    content: (
      <>
        {formMode !== FormMode.Create && (
          <PartReferencesTable
            tableMode={formModeToTableModeMap[formMode]}
            partReferences={part?.references}
            skeletonRowsCount={2}
            createPartReference={createPartReference}
            editPartReferenceId={editPartReferenceId}
            editPartId={part?.id}
            isPartLoading={isLoading}
            title={PART_REFERENCES_TITLE}
          />
        )}
        <div className="flex flex-col items-center gap-3">
          {formMode === FormMode.Create && (
            <div className="flex flex-wrap justify-center gap-3">
              <Card data-testid={CARD_CREATE_PART_REFERENCE_TEST_ID}>
                <form.AppField
                  name="reference.reference"
                  children={(field) => (
                    <field.TextInput id={DIALOG_CREATE_EDIT_PART_REFERENCE_REFERENCE_TEST_ID} label={REFERENCE_LABEL} />
                  )}
                />
                <form.AppField
                  name="reference.clientDescription"
                  listeners={{
                    onChange: () => {
                      const clientDescription = form.getFieldValue("reference.clientDescription") ?? null;
                      const description = form.getFieldValue("description");
                      if (
                        description == null ||
                        description === "" ||
                        description === lastMirroredDescription.current
                      ) {
                        form.setFieldValue("description", clientDescription);
                        lastMirroredDescription.current = clientDescription;
                      }
                    },
                  }}
                  children={(field) => (
                    <field.TextInput
                      id={DIALOG_CREATE_EDIT_PART_REFERENCE_CLIENT_DESCRIPTION_TEST_ID}
                      label={CLIENT_REFERENCE_DESCRIPTION_LABEL}
                    />
                  )}
                />
                <form.AppField
                  name="reference.clientId"
                  children={(field) => (
                    <field.ClientCombobox
                      testId={COMBOBOX_CLIENT_TEST_ID}
                      id={DIALOG_CREATE_EDIT_PART_REFERENCE_CLIENT_ID_TEST_ID}
                      nullable
                    />
                  )}
                />
              </Card>
              <Card>
                <FormCreateBlueprint />
              </Card>
              <FormCreatePartPrices />
            </div>
          )}
          <div className="mx-auto flex w-fit flex-col items-start gap-3 sm:grid sm:grid-cols-2">
            <form.AppField
              name="description"
              children={(field) => (
                <field.TextInput id={DIALOG_CREATE_EDIT_PART_DESCRIPTION_TEST_ID} label={DESCRIPTION_LABEL} />
              )}
            />
            <form.AppField
              name="notes"
              children={(field) => (
                <field.TextareaInput id={DIALOG_CREATE_EDIT_PART_NOTES_TEST_ID} label={NOTES_LABEL} />
              )}
            />
            <form.AppField
              name="shapeId"
              children={(field) => (
                <field.ShapeCombobox
                  testId={COMBOBOX_SHAPE_TEST_ID}
                  id={DIALOG_CREATE_EDIT_PART_SHAPE_TEST_ID}
                  nullable
                />
              )}
            />
            <form.AppField
              name="coatingId"
              children={(field) => (
                <field.CoatingCombobox
                  testId={COMBOBOX_COATING_TEST_ID}
                  id={DIALOG_CREATE_EDIT_PART_COATING_TEST_ID}
                  nullable
                />
              )}
            />
            <form.AppField
              name="width"
              children={(field) => (
                <field.WidthInput
                  id={INPUT_WIDTH_CREATE_EDIT_PART_DIALOG_TEST_ID}
                  testId={INPUT_WIDTH_TEST_ID}
                  layoutClassName="justify-self-end"
                />
              )}
            />
            <form.AppField
              name="length"
              children={(field) => (
                <field.DecimalInput
                  id={INPUT_LENGTH_CREATE_EDIT_PART_DIALOG_TEST_ID}
                  testId={INPUT_LENGTH_TEST_ID}
                  label={PART_LENGTH_LABEL}
                  suffix=" mm"
                  decimalScale={2}
                />
              )}
            />
          </div>
          {formMode === FormMode.Create && (
            <form.Subscribe
              selector={(state) => [state.values.width, state.values.shapeId, state.values.materials] as const}
              children={([width, shapeId, materials]) => (
                <TablePartMaterials
                  tableMode={TableMode.Editable}
                  width={width}
                  shapeId={shapeId}
                  materials={materials}
                  onMaterialsChange={handleMaterialsChange}
                />
              )}
            />
          )}
        </div>
        {formMode !== FormMode.ReadOnly && (
          <form.ButtonSubmit
            className="self-end"
            customText={formMode === FormMode.Create ? PART_CREATE_TITLE : PART_EDIT_TITLE}
          />
        )}
      </>
    ),
    label: GENERAL_LABEL,
    value: PartTab.Info,
  };

  const sections =
    formMode === FormMode.Create
      ? [infoSection]
      : [
          infoSection,
          {
            content: (
              <div className="flex flex-row flex-wrap items-center justify-center gap-2">
                <div className="flex flex-col items-center gap-2">
                  <LayoutBlueprint blueprints={part?.blueprints} />
                  {formMode !== FormMode.ReadOnly && (
                    <ButtonLink
                      testId={BUTTON_ADD_BLUEPRINT_TEST_ID}
                      variant="success"
                      to="."
                      search={(prev) => ({ ...prev, createBlueprint: true })}
                    >
                      <PlusIcon />
                      {ADD_BLUEPRINT_LABEL}
                    </ButtonLink>
                  )}
                </div>
                <DialogCreateBlueprint open={createBlueprint} partId={part?.id} />
                <TablePartFeatures
                  tableMode={formModeToTableModeMap[formMode]}
                  partFeatures={part?.features}
                  partId={part?.id}
                  createPartFeature={createPartFeature}
                  skeletonRowsCount={2}
                  title={PART_FEATURES_TITLE}
                />
              </div>
            ),
            label: BLUEPRINTS_TITLE,
            value: PartTab.Blueprints,
          },
          ...(isAdmin
            ? [
                {
                  content: (
                    <TablePartPrice
                      testId={TABLE_PART_PRICES_TEST_ID}
                      tableMode={formModeToTableModeMap[formMode]}
                      partId={part?.id}
                      partPrices={part?.prices}
                      skipQueries={isLoading}
                      skeletonRowsCount={2}
                      collapsibleCreatePartPrice={false}
                      showCreatePartPrice={showCreatePartPrice && part?.deletedAt == null}
                      title={null}
                    />
                  ),
                  label: PRICES_TITLE,
                  value: PartTab.Prices,
                },
              ]
            : []),
          {
            content: (
              <form.Subscribe
                selector={(state) => [state.values.width, state.values.shapeId] as const}
                children={([width, shapeId]) => (
                  <TablePartMaterials
                    tableMode={formModeToTableModeMap[formMode]}
                    part={part}
                    width={width}
                    shapeId={shapeId}
                    skipQueries={isLoading}
                  />
                )}
              />
            ),
            label: MATERIALS_LABEL,
            value: PartTab.Materials,
          },
          {
            content: (
              <TablePartComponents
                tableMode={formModeToTableModeMap[formMode]}
                partComponents={part?.components}
                partId={part?.id}
                createPartComponent={createPartComponent}
                showCreatePartComponent={part?.deletedAt == null}
                skeletonRowsCount={2}
                title={PART_COMPONENTS_TITLE}
              />
            ),
            label: PART_COMPONENTS_TITLE,
            value: PartTab.Components,
          },
          {
            content: (
              <>
                <TablePartProductionHistory
                  title={PRODUCTION_HISTORY_TITLE}
                  partId={part?.id}
                  skipQueries={isLoading}
                />
                <TablePartTransactions
                  testId={TABLE_PART_DELIVERY_NOTE_CONSUMPTIONS_TEST_ID}
                  title={PART_TRANSACTIONS_TITLE}
                  partId={part?.id}
                  rows={part?.stockTransactions}
                  isLoading={part === undefined}
                />
              </>
            ),
            label: HISTORY_LABEL,
            value: PartTab.History,
          },
        ];

  return (
    <FormContextProvider
      form={form as any}
      testId={testId}
      formMode={formMode}
      isLoading={isLoading}
      validationSchema={validationSchema}
      className="items-center"
    >
      {part?.deletedAt && (
        <div className="flex flex-row items-center gap-2">
          <Badge variant="destructive" size="lg" testId={BADGE_PART_DELETED_TEST_ID}>
            <TriangleAlertIcon className="size-icon" />
            {PART_DELETED_MESSAGE}
          </Badge>
          {isAdmin && (
            <ButtonRestoreModel
              dialogTitle={PART_RESTORE_TITLE}
              dialogDescription={PART_RESTORE_MESSAGE}
              serializedModel={serializePart(part)}
              triggerExtraComponents={RESTORE_LABEL}
              size="default"
              onConfirm={async () =>
                showToastOnTRPCMutation({
                  mutation: trpc.part.restore.mutate({ id: part.id }),
                  onSuccess: { title: PART_RESTORED_MESSAGE },
                })
              }
            />
          )}
        </div>
      )}
      <Tabs value={tab} onValueChange={handleTabChange}>
        <div className="flex flex-col items-center justify-between gap-2 md:flex-row">
          {leftHeaderComponents}
          {formMode !== FormMode.Create && (
            <TabsList className="mx-auto">
              {sections.map((section) => (
                <TabsTrigger key={section.value} value={section.value}>
                  {section.label}
                </TabsTrigger>
              ))}
            </TabsList>
          )}
          {rightHeaderComponents}
        </div>
        {sections.map((section) => (
          <TabsContent key={section.value} value={section.value} className="items-center">
            {section.content}
          </TabsContent>
        ))}
      </Tabs>
    </FormContextProvider>
  );
}
