import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "zod";

import DialogQueryError from "@/components/dialog/query-error";
import ButtonLink from "@/components/ui/button-link";
import { useAppContext } from "@/contexts/app-context";
import FormPart from "@/form/forms/part";
import usePartForm from "@/form/hooks/use-part";
import { preloadLiveQueries } from "@/lib/preload-live-queries";
import { BUTTON_CREATE_PART_TEST_ID, DIALOG_ERROR_GET_PART_BY_ID_QUERY_TEST_ID } from "@/lib/test-ids";
import { PART_LABEL } from "@/messages/common";
import { PART_CREATE_TITLE, PART_FETCH_ERROR_MESSAGE, PART_FETCH_ERROR_TITLE, VIEW_PARTS_LABEL } from "@/messages/part";
import { partFormQuery } from "@/queries/part";
import { partFormSearchSchema } from "@/schemas/part";
import { FormMode } from "@/types";

const routeParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const Route = createFileRoute("/part/$id")({
  beforeLoad: () => ({
    title: PART_LABEL,
  }),
  loader: async ({ context, params }) => {
    await preloadLiveQueries(context.dbClient, [partFormQuery(params.id)]);
  },
  component: RouteComponent,
  params: routeParamsSchema,
  validateSearch: partFormSearchSchema,
});

function RouteComponent() {
  const { id: partId } = Route.useParams();
  const { tab, createBlueprint, createPartComponent, createPartFeature, createPartReference, editPartReferenceId } =
    Route.useSearch();

  const { isAdmin } = useAppContext();
  const navigate = useNavigate();

  const requestedFormMode = isAdmin ? FormMode.Update : FormMode.ReadOnly;

  const onSubmit = useCallback(async () => {
    await navigate({
      search: (prev) => ({
        ...prev,
        createBlueprint: undefined,
        createPartComponent: undefined,
        createPartFeature: undefined,
        createPartReference: undefined,
        editPartReferenceId: undefined,
        tab: undefined,
      }),
      to: ".",
    });
  }, [navigate]);

  const { form, formMode, validationSchema, part, isLoading, getPartByIdError } = usePartForm({
    requestedFormMode,
    onSubmit,
    partId,
  });

  if (getPartByIdError) {
    return (
      <DialogQueryError
        testId={DIALOG_ERROR_GET_PART_BY_ID_QUERY_TEST_ID}
        title={PART_FETCH_ERROR_TITLE}
        errorMessage={PART_FETCH_ERROR_MESSAGE}
        onClose={() => void navigate({ to: "/part" })}
      />
    );
  }

  return (
    <FormPart
      formMode={formMode}
      tab={tab}
      part={part}
      form={form}
      validationSchema={validationSchema}
      isLoading={isLoading}
      createBlueprint={createBlueprint}
      createPartComponent={createPartComponent}
      createPartFeature={createPartFeature}
      createPartReference={createPartReference}
      editPartReferenceId={editPartReferenceId}
      leftHeaderComponents={
        <ButtonLink to="/part" className="justify-self-start">
          {VIEW_PARTS_LABEL}
        </ButtonLink>
      }
      rightHeaderComponents={
        isAdmin && (
          <ButtonLink
            testId={BUTTON_CREATE_PART_TEST_ID}
            variant="success"
            to="/part"
            search={{ createPart: true }}
            className="justify-self-end"
          >
            {PART_CREATE_TITLE}
          </ButtonLink>
        )
      }
    />
  );
}
