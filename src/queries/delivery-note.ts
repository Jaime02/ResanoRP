import type { InitialQueryBuilder } from "@tanstack/react-db";
import { count, eq, gt, inArray, lte, useLiveQuery, max, materialize } from "@tanstack/react-db";
import { useMemo } from "react";

import clientCollection from "@/collections/client";
import deliveryNoteCollection from "@/collections/delivery-note";
import deliveryNoteLineCollection from "@/collections/delivery-note-line";
import invoiceCollection from "@/collections/invoice";
import partCollection from "@/collections/part";
import partReferenceCollection from "@/collections/part-reference";
import sellOrderCollection from "@/collections/sell-order";
import sellOrderLineCollection from "@/collections/sell-order-line";
import { getDeliveryNoteGaps } from "@/lib/delivery-note";
import type { TDeliveryNoteGap } from "@/lib/delivery-note";
import { optionalLiveQuery } from "@/lib/preload-live-queries";
import type { TPreloadedRowCount } from "@/lib/preload-live-queries";
import { useToday } from "@/lib/use-now";
import { useRowCount } from "@/lib/use-row-count";
import { useQueryConfiguration } from "@/queries/configuration";
import type { TSort } from "@/schemas";
import type { TDeliveryNoteFilters } from "@/schemas/delivery-note";
import { getFilterValue } from "@/schemas/utils";
import { DEFAULT_PAGINATION, type TBaseQueryProps } from "@/types";

export function deliveryNoteLinesBySellOrderLineIdsQuery(sellOrderLineIds: Array<number>) {
  return {
    queryKey: ["deliveryNoteLinesBySellOrderLineIds", sellOrderLineIds],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ deliveryNoteLine: deliveryNoteLineCollection })
        .where(({ deliveryNoteLine }) => inArray(deliveryNoteLine.sellOrderLineId, sellOrderLineIds))
        .select(({ deliveryNoteLine }) => ({
          deliveryNoteId: deliveryNoteLine.deliveryNoteId,
          id: deliveryNoteLine.id,
          quantity: deliveryNoteLine.quantity,
          sellOrderLineId: deliveryNoteLine.sellOrderLineId,
          deliveryNote: materialize(
            q
              .from({ deliveryNote: deliveryNoteCollection })
              .where(({ deliveryNote }) => eq(deliveryNote.id, deliveryNoteLine.deliveryNoteId))
              .findOne(),
          ),
        })),
  };
}

export function useQueryDeliveryNoteLinesBySellOrderLineIds(sellOrderLineIds: Array<number>) {
  return useLiveQuery(deliveryNoteLinesBySellOrderLineIdsQuery(sellOrderLineIds));
}

// The server numbers a new Albarán after the highest one, see getNextDeliveryNoteId
export function useQueryNextDeliveryNoteId({ skip = false }: { skip?: boolean } = {}): number | null {
  const { data: maxIdData, isReady } = useLiveQuery((q) => {
    if (skip) return undefined;
    return q
      .from({ deliveryNote: deliveryNoteCollection })
      .select(({ deliveryNote }) => ({ maxId: max(deliveryNote.id) }));
  });
  if (skip || !isReady) return null;
  return (maxIdData?.at(0)?.maxId ?? 0) + 1;
}

// The day of the Albarán after a number, also of the numbers no day fits, which the gaps leave out
export function useQueryDeliveryDateAfter({ id, skip = false }: { id: number | undefined; skip?: boolean }): {
  data: Date | undefined;
  isLoading: boolean;
} {
  const { data, isLoading } = useLiveQuery((q) => {
    if (skip || id === undefined) return undefined;
    return q
      .from({ deliveryNote: deliveryNoteCollection })
      .where(({ deliveryNote }) => gt(deliveryNote.id, id))
      .orderBy(({ deliveryNote }) => deliveryNote.id, "asc")
      .limit(1)
      .select(({ deliveryNote }) => ({ deliveryDate: deliveryNote.deliveryDate }));
  });
  return { data: data?.at(0)?.deliveryDate, isLoading };
}

