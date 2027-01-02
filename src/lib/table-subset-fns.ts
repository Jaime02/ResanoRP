import { IR, Query } from "@tanstack/react-db";
import type { BaseQueryBuilder, InitialQueryBuilder, LoadSubsetOptions } from "@tanstack/react-db";
import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";

import { ADMIN_SESSION_COOKIE_NAME, isAdminSession } from "@/lib/admin-session";

// A TanStack DB expression (IR.BasicExpression) as plain data, which a server function can receive
export type TPlainExpression =
  | { type: "ref"; path: Array<string> }
  | { type: "val"; value?: unknown }
  // The server function cannot send a Date made under a mocked clock, whose constructor is not the global Date
  | { type: "date"; value: string }
  | { type: "func"; name: string; args: Array<TPlainExpression> };

const expressionSchema: z.ZodType<TPlainExpression> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ path: z.array(z.string()), type: z.literal("ref") }),
    z.object({ type: z.literal("val"), value: z.unknown() }),
    z.object({ type: z.literal("date"), value: z.iso.datetime() }),
    z.object({ args: z.array(expressionSchema), name: z.string(), type: z.literal("func") }),
  ]),
);

const subsetRequestSchema = z.object({
  // The rows after a cursor: the ties of its last row, and the next ones
  cursor: z.object({ whereCurrent: expressionSchema, whereFrom: expressionSchema }).optional(),
  limit: z.number().int().nonnegative().optional(),
  offset: z.number().int().nonnegative().optional(),
  orderBy: z
    .array(
      z.object({
        direction: z.enum(["asc", "desc"]),
        expression: expressionSchema,
        nulls: z.enum(["first", "last"]).optional(),
      }),
    )
    .optional(),
  table: z.string(),
  where: expressionSchema.optional(),
});

export type TSubsetRequest = z.infer<typeof subsetRequestSchema>;

const countRequestSchema = z.object({ table: z.string(), where: expressionSchema.optional() });

export type TCountRequest = z.infer<typeof countRequestSchema>;

export function toPlainExpression(expression: IR.BasicExpression): TPlainExpression {
  if (expression.type === "func") {
    return { args: expression.args.map(toPlainExpression), name: expression.name, type: "func" };
  }
  if (expression.type === "ref") return { path: [...expression.path], type: "ref" };
  if (expression.value instanceof Date) return { type: "date", value: expression.value.toISOString() };
  return { type: "val", value: expression.value };
}

export function toSubsetRequest(
  table: string,
  { where, orderBy, limit, offset, cursor }: LoadSubsetOptions,
): TSubsetRequest {
  return {
    cursor:
      cursor === undefined
        ? undefined
        : { whereCurrent: toPlainExpression(cursor.whereCurrent), whereFrom: toPlainExpression(cursor.whereFrom) },
    limit,
    offset,
    orderBy: orderBy?.map(({ expression, compareOptions }) => ({
      direction: compareOptions.direction,
      expression: toPlainExpression(expression),
      nulls: compareOptions.nulls,
    })),
    table,
    where: where === undefined ? undefined : toPlainExpression(where),
  };
}

// A count may read its table through a subquery, the only level that may be distinct
const COUNT_QUERY_CLAUSES = new Set(["from", "select", "where"]);
const COUNTED_SUBQUERY_CLAUSES = new Set([...COUNT_QUERY_CLAUSES, "distinct"]);
// The primary key of the counted tables: never null, and a distinct that keeps it keeps every row
const KEY_COLUMN = "id";
const TABLE_OF_COLLECTION_ID = /^"([^"]+)"$/;

const withoutAlias = (expression: TPlainExpression): TPlainExpression => {
  if (expression.type === "ref") return { path: expression.path.slice(1), type: "ref" };
  if (expression.type === "func") return { ...expression, args: expression.args.map(withoutAlias) };
  return expression;
};

const hasOnlyClauses = (query: IR.QueryIR, clauses: Set<string>) =>
  Object.entries(query).every(([clause, value]) => value === undefined || clauses.has(clause));

// The column of its one source that an expression reads as it is
const columnOf = (expression: unknown) =>
  expression instanceof IR.PropRef && expression.path.length === 2 ? expression.path[1] : undefined;

// The query whose rows a count query counts, or undefined when its number is not one per row that query keeps
function countedRows(query: IR.QueryIR) {
  if (!hasOnlyClauses(query, COUNT_QUERY_CLAUSES)) return undefined;
  const [total, ...others] = Object.values(query.select ?? {});
  if (others.length > 0 || !(total instanceof IR.Aggregate) || total.name !== "count") return undefined;
  const column = columnOf(total.args[0]);
  if (column === undefined) return undefined;
  if (query.from.type !== "queryRef") return column === KEY_COLUMN ? query : undefined;
  const { query: rows } = query.from;
  if (query.where !== undefined || !hasOnlyClauses(rows, COUNTED_SUBQUERY_CLAUSES)) return undefined;
  const counted = rows.select === undefined ? column : columnOf(rows.select[column]);
  return counted === KEY_COLUMN ? rows : undefined;
}

/**
 * The table and the filter of a count query over a single table, as its subset would be asked for, or undefined when
 * the query is anything else than a count of the rows of that table its filter keeps: a join, a functional filter or a
 * limit change what is counted, and so does counting another column, which may be null or repeated
 */
export function toCountRequest(countQuery: (q: InitialQueryBuilder) => unknown): TCountRequest | undefined {
  const rows = countedRows((countQuery(new Query()) as BaseQueryBuilder)._getQuery());
  if (rows === undefined) return undefined;
  const { from, where = [] } = rows;
  if (from.type !== "descriptorRef") return undefined;
  const table = TABLE_OF_COLLECTION_ID.exec(from.descriptor.id)?.[1];
  if (table === undefined) return undefined;
  const filters = where.map((filter) =>
    withoutAlias(toPlainExpression("expression" in filter ? filter.expression : filter)),
  );
  return { table, where: filters.length === 0 ? undefined : { args: filters, name: "and", type: "func" } };
}

// The rows of a collection's loadSubset from Postgres, or null when the collection must wait for PowerSync instead
export const loadTableSubsetFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => subsetRequestSchema.parse(data))
  .handler(async ({ data }) => {
    const { loadTableSubset } = await import("@/db/functions/table-subset");
    return loadTableSubset(data, isAdminSession(getCookie(ADMIN_SESSION_COOKIE_NAME)));
  });

// A server render has no PowerSync to wait for, so a lookup is only held to the rows a subset may return, as its keys
// come from those rows
export const loadTableSubsetOnServer = createServerOnlyFn(async (request: TSubsetRequest) => {
  const { loadTableSubset, MAX_SUBSET_ROWS } = await import("@/db/functions/table-subset");
  const data = subsetRequestSchema.parse(request);
  return loadTableSubset(data, isAdminSession(getCookie(ADMIN_SESSION_COOKIE_NAME)), MAX_SUBSET_ROWS);
});

// How many rows a count query over one table keeps, or null when Postgres would not keep exactly the rows the
// collection's own filter keeps
export const countTableSubsetFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => countRequestSchema.parse(data))
  .handler(async ({ data }) => {
    const { countTableSubset } = await import("@/db/functions/table-subset");
    return countTableSubset(data, isAdminSession(getCookie(ADMIN_SESSION_COOKIE_NAME)));
  });
