import { expect } from "@playwright/test";
import { compileSingleRowExpression, count as countOf, eq, IR, sum, toBooleanPredicate } from "@tanstack/react-db";
import type { InitialQueryBuilder } from "@tanstack/react-db";
import { getTableName } from "drizzle-orm";

import sellOrderCollection from "@/collections/sell-order";
import db from "@/db";
import { countTableSubset, loadTableSubset, MAX_LOOKUP_KEYS, MAX_SUBSET_ROWS } from "@/db/functions/table-subset";
import {
  dbTableAuditLog,
  dbTableDeliveryNote,
  dbTableInvoice,
  dbTablePart,
  dbTablePrinter,
  dbTableSellOrder,
  dbTableSellOrderLine,
} from "@/db/schema";
import { startOfAppDay } from "@/lib/dates";
import type { TSubsetRequest } from "@/lib/table-subset-fns";
import { toCountRequest, toPlainExpression } from "@/lib/table-subset-fns";
import { includesIgnoringAccents } from "@/lib/utils";
import { deliveryNoteTableQueries } from "@/queries/delivery-note";
import { invoiceTableQueries } from "@/queries/invoice";
import { partTableQueries } from "@/queries/part";
import { sellOrderTableQueries } from "@/queries/sell-order";
import { SellOrderStatus } from "@/schemas/sell-order";
import { test } from "@/tests/utils/fixtures";
import {
  getMockPrinterShareCredentials,
  MOCK_LABELS_SHARE_NAME,
  MOCK_PRINTER_SHARE_HOST,
} from "@/tests/utils/mock-printer";
import { MAINTENANCE_PRINTER_URL, workflowCreatePrinter } from "@/tests/workflows/printer";
import { PrinterKind } from "@/types/printer";

type TExpression = IR.BasicExpression;
const ref = (column: string) => new IR.PropRef([column]);
const val = (value: unknown) => new IR.Value(value);
const fn = (name: string, ...args: Array<TExpression>) => new IR.Func(name, args);

const table = getTableName(dbTableSellOrderLine);