export function useQueryDeliveryNoteGaps(): { data: Array<TDeliveryNoteGap>; isLoading: boolean } {
  const { data: configuration, isLoading: isLoadingConfiguration } = useQueryConfiguration();
  const lastImportedDeliveryNoteId = configuration?.lastImportedDeliveryNoteId ?? null;
  const { data, isLoading } = useLiveQuery((q) => {
    // Without the last imported Albarán, its history would show as gaps
    if (isLoadingConfiguration) return undefined;
    const query = q.from({ deliveryNote: deliveryNoteCollection });
    return (
      lastImportedDeliveryNoteId === null
        ? query
        : query.where(({ deliveryNote }) => gt(deliveryNote.id, lastImportedDeliveryNoteId))
    ).select(({ deliveryNote }) => ({ deliveryDate: deliveryNote.deliveryDate, id: deliveryNote.id }));
  });
  // The first gaps need a day from the one of the Albarán before them on, and that one is up to the last imported
  const { data: previousData, isLoading: isLoadingPrevious } = useLiveQuery((q) => {
    if (lastImportedDeliveryNoteId === null) return undefined;
    return q
      .from({ deliveryNote: deliveryNoteCollection })
      .where(({ deliveryNote }) => lte(deliveryNote.id, lastImportedDeliveryNoteId))
      .orderBy(({ deliveryNote }) => deliveryNote.id, "desc")
      .limit(1)
      .select(({ deliveryNote }) => ({ deliveryDate: deliveryNote.deliveryDate, id: deliveryNote.id }));
  });
  const today = useToday();
  const deliveryNoteGaps = useMemo(
    () => getDeliveryNoteGaps([...(previousData ?? []), ...(data ?? [])], lastImportedDeliveryNoteId, today),
    [data, previousData, lastImportedDeliveryNoteId, today],
  );
  return { data: deliveryNoteGaps, isLoading: isLoadingConfiguration || isLoading || isLoadingPrevious };
}

const DEFAULT_SORTING: Array<TSort> = [{ id: "id", desc: true }];

function buildFilteredDeliveryNotes(query: InitialQueryBuilder, filters?: TDeliveryNoteFilters) {
  let q = query.from({ deliveryNote: deliveryNoteCollection });
  if (getFilterValue(filters, "clientId") != null) {
    q = q.where(({ deliveryNote }) => eq(deliveryNote.clientId, getFilterValue(filters, "clientId")));
  }
  if (getFilterValue(filters, "partId") != null) {
    q = q
      .innerJoin({ deliveryNoteLines: deliveryNoteLineCollection }, ({ deliveryNoteLines, deliveryNote }) =>
        eq(deliveryNoteLines.deliveryNoteId, deliveryNote.id),
      )
      .innerJoin({ partReference: partReferenceCollection }, ({ partReference, deliveryNoteLines }) =>
        eq(partReference.id, deliveryNoteLines.partReferenceId),
      )
      .where(({ partReference }) => eq(partReference.partId, getFilterValue(filters, "partId")));
  }
  if (getFilterValue(filters, "id") != null) {
    q = q.where(({ deliveryNote }) => eq(deliveryNote.id, getFilterValue(filters, "id")));
  }
  return q;
}

function deliveryNoteSelectProjection({
  query,
  filters,
  pagination = DEFAULT_PAGINATION,
  sorts,
}: {
  query: InitialQueryBuilder;
} & TBaseQueryProps<TDeliveryNoteFilters>) {
  let q = buildFilteredDeliveryNotes(query, filters);

  for (const sort of sorts ?? DEFAULT_SORTING) {
    // Only for this sort: the join looks up the Cliente of every Albarán, too many keys to load them from Postgres
    if (sort.id === "client") {
      q = q
        .leftJoin({ sortClient: clientCollection }, ({ deliveryNote, sortClient }) =>
          eq(deliveryNote.clientId, sortClient.id),
        )
        .orderBy(({ sortClient }) => sortClient.name, { direction: sort.desc ? "desc" : "asc", nulls: "last" });
      continue;
    }
    q = q.orderBy(({ deliveryNote }) => deliveryNote[sort.id as keyof typeof deliveryNote], sort.desc ? "desc" : "asc");
  }

  if (pagination !== null) {
    q = q.limit(pagination.pageSize ?? 10).offset((pagination.pageIndex ?? 0) * (pagination.pageSize ?? 10));
  }

  const projected = q.select(({ deliveryNote }) => ({
    ...deliveryNote,
    client: materialize(
      query
        .from({ client: clientCollection })
        .where(({ client }) => eq(client.id, deliveryNote.clientId))
        .findOne(),
    ),
    deliveryNoteLines: materialize(
      query
        .from({ deliveryNoteLine: deliveryNoteLineCollection })
        .where(({ deliveryNoteLine }) => eq(deliveryNoteLine.deliveryNoteId, deliveryNote.id))
        .select(({ deliveryNoteLine }) => ({
          ...deliveryNoteLine,
          partReference: materialize(
            query
              .from({ deliveryNoteLinePartReference: partReferenceCollection })
              .where(({ deliveryNoteLinePartReference }) =>
                eq(deliveryNoteLinePartReference.id, deliveryNoteLine.partReferenceId),
              )
              .select(({ deliveryNoteLinePartReference }) => ({
                ...deliveryNoteLinePartReference,
                part: materialize(
                  query
                    .from({ part: partCollection })
                    .where(({ part }) => eq(part.id, deliveryNoteLinePartReference.partId))
                    .findOne(),
                ),
              }))
              .findOne(),
          ),
          sellOrderLine: materialize(
            query
              .from({ sellOrderLine: sellOrderLineCollection })
              .where(({ sellOrderLine }) => eq(sellOrderLine.id, deliveryNoteLine.sellOrderLineId))
              .select(({ sellOrderLine }) => ({
                ...sellOrderLine,
                sellOrder: materialize(
                  query
                    .from({ sellOrder: sellOrderCollection })
                    .where(({ sellOrder }) => eq(sellOrder.id, sellOrderLine.sellOrderId))
                    .findOne(),
                ),
              }))
              .findOne(),
          ),
        })),
    ),
  }));

  // The Line join of the part filter fans an Albarán out into several rows.
  return getFilterValue(filters, "partId") != null ? projected.distinct() : projected;
}

