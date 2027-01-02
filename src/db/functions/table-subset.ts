import { count, getTableColumns, getTableName, inArray, is, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import type { PgColumn } from "drizzle-orm/pg-core";

import db from "@/db";
import * as dbSchema from "@/db/schema";
import { COMBINING_MARKS } from "@/lib/combining-marks";
import type { TCountRequest, TPlainExpression, TSubsetRequest } from "@/lib/table-subset-fns";
import { removeAccents } from "@/lib/utils";

// A join over many rows looks up the rows of the next table by their keys, and then the ones of the table after it, one
// request after another. Past this many keys that chain took longer than waiting for PowerSync, which brings them anyway
export const MAX_LOOKUP_KEYS = 100;
// shortcut: a sell order list filtered by status still counts all 13,022 Pedidos on a first load; derive it
// from the data if a table that size grows past it or a page reads larger tables whole
export const MAX_SUBSET_ROWS = 20_000;

// The JavaScript type of each column the app compares as Postgres does. Numerics are strings in the app, so '1.5' and
// '1.50' differ there, and text sorts with localeCompare instead of the database's collation
const EQUALITY_TYPES: Partial<Record<string, string>> = { PgBoolean: "boolean", PgInteger: "number", PgText: "string" };
const ORDER_TYPES = new Set(["PgInteger", "PgTimestamp"]);
const ORDER_OPERATORS: Partial<Record<string, string>> = { gt: ">", gte: ">=", lt: "<", lte: "<=" };
const FLIPPED_OPERATORS: Partial<Record<string, string>> = { gt: "lt", gte: "lte", lt: "gt", lte: "gte" };
const ASCII_PATTERN = /^[ -~]*$/;
const UNSTORABLE_TEXT = /[\0\p{Cs}]/u;

// What docker/powersync/sync-config.yaml keeps from a client, which Postgres must not hand it either
const ADMIN_ONLY_TABLES = new Set<PgTable>([dbSchema.dbTableAuditLog]);
const PUBLIC_COLUMNS = new Map<PgTable, Record<string, PgColumn>>([
  [dbSchema.dbTablePrinter, dbSchema.PUBLIC_PRINTER_COLUMNS],
]);

class UntranslatableError extends Error {}

const refuse = (reason: string): never => {
  throw new UntranslatableError(reason);
};

// Postgres throws on a number its integers do not hold, and on a text with a NUL or half of a surrogate pair
const isStorable = (value: unknown) =>
  typeof value === "number" ? (value | 0) === value : typeof value !== "string" || !UNSTORABLE_TEXT.test(value);

const isEqualityValue = (column: PgColumn, value: unknown) =>
  typeof value === EQUALITY_TYPES[column.columnType] && isStorable(value);

const isOrderedValue = (column: PgColumn, value: unknown) =>
  column.columnType === "PgInteger" ? typeof value === "number" && isStorable(value) : value instanceof Date;

// JavaScript counts a character past the first 65,536 as two and lowercases İ to two, so ilike reads the column the
// way TanStack DB does. The patterns are ASCII, so only their wildcards can match what stands in for such a character
const columnAsJavaScriptSql = (column: PgColumn) =>
  sql`replace(regexp_replace(${column}, ${"[\\U00010000-\\U0010FFFF]"}, ${"§§"}, 'g'), ${"İ"}, ${"İ".toLowerCase()})`;

// The same as removeAccents and toLowerCase in JavaScript, which accentContains compares with, for an ASCII search: past
// ASCII the two lowercase some letters differently, such as the Σ that ends a word
const withoutAccents = (text: SQL) =>
  sql`lower(regexp_replace(normalize(${text}, ${sql.raw("NFD")}), ${COMBINING_MARKS}, '', 'g'))`;

// A Date has milliseconds, and Postgres keeps microseconds
const columnSql = (column: PgColumn) =>
  column.columnType === "PgTimestamp" ? sql`date_trunc('milliseconds', ${column})` : sql`${column}`;

// What a filter of a table may read, and its translation to SQL
function translatorOf(table: string, maxLookupKeys: number) {
  const dbTable = Object.values(dbSchema)
    .filter((value) => is(value, PgTable))
    .find((candidate) => getTableName(candidate) === table);
  if (dbTable === undefined) throw new Error(`Unknown table ${table}`);
  // The filters only read these too, as a filter on another column would tell its value by the rows it keeps
  const selectedColumns: Record<string, PgColumn> = PUBLIC_COLUMNS.get(dbTable) ?? getTableColumns(dbTable);
  const columns: Partial<Record<string, PgColumn>> = selectedColumns;

  const columnOf = (expression: TPlainExpression) =>
    expression.type === "ref" && expression.path.length === 1 ? columns[expression.path[0]] : undefined;
  const operands = ([first, second]: Array<TPlainExpression>) => {
    const firstColumn = columnOf(first);
    const column = firstColumn ?? columnOf(second);
    const value = firstColumn === undefined ? first : second;
    if (column === undefined || (value.type !== "val" && value.type !== "date")) {
      return refuse("not a column and a value");
    }
    const reversed = firstColumn === undefined;
    return { column, reversed, value: value.type === "date" ? new Date(value.value) : value.value };
  };

  const compile = (expression: TPlainExpression): SQL => {
    if (expression.type !== "func") return refuse(`a bare ${expression.type}`);
    const { name, args } = expression;
    if (name === "and" || name === "or") {
      return sql`(${sql.join(args.map(compile), name === "and" ? sql` AND ` : sql` OR `)})`;
    }
    if (name === "not") return sql`(NOT ${compile(args[0])})`;
    if (name === "isNull") {
      const column = columnOf(args[0]) ?? refuse("isNull of an expression");
      return sql`(${column} IS NULL)`;
    }
    // A row of the database has no undefined column, but a client lacks the ones it is not handed
    if (name === "isUndefined") {
      const [operand] = args;
      const isDefined = columnOf(operand) !== undefined || (operand.type === "val" && operand.value !== undefined);
      return isDefined ? sql`FALSE` : refuse("isUndefined of something that may be undefined");
    }
    if (name === "eq") {
      const { column, value } = operands(args);
      if (value === null || value === undefined) return sql`NULL`;
      if (!isEqualityValue(column, value)) return refuse(`eq on ${column.columnType}`);
      return sql`(${column} = ${value})`;
    }
    if (name === "in") {
      const [value, list] = args;
      const column = columnOf(value);
      if (column === undefined || list.type !== "val" || !Array.isArray(list.value)) {
        return refuse("in without a column and a list");
      }
      const items: Array<unknown> = list.value.filter((item) => item !== null && item !== undefined);
      if (items.length > maxLookupKeys) return refuse(`in with ${items.length} keys`);
      if (!items.every((item) => isEqualityValue(column, item))) {
        return refuse(`in on ${column.columnType}`);
      }
      // A null is in no list and not out of one either, not even an empty one
      return items.length === 0 ? sql`(${column} <> ${column})` : inArray(column, items);
    }
    // TanStack DB lowercases with JavaScript and has no escape character. With an ASCII pattern, only letters JavaScript
    // and Postgres lowercase differently could tell the two apart
    if (name === "ilike") {
      const { column, reversed, value } = operands(args);
      if (value === null || value === undefined) return sql`NULL`;
      if (reversed || column.columnType !== "PgText" || typeof value !== "string" || !ASCII_PATTERN.test(value)) {
        return refuse(`ilike on ${column.columnType}`);
      }
      return sql`(${columnAsJavaScriptSql(column)} ILIKE ${value} ESCAPE '')`;
    }
    if (name === "accentContains") {
      const { column, reversed, value } = operands(args);
      if (value === null || value === undefined) return sql`NULL`;
      if (
        reversed ||
        column.columnType !== "PgText" ||
        typeof value !== "string" ||
        !ASCII_PATTERN.test(removeAccents(value))
      ) {
        return refuse(`accentContains on ${column.columnType}`);
      }
      return sql`(strpos(${withoutAccents(sql`${column}`)}, ${withoutAccents(sql`${value}`)}) > 0)`;
    }
    const operator = ORDER_OPERATORS[name];
    const [firstColumn, secondColumn] = args.map(columnOf);
    // Two integers compare alike in both, and a null on either side gives null in both too
    if (operator !== undefined && firstColumn !== undefined && secondColumn !== undefined) {
      if (firstColumn.columnType !== "PgInteger" || secondColumn.columnType !== "PgInteger") {
        return refuse(`${name} of two ${firstColumn.columnType} and ${secondColumn.columnType} columns`);
      }
      return sql`(${firstColumn} ${sql.raw(operator)} ${secondColumn})`;
    }
    if (operator !== undefined) {
      const { column, reversed, value } = operands(args);
      if (value === null || value === undefined) return sql`NULL`;
      if (!ORDER_TYPES.has(column.columnType) || !isOrderedValue(column, value)) {
        return refuse(`${name} on ${column.columnType}`);
      }
      const sqlOperator = reversed ? ORDER_OPERATORS[FLIPPED_OPERATORS[name]!]! : operator;
      return sql`(${columnSql(column)} ${sql.raw(sqlOperator)} ${value})`;
    }
    return refuse(`function ${name}`);
  };

  return { columnOf, columns, compile, dbTable, selectedColumns };
}

/**
 * The rows of a TanStack DB loadSubset, or null when Postgres would not return exactly the rows the collection's own
 * filter keeps, or more than MAX_SUBSET_ROWS. An extra row is as wrong as a missing one, since a `not` turns one into
 * the other, so a filter is only translated where Postgres and TanStack DB compare the same values the same way
 */
export async function loadTableSubset(request: TSubsetRequest, isAdmin: boolean, maxLookupKeys = MAX_LOOKUP_KEYS) {
  const { columnOf, columns, compile, dbTable, selectedColumns } = translatorOf(request.table, maxLookupKeys);
  if (ADMIN_ONLY_TABLES.has(dbTable) && !isAdmin) return [];

  try {
    const where = request.where === undefined ? undefined : compile(request.where);
    // With the unique id among its columns, Postgres puts the rows in the order TanStack DB does, ties included.
    // Otherwise every matching row is loaded, since a limit could keep other rows than the collection's
    const orderColumns = request.orderBy?.map(({ expression }) => columnOf(expression)) ?? [];
    const exactOrder =
      request.orderBy !== undefined &&
      orderColumns.includes(columns.id) &&
      request.orderBy.every(
        ({ nulls }, index) => nulls !== undefined && ORDER_TYPES.has(orderColumns[index]?.columnType ?? ""),
      );

    const select = async (conditions: Array<SQL | undefined>, limited: boolean) => {
      const present = conditions.filter((condition) => condition !== undefined);
      let query = db.select(selectedColumns).from(dbTable).$dynamic();
      if (present.length > 0) query = query.where(sql.join(present, sql` AND `));
      if (!exactOrder) return query.limit(MAX_SUBSET_ROWS + 1);
      const ordered = query.orderBy(
        ...request.orderBy!.map(
          ({ direction, nulls }, index) =>
            sql`${columnSql(orderColumns[index]!)} ${sql.raw(direction === "desc" ? "DESC" : "ASC")} ${sql.raw(nulls === "first" ? "NULLS FIRST" : "NULLS LAST")}`,
        ),
      );
      if (!limited) return ordered.limit(MAX_SUBSET_ROWS + 1);
      return ordered
        .offset(request.offset ?? 0)
        .limit(Math.min(request.limit ?? MAX_SUBSET_ROWS + 1, MAX_SUBSET_ROWS + 1));
    };

    const rows =
      request.cursor === undefined || !exactOrder
        ? await select([where], true)
        : (
            await Promise.all([
              select([where, compile(request.cursor.whereCurrent)], false),
              select([where, compile(request.cursor.whereFrom)], true),
            ])
          ).flat();
    return rows.length > MAX_SUBSET_ROWS ? null : rows;
  } catch (error) {
    if (error instanceof UntranslatableError) return null;
    throw error;
  }
}

/**
 * How many rows a TanStack DB query over one table keeps, counted by Postgres, or null when it would not keep exactly
 * the rows the collection's own filter keeps. Unlike loadTableSubset it reads no rows, so a table of any size is counted
 */
export async function countTableSubset(request: TCountRequest, isAdmin: boolean) {
  const { compile, dbTable } = translatorOf(request.table, MAX_LOOKUP_KEYS);
  if (ADMIN_ONLY_TABLES.has(dbTable) && !isAdmin) return 0;
  try {
    const where = request.where === undefined ? undefined : compile(request.where);
    const [{ rowCount }] = await db.select({ rowCount: count() }).from(dbTable).where(where);
    return rowCount;
  } catch (error) {
    if (error instanceof UntranslatableError) return null;
    throw error;
  }
}
