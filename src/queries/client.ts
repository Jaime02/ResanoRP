import type { InitialQueryBuilder } from "@tanstack/react-db";
import { eq, ilike, materialize, useLiveQuery, isNull } from "@tanstack/react-db";

import clientCollection from "@/collections/client";
import clientInvoiceEmailCollection from "@/collections/client-invoice-email";
import { optionalLiveQuery } from "@/lib/preload-live-queries";
import { includesIgnoringAccents } from "@/lib/utils";
import type { TSort } from "@/schemas";
import type { TClientFilters } from "@/schemas/client";
import { getFilterValue } from "@/schemas/utils";
import type { TBaseQueryProps } from "@/types";

const DEFAULT_SORTING: Array<TSort> = [{ id: "name", desc: false }];

export function clientsQuery({ filters, sorts }: TBaseQueryProps<TClientFilters> = {}) {
  return {
    queryKey: ["clients", filters, sorts],
    query: (q: InitialQueryBuilder) => {
      let query = q.from({ client: clientCollection });
      const city = getFilterValue(filters, "city");
      if (city != null) {
        query = query.fn.where(({ client }) => includesIgnoringAccents(client.city, city));
      }
      if (getFilterValue(filters, "deletedAt") !== true) {
        query = query.where(({ client }) => isNull(client.deletedAt));
      }
      if (getFilterValue(filters, "invoiceEmail") != null) {
        query = query
          .innerJoin({ clientInvoiceEmail: clientInvoiceEmailCollection }, ({ clientInvoiceEmail, client }) =>
            eq(clientInvoiceEmail.clientId, client.id),
          )
          .where(({ clientInvoiceEmail }) =>
            ilike(clientInvoiceEmail.email, `%${getFilterValue(filters, "invoiceEmail")}%`),
          );
      }
      const name = getFilterValue(filters, "name");
      if (name != null) {
        query = query.fn.where(({ client }) => includesIgnoringAccents(client.name, name));
      }
      if (getFilterValue(filters, "phone") != null) {
        query = query.where(({ client }) => ilike(client.phone, `%${getFilterValue(filters, "phone")}%`));
      }
      if (getFilterValue(filters, "taxId") != null) {
        query = query.where(({ client }) => ilike(client.taxId, `%${getFilterValue(filters, "taxId")}%`));
      }

      for (const sort of sorts ?? DEFAULT_SORTING) {
        query = query.orderBy(({ client }) => client[sort.id as keyof typeof client], sort.desc ? "desc" : "asc");
      }

      return query
        .select(({ client }) => ({
          ...client,
          invoiceEmails: materialize(
            q
              .from({ invoiceEmail: clientInvoiceEmailCollection })
              .where(({ invoiceEmail }) => eq(invoiceEmail.clientId, client.id)),
          ),
        }))
        .distinct();
    },
  };
}

export function useQueryClients(props: TBaseQueryProps<TClientFilters> = {}) {
  return useLiveQuery(clientsQuery(props));
}

export function useQueryClientDefaultPaymentMethod(id: number | null) {
  return useLiveQuery((q) => {
    if (id === null) {
      return undefined;
    }
    return q
      .from({ client: clientCollection })
      .where(({ client }) => eq(client.id, id))
      .select(({ client }) => ({
        id: client.defaultPaymentMethodId,
      }))
      .findOne();
  });
}

// Shared with the loader that preloads the create delivery note page on the server, which only matches a query built the
// same way
export function clientByIdQuery(id: number) {
  return {
    queryKey: ["clientById", id],
    query: (q: InitialQueryBuilder) =>
      q
        .from({ client: clientCollection })
        .where(({ client }) => eq(client.id, id))
        .select(({ client }) => ({
          ...client,
          invoiceEmails: materialize(
            q
              .from({ invoiceEmail: clientInvoiceEmailCollection })
              .where(({ invoiceEmail }) => eq(invoiceEmail.clientId, client.id)),
          ),
        }))
        .findOne(),
  };
}

export function useQueryClientById(id?: number) {
  return useLiveQuery(optionalLiveQuery(id === undefined ? undefined : clientByIdQuery(id)));
}