export function deliveryNoteTableQueries({ filters, pagination, sorts }: TBaseQueryProps<TDeliveryNoteFilters> = {}) {
  return {
    count: {
      queryKey: ["deliveryNoteTableCount", filters],
      query: (q: InitialQueryBuilder) => {
        const filtered = buildFilteredDeliveryNotes(q, filters)
          .select(({ deliveryNote }) => ({ id: deliveryNote.id }))
          .distinct();
        return q
          .from({ filteredDeliveryNote: filtered })
          .select(({ filteredDeliveryNote }) => ({ count: count(filteredDeliveryNote.id) }));
      },
    },
    deliveryNotes: {
      queryKey: ["deliveryNoteTable", filters, pagination, sorts],
      query: (query: InitialQueryBuilder) => deliveryNoteSelectProjection({ query, filters, pagination, sorts }),
    },
  };
}

export function useQueryDeliveryNotes(
  state: TBaseQueryProps<TDeliveryNoteFilters> = {},
  preloadedRowCount?: TPreloadedRowCount,
) {
  const queries = deliveryNoteTableQueries(state);
  const rowCount = useRowCount(queries.count, deliveryNoteCollection, preloadedRowCount);
  const result = useLiveQuery(queries.deliveryNotes);

  return { ...result, rowCount };
}

export function useQueryDeliveryNoteById({
  deliveryNoteId,
  skip = false,
}: {
  deliveryNoteId?: number;
  skip?: boolean;
}) {
  return useLiveQuery(
    optionalLiveQuery(skip || deliveryNoteId === undefined ? undefined : deliveryNoteByIdQuery(deliveryNoteId)),
  );
}

// Shared with the loader that preloads the delivery note page on the server, which only matches a query built the same
// way
export function deliveryNoteByIdQuery(deliveryNoteId: number) {
  return {
    queryKey: ["deliveryNoteById", deliveryNoteId],
    query: (query: InitialQueryBuilder) =>
      deliveryNoteSelectProjection({ query, filters: [{ id: "id", value: deliveryNoteId }] }).findOne(),
  };
}

export type TDeliveryNote = NonNullable<ReturnType<typeof useQueryDeliveryNoteById>["data"]>;
export type TDeliveryNoteLine = NonNullable<TDeliveryNote["deliveryNoteLines"]>[number];

export function useQueryClientDeliveryNotesWithInvoiceStatus(clientId: number | null) {
  return useLiveQuery((query) => {
    if (clientId === null) {
      return undefined;
    }
    return query
      .from({ deliveryNote: deliveryNoteCollection })
      .leftJoin({ invoice: invoiceCollection }, ({ deliveryNote, invoice }) => eq(deliveryNote.invoiceId, invoice.id))
      .where(({ deliveryNote }) => eq(deliveryNote.clientId, clientId))
      .orderBy(({ deliveryNote }) => deliveryNote.id, "desc")
      .select(({ deliveryNote, invoice }) => ({
        ...deliveryNote,
        invoiceAccounted: invoice.accounted,
      }));
  });
}
