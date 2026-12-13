import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { z } from "zod";

import LayoutBlueprintViewer from "@/components/pdf/layout-blueprint-viewer";
import PickerPart from "@/components/picker/picker-part";
import TableTreatmentBatch from "@/components/table/treatment-batch";
import TableTreatmentPending from "@/components/table/treatment-pending";
import DateInput from "@/components/ui/date-input";
import Header from "@/components/ui/header";
import LoadingSpinner from "@/components/ui/loading-spinner";
import { ResizablePanel, ResizablePanelGroup, ResizablePanelSeparator } from "@/components/ui/resizable";
import { Separator } from "@/components/ui/separator";
import { getServerAppDayFn } from "@/lib/app-day-fns";
import { preloadLiveQueries } from "@/lib/preload-live-queries";
import {
  INPUT_TREATMENT_HISTORY_DATE_TEST_ID,
  PICKER_TREATMENT_HISTORY_PART_TEST_ID,
  SECTION_TREATMENT_HISTORY_TEST_ID,
  SECTION_TREATMENT_OUT_TEST_ID,
  TABLE_TREATMENT_PENDING_TEST_ID,
} from "@/lib/test-ids";
import { useRowPreview } from "@/lib/use-row-preview";
import { BLUEPRINTS_TITLE } from "@/messages/blueprint";
import {
  IN_TREATMENT_TITLE,
  NO_PARTS_IN_TREATMENT_MESSAGE,
  TREATMENT_HISTORY_EMPTY_MESSAGE,
  TREATMENT_HISTORY_TITLE,
  TREATMENT_LABEL,
} from "@/messages/treatment";
import { useQueryPartBlueprints } from "@/queries/part";
import {
  preloadTreatmentHistory,
  treatmentBatchesQuery,
  treatmentPendingProductionOrdersQuery,
  useQueryTreatmentBatches,
} from "@/queries/treatment";
import type { TTreatmentBatch, TTreatmentBatchShipment, TTreatmentPendingProductionOrder } from "@/queries/treatment";
import type { TPartFilters } from "@/schemas/part";
import { tableTreatmentPendingStateSchema } from "@/schemas/treatment";
import { TablePartPickerMode } from "@/types";

const HISTORY_PART_FILTERS: TPartFilters = [{ id: "hasCoating", value: true }];

const routeSearchSchema = z.object({
  [TABLE_TREATMENT_PENDING_TEST_ID]: tableTreatmentPendingStateSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/treatment")({
  beforeLoad: () => ({
    title: TREATMENT_LABEL,
  }),
  component: RouteComponent,
  loader: async ({ context }) => {
    const historyDay = await getServerAppDayFn();
    await Promise.all([
      preloadLiveQueries(context.dbClient, [
        treatmentPendingProductionOrdersQuery(),
        treatmentBatchesQuery({ pending: true }),
      ]),
      preloadTreatmentHistory(context.dbClient, new Date(historyDay)),
    ]);
    return { historyDay };
  },
  validateSearch: routeSearchSchema,
});

function RouteComponent() {
  const { [TABLE_TREATMENT_PENDING_TEST_ID]: tableTreatmentPendingState } = Route.useSearch();
  const [historyPartId, setHistoryPartId] = useState<number | null>(null);
  const { historyDay } = Route.useLoaderData();
  const today = useMemo(() => new Date(historyDay), [historyDay]);
  const [pickedHistoryDate, setHistoryDate] = useState<Date | null>();
  const historyDate = pickedHistoryDate !== undefined ? pickedHistoryDate : today;
  const isHistoryFiltered = historyPartId != null || historyDate != null;
  const { data: batches, isLoading } = useQueryTreatmentBatches({ pending: true });
  const { data: historyBatches, isLoading: isLoadingHistory } = useQueryTreatmentBatches({
    partId: historyPartId,
    date: historyDate,
    enabled: isHistoryFiltered,
  });
  const blueprintPreview = useRowPreview((preview: { key: string; partId: number }) => preview.key);
  const { data: shownBlueprints } = useQueryPartBlueprints(blueprintPreview.shown?.partId);
  const shipmentRowProps = blueprintPreview.getRowProps((row: TTreatmentBatchShipment) => ({
    key: `shipment-${row.id}`,
    partId: row.partId,
  }));

  return (
    <ResizablePanelGroup orientation="horizontal" className="min-h-0 grow">
      <ResizablePanel defaultSize="75%" className="min-w-0 overflow-auto">
        <div className="mx-auto flex w-fit flex-col gap-6">
          <TableTreatmentPending
            state={tableTreatmentPendingState}
            {...blueprintPreview.getRowProps((row: TTreatmentPendingProductionOrder) => ({
              key: `pending-${row.id}`,
              partId: row.partId,
            }))}
          />
          <section data-testid={SECTION_TREATMENT_OUT_TEST_ID} className="flex flex-col gap-3">
            <Separator />
            <Header>{IN_TREATMENT_TITLE}</Header>
            <TreatmentBatches batches={batches} isLoading={isLoading} {...shipmentRowProps} />
          </section>
          <section data-testid={SECTION_TREATMENT_HISTORY_TEST_ID} className="flex flex-col gap-3">
            <Separator />
            <div className="flex flex-row flex-wrap items-center justify-between gap-3">
              <Header>{TREATMENT_HISTORY_TITLE}</Header>
              <div className="flex flex-row flex-wrap justify-center gap-3">
                <DateInput
                  testId={INPUT_TREATMENT_HISTORY_DATE_TEST_ID}
                  date={historyDate}
                  onValueChange={setHistoryDate}
                />
                <PickerPart
                  testId={PICKER_TREATMENT_HISTORY_PART_TEST_ID}
                  pickerMode={TablePartPickerMode.PickParts}
                  defaultFilters={HISTORY_PART_FILTERS}
                  onRowSelect={(row) => setHistoryPartId(row?.partId ?? null)}
                />
              </div>
            </div>
            {isHistoryFiltered ? (
              <TreatmentBatches
                batches={historyBatches.filter((batch) => batch.isReceived)}
                isLoading={isLoadingHistory}
                {...shipmentRowProps}
              />
            ) : (
              <p className="text-center">{TREATMENT_HISTORY_EMPTY_MESSAGE}</p>
            )}
          </section>
        </div>
      </ResizablePanel>
      <ResizablePanelSeparator />
      <ResizablePanel defaultSize="25%" className="flex min-h-0 min-w-0 flex-col gap-3">
        <Header>{BLUEPRINTS_TITLE}</Header>
        <LayoutBlueprintViewer
          blueprints={shownBlueprints}
          stackedFiles
          layoutClassName="grow basis-0"
          pdfViewerClassName="grow w-full"
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

interface TreatmentBatchesProps extends Omit<React.ComponentProps<typeof TableTreatmentBatch>, "batch"> {
  batches: Array<TTreatmentBatch>;
  isLoading: boolean;
}

// Until the shipments sync there are none, which would read as nothing being in treatment
function TreatmentBatches({ batches, isLoading, ...props }: TreatmentBatchesProps) {
  if (isLoading) return <LoadingSpinner className="mx-auto" />;
  if (batches.length === 0) return <p className="text-center">{NO_PARTS_IN_TREATMENT_MESSAGE}</p>;
  return batches.map((batch) => <TableTreatmentBatch key={batch.sentAt.getTime()} batch={batch} {...props} />);
}