test("the rows a query loads from Postgres before PowerSync brings its table, without what PowerSync keeps from a client", async ({
  page,
}) => {
  const rows = await db.select().from(dbTableSellOrderLine);
  // The function returns the rows of whichever table it is asked for
  const load = async (where: TExpression | undefined, request: Partial<TSubsetRequest> = {}) =>
    (await loadTableSubset(
      {
        table,
        where: where === undefined ? undefined : toPlainExpression(where),
        ...request,
      },
      false,
    )) as typeof rows | null;
  const count = async (where: TExpression | undefined) =>
    countTableSubset({ table, where: where === undefined ? undefined : toPlainExpression(where) }, false);
  const ids = (subset: Array<{ id: number }>) => subset.map(({ id }) => id);
  const sorted = (subset: Array<{ id: number }>) => ids(subset).sort((a, b) => a - b);
  // More than a browser may look up, whichever of them the table holds
  const tooManyKeys = fn("in", ref("id"), val(Array.from({ length: MAX_LOOKUP_KEYS + 1 }, (_, index) => index + 1)));
  // TanStack DB's own evaluation of the filter over the whole table, as the collection applies it
  const kept = (where: TExpression) => {
    const predicate = compileSingleRowExpression(where);
    return rows.filter((row) => toBooleanPredicate(predicate(row) as boolean | null));
  };

  const withPart = rows.find(({ partReferenceId }) => partReferenceId !== null);
  const withDescription = rows.find(({ description }) => description !== null);
  const withDate = rows.find(({ requestedDeliveryDate }) => requestedDeliveryDate !== null);
  expect(withPart && withDescription && withDate, "the mock lines should cover each kind of value").toBeTruthy();
  expect(
    rows.some(({ deletedAt }) => deletedAt !== null),
    "some mock line should be deleted",
  ).toBe(true);
  const middle = rows[Math.floor(rows.length / 2)].id;

  await test.step("a translated filter keeps exactly the rows TanStack DB keeps", async () => {
    const filters: Array<TExpression> = [
      fn("eq", ref("id"), val(middle)),
      fn("not", fn("eq", ref("partReferenceId"), val(withPart!.partReferenceId))),
      fn("eq", ref("description"), val(withDescription!.description)),
      fn("not", fn("eq", ref("description"), val(withDescription!.description))),
      fn("eq", ref("partReferenceId"), val(null)),
      fn("not", fn("eq", ref("partReferenceId"), val(null))),
      fn("in", ref("id"), val([rows[0].id, middle, null])),
      fn("not", fn("in", ref("id"), val([rows[0].id, middle, null]))),
      fn("in", ref("id"), val([])),
      fn("not", fn("in", ref("id"), val([]))),
      fn("isNull", ref("deletedAt")),
      fn("not", fn("isNull", ref("deletedAt"))),
      fn("isUndefined", ref("deletedAt")),
      fn("not", fn("isUndefined", ref("deletedAt"))),
      fn("gt", ref("requestedDeliveryDate"), val(withDate!.requestedDeliveryDate)),
      fn("not", fn("gte", ref("requestedDeliveryDate"), val(withDate!.requestedDeliveryDate))),
      fn("lte", val(withDate!.requestedDeliveryDate), ref("requestedDeliveryDate")),
      fn("ilike", ref("description"), val(`%${withDescription!.description!.toUpperCase()}%`)),
      fn("not", fn("ilike", ref("description"), val(`%${withDescription!.description!}%`))),
      fn("accentContains", ref("description"), val(withDescription!.description!.toUpperCase())),
      fn("not", fn("accentContains", ref("description"), val(withDescription!.description!.toLowerCase()))),
      fn("accentContains", ref("description"), val("ñ")),
      fn("accentContains", ref("description"), val(null)),
      fn("ilike", ref("description"), val("%a_%")),
      fn("ilike", ref("description"), val("%\\%")),
      fn("ilike", ref("description"), val(null)),
      fn("gte", ref("pendingQuantity"), ref("quantity")),
      fn("not", fn("gt", ref("quantity"), ref("pendingQuantity"))),
      fn("not", fn("lt", ref("partReferenceId"), ref("quantity"))),
      fn(
        "and",
        fn("gt", ref("quantity"), val(1)),
        fn("or", fn("isNull", ref("deletedAt")), fn("eq", ref("pendingQuantity"), val(0))),
      ),
    ];
    for (const where of filters) {
      const subset = await load(where);
      expect(subset, JSON.stringify(toPlainExpression(where))).not.toBeNull();
      expect(sorted(subset!), JSON.stringify(toPlainExpression(where))).toEqual(sorted(kept(where)));
      expect(await count(where), JSON.stringify(toPlainExpression(where))).toBe(kept(where).length);
    }
    expect(await count(undefined)).toBe(rows.length);
  });

  await test.step("a filter Postgres would compare differently, or a join over many rows, waits for PowerSync", async () => {
    for (const where of [
      fn("eq", ref("partPrice"), val("1.50")),
      fn("gt", ref("description"), val("a")),
      fn("like", ref("description"), val("%a%")),
      // JavaScript and Postgres may lowercase other letters apart
      fn("ilike", ref("description"), val("%ñ%")),
      fn("ilike", ref("partPrice"), val("%1%")),
      fn("ilike", val("a"), ref("description")),
      fn("accentContains", val("a"), ref("description")),
      fn("gt", ref("partPrice"), ref("quantity")),
      tooManyKeys,
    ]) {
      expect(await load(where), JSON.stringify(toPlainExpression(where))).toBeNull();
      expect(await count(where), JSON.stringify(toPlainExpression(where))).toBeNull();
    }
  });

  await test.step("a server render looks up more keys, as it has no PowerSync to wait for", async () => {
    const subset = (await loadTableSubset({ table, where: toPlainExpression(tooManyKeys) }, false, MAX_SUBSET_ROWS)) as
      | typeof rows
      | null;
    expect(subset).not.toBeNull();
    expect(sorted(subset!)).toEqual(sorted(kept(tooManyKeys)));
  });

  await test.step("a limit keeps the rows TanStack DB keeps, in its order", async () => {
    const where = fn("isNull", ref("deletedAt"));
    const byIdDesc = await load(where, {
      limit: 5,
      offset: 2,
      orderBy: [{ direction: "desc", expression: toPlainExpression(ref("id")), nulls: "last" }],
    });
    expect(ids(byIdDesc!)).toEqual(ids(kept(where).sort((a, b) => b.id - a.id)).slice(2, 7));

    const byDateThenId = await load(where, {
      limit: 7,
      orderBy: [
        { direction: "asc", expression: toPlainExpression(ref("requestedDeliveryDate")), nulls: "first" },
        { direction: "asc", expression: toPlainExpression(ref("id")), nulls: "last" },
      ],
    });
    const time = (date: Date | null) => date?.getTime() ?? Number.NEGATIVE_INFINITY;
    expect(ids(byDateThenId!)).toEqual(
      ids(
        kept(where).sort((a, b) => time(a.requestedDeliveryDate) - time(b.requestedDeliveryDate) || a.id - b.id),
      ).slice(0, 7),
    );

    // Ties of the date could be cut differently, so every matching row is loaded
    const byDate = await load(where, {
      limit: 3,
      orderBy: [{ direction: "asc", expression: toPlainExpression(ref("requestedDeliveryDate")), nulls: "first" }],
    });
    expect(sorted(byDate!)).toEqual(sorted(kept(where)));
  });

  await test.step("a count query over one table is counted by Postgres, any other waits for PowerSync", async () => {
    type TCountQuery = { query: (q: InitialQueryBuilder) => unknown };
    const countedInPostgres = async ({ query }: TCountQuery) => {
      const request = toCountRequest(query);
      return request === undefined ? undefined : countTableSubset(request, false);
    };
    const sellOrders = await db.select().from(dbTableSellOrder);
    const deliveryNotes = await db.select().from(dbTableDeliveryNote);
    const invoices = await db.select().from(dbTableInvoice);
    const parts = await db.select().from(dbTablePart);
    const firstReception = sellOrders[Math.floor(sellOrders.length / 2)].receptionDate;
    const receptionFrom = startOfAppDay(firstReception);
    expect(invoices.some(({ accounted }) => accounted) && invoices.some(({ accounted }) => !accounted)).toBe(true);

    expect(await countedInPostgres(sellOrderTableQueries().count)).toBe(sellOrders.length);
    expect(
      await countedInPostgres(
        sellOrderTableQueries({
          filters: [{ id: "receptionDate", value: { startDate: firstReception } }],
        }).count,
      ),
    ).toBe(sellOrders.filter(({ receptionDate }) => receptionDate >= receptionFrom).length);
    expect(await countedInPostgres(deliveryNoteTableQueries().count)).toBe(deliveryNotes.length);
    expect(await countedInPostgres(invoiceTableQueries().count)).toBe(invoices.length);
    expect(await countedInPostgres(invoiceTableQueries({ filters: [{ id: "accounted", value: true }] }).count)).toBe(
      invoices.filter(({ accounted }) => accounted).length,
    );
    expect(await countedInPostgres(partTableQueries().count)).toBe(
      parts.filter(({ deletedAt }) => deletedAt === null).length,
    );
    expect(await countedInPostgres(partTableQueries({ filters: [{ id: "description", value: "a" }] }).count)).toBe(
      parts.filter(({ deletedAt, description }) => deletedAt === null && includesIgnoringAccents(description, "a"))
        .length,
    );

    for (const waiting of [
      sellOrderTableQueries({ filters: [{ id: "statuses", value: [SellOrderStatus.Pending] }] }).count,
      sellOrderTableQueries({ filters: [{ id: "clientName", value: "a" }] }).count,
      sellOrderTableQueries({ filters: [{ id: "clientReference", value: "a" }] }).count,
      sellOrderTableQueries({ filters: [{ id: "partId", value: parts[0].id }] }).count,
      deliveryNoteTableQueries({ filters: [{ id: "partId", value: parts[0].id }] }).count,
    ]) {
      expect(await countedInPostgres(waiting), JSON.stringify(waiting.queryKey)).toBeUndefined();
    }

    const orders = (q: InitialQueryBuilder) => q.from({ order: sellOrderCollection });
    const ids = (q: InitialQueryBuilder) => orders(q).select(({ order }) => ({ id: order.id }));
    // Each gives another number than the rows its filter keeps, or cannot be told to give the same
    const otherNumbers: Record<string, TCountQuery["query"]> = {
      "a count of a column with nulls": (q) => orders(q).select(({ order }) => ({ total: countOf(order.deletedAt) })),
      "a sum": (q) => orders(q).select(({ order }) => ({ total: sum(order.id) })),
      "two numbers": (q) => orders(q).select(({ order }) => ({ other: countOf(order.id), total: countOf(order.id) })),
      "a distinct count of Clientes": (q) =>
        q
          .from({
            rows: orders(q)
              .select(({ order }) => ({ id: order.clientId }))
              .distinct(),
          })
          .select(({ rows }) => ({ total: countOf(rows.id) })),
      "a subquery whose id is a column with nulls": (q) =>
        q
          .from({ rows: orders(q).select(({ order }) => ({ id: order.deletedAt })) })
          .select(({ rows }) => ({ total: countOf(rows.id) })),
      "a limited subquery": (q) =>
        q
          .from({
            rows: ids(q)
              .orderBy(({ order }) => order.id)
              .limit(1),
          })
          .select(({ rows }) => ({ total: countOf(rows.id) })),
      "a filtered subquery result": (q) =>
        q
          .from({ rows: ids(q) })
          .where(({ rows }) => eq(rows.id, 1))
          .select(({ rows }) => ({ total: countOf(rows.id) })),
      "a subquery of a subquery": (q) =>
        q
          .from({ rows: q.from({ inner: ids(q) }).select(({ inner }) => ({ id: inner.id })) })
          .select(({ rows }) => ({ total: countOf(rows.id) })),
    };
    for (const [name, query] of Object.entries(otherNumbers)) {
      expect(await countedInPostgres({ query }), name).toBeUndefined();
    }
  });

  // Only a shared printer keeps a password
  const printer = {
    ...getMockPrinterShareCredentials(),
    address: MOCK_PRINTER_SHARE_HOST,
    kind: PrinterKind.IntermecShare,
    labelLengthMm: 107,
    labelWidthMm: 52,
    name: "Etiquetas",
    shareName: MOCK_LABELS_SHARE_NAME,
  };
  await page.goto(MAINTENANCE_PRINTER_URL);
  // Also writes the audit log
  await workflowCreatePrinter(page, printer);

  await test.step("a Impresora comes without its password, which no filter can read either", async () => {
    const printers = await loadTableSubset({ table: getTableName(dbTablePrinter) }, true);
    expect(printers).toEqual([expect.objectContaining({ name: printer.name })]);
    expect(printers![0]).not.toHaveProperty(dbTablePrinter.password.name);
    const where = toPlainExpression(fn("eq", ref(dbTablePrinter.password.name), val(printer.password)));
    expect(await loadTableSubset({ table: getTableName(dbTablePrinter), where }, true)).toBeNull();
  });

  await test.step("only an admin session gets the audit log", async () => {
    const request = { table: getTableName(dbTableAuditLog) };
    expect(await loadTableSubset(request, false)).toEqual([]);
    expect((await loadTableSubset(request, true))!.length).toBeGreaterThan(0);
    expect(await countTableSubset(request, false)).toBe(0);
    expect(await countTableSubset(request, true)).toBeGreaterThan(0);
  });
});
