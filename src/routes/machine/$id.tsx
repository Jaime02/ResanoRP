import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { TriangleAlertIcon } from "lucide-react";
import { z } from "zod";

import DialogQueryError from "@/components/dialog/query-error";
import ButtonRestoreModel from "@/components/table/button-restore-model";
import { Badge } from "@/components/ui/badge";
import ButtonLink from "@/components/ui/button-link";
import { useAppContext } from "@/contexts/app-context";
import { FormContextProvider } from "@/form";
import FormMachine from "@/form/forms/machine";
import useMachineForm from "@/form/hooks/use-machine";
import { preloadLiveQueries } from "@/lib/preload-live-queries";
import { serializeMachine } from "@/lib/serializers";
import {
  DIALOG_ERROR_GET_MACHINE_BY_ID_QUERY_TEST_ID,
  FORM_MACHINE_TEST_ID,
  TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID,
} from "@/lib/test-ids";
import { MACHINE_LABEL, RESTORE_LABEL } from "@/messages/common";
import {
  MACHINE_FETCH_ERROR_MESSAGE,
  MACHINE_FETCH_ERROR_TITLE,
  MACHINE_RESTORE_MESSAGE,
  MACHINE_RESTORE_TITLE,
  MACHINE_DELETED_MESSAGE,
  MACHINE_RESTORED_MESSAGE,
  MACHINE_EDIT_TITLE,
  VIEW_MACHINES_LABEL,
} from "@/messages/machine";
import { PRODUCTION_HISTORY_PAGE_TITLE } from "@/messages/production-order";
import { machineByIdQuery } from "@/queries/machine";
import trpc from "@/trpc/trpc-client";
import { FormMode, MaintenanceTab } from "@/types";

const routeParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const Route = createFileRoute("/machine/$id")({
  beforeLoad: () => ({
    title: MACHINE_LABEL,
  }),
  loader: async ({ context, params }) => {
    await preloadLiveQueries(context.dbClient, [machineByIdQuery(params.id)]);
  },
  component: RouteComponent,
  params: routeParamsSchema,
});

function RouteComponent() {
  const { id: machineId } = Route.useParams();

  const { isAdmin, showToastOnTRPCMutation } = useAppContext();
  const navigate = useNavigate();

  const requestedFormMode = isAdmin ? FormMode.Update : FormMode.ReadOnly;

  const { form, formMode, validationSchema, machine, isLoading, getMachineByIdError } = useMachineForm({
    editMachineId: machineId,
    requestedFormMode,
  });

  if (getMachineByIdError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_MACHINE_BY_ID_QUERY_TEST_ID}
        title={MACHINE_FETCH_ERROR_TITLE}
        errorMessage={MACHINE_FETCH_ERROR_MESSAGE}
        onClose={() => void navigate({ search: { tab: MaintenanceTab.Machine }, to: "/maintenance" })}
      />
    );
  }

  return (
    <FormContextProvider
      testId={FORM_MACHINE_TEST_ID}
      form={form}
      formMode={formMode}
      isLoading={isLoading}
      validationSchema={validationSchema}
      className="items-center"
    >
      {machine?.deletedAt && (
        <div className="flex flex-row items-center gap-2">
          <Badge variant="destructive" size="lg">
            <TriangleAlertIcon className="size-icon" />
            {MACHINE_DELETED_MESSAGE}
          </Badge>
          <ButtonRestoreModel
            dialogTitle={MACHINE_RESTORE_TITLE}
            dialogDescription={MACHINE_RESTORE_MESSAGE}
            serializedModel={serializeMachine(machine)}
            triggerExtraComponents={RESTORE_LABEL}
            size="default"
            onConfirm={async () =>
              showToastOnTRPCMutation({
                mutation: trpc.machine.restore.mutate({ id: machine.id }),
                onSuccess: { title: MACHINE_RESTORED_MESSAGE },
              })
            }
          />
        </div>
      )}
      <div className="flex flex-row items-center gap-2">
        <ButtonLink to="/maintenance" search={{ tab: MaintenanceTab.Machine }}>
          {VIEW_MACHINES_LABEL}
        </ButtonLink>
        <ButtonLink
          to="/production-history"
          search={{
            [TABLE_MACHINE_PRODUCTION_HISTORY_TEST_ID]: { filters: [{ id: "machineId", value: machineId }] },
          }}
        >
          {PRODUCTION_HISTORY_PAGE_TITLE}
        </ButtonLink>
      </div>
      <div className="mx-auto flex w-fit flex-col gap-3">
        <div className="flex flex-row items-start gap-3">
          <FormMachine />
        </div>
        {formMode !== FormMode.ReadOnly && <form.ButtonSubmit className="self-end" customText={MACHINE_EDIT_TITLE} />}
      </div>
    </FormContextProvider>
  );
}
