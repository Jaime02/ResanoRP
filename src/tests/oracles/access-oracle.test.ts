/*
This oracle owns the access promises of the server: that `adminProcedure` refuses a non-admin call of every mutation it
builds, and that `loadTableSubset` hands a caller exactly the rows its collection's filter keeps, or null. It also owns
that Postgres hands a non-admin no more than the PowerSync stream of each table does. It owns
`src/trpc/index.ts#adminProcedure`, `src/db/functions/table-subset.ts#loadTableSubset`,
`src/db/functions/table-subset.ts#ADMIN_ONLY_TABLES`, `src/db/functions/table-subset.ts#PUBLIC_COLUMNS` and
`src/db/schema.ts#PUBLIC_PRINTER_COLUMNS`, checked on the rows of the database after each call to the real router and on
the rows that the real subset function returns.

```ts
deliveryNoteLine.create({ deliveryNoteId, description, quantity, unitPrice: "1.00", partReferenceId: null }) // → refused, nothing written, when not the Administrador
deliveryNoteLine.updatePrice({ id, unitPrice: "2.50" }) // → refused, nothing written, when not the Administrador
deliveryNote.delete({ id }) // → refused, nothing written, when not the Administrador
loadTableSubset({ table: "client", where }, isAdmin) // → the rows its filter keeps, or null
loadTableSubset({ table: "printer" }, false) // → the printer rows without the password, or null
loadTableSubset({ table: "audit_log" }, false) // → [] (audit entries are not handed to a non-admin)
```

The hard case is the filter `not(in(country, []))` on a client with no country. A comparison with null is unknown, and
`not` of unknown is unknown, so the collection's filter keeps no such row. Postgres reads `NOT (FALSE)` as true, so
a plain translation of the filter would keep it.

Three parts make the promises necessary. The caller's flag decides which tables are visible: the admin table is hidden
from a non-admin. The sync config keeps the printer's password back from everyone, so the subset hides the same columns.
The collection's filter is TanStack DB's three-valued evaluation of the expression, which the model runs itself. The
subset translates the expression to SQL, and it returns null for any expression it cannot translate exactly.

For every mutation that adminProcedure builds, a non-admin call is refused with the admin message and writes nothing, on
every table but the audit log. For every subset request, the rows are exactly the visible rows that the collection's own
filter keeps, in the requested window and order when the order can be matched exactly (the rows of the cursor first, ties by id), or null, and never null for an equality of
a visible column with a value of its type. For every non-admin, the columns that Postgres hands over are the ones the
sync stream of the table hands over, and the stream keeps back the same columns. For every subset request that the
database fails, the error is thrown, never answered as null, which would read as a filter left to PowerSync.

Limits: the admin law runs on the mutations that adminProcedure builds, read from the router when the file loads: each
is called once as a non-admin, the four the UI shows with a valid input and the others with an empty one. Mutations built
on the plain procedure are not judged, such as deliveryNote.update, which changes the Transporte of an Albarán for a
non-admin. The audit entry that a refused call writes is not compared, since the audit log records refusals by design.
The flag comes from the driver, not from the cookie that `isAdminSession` reads. A request in an order that Postgres
cannot match exactly (a text key, or no id) gets every visible row, which the code documents as the way to let the
collection order it. Whether that is the intended behavior is for the maintainer to confirm. The sync stream is read as
text, not run, and each table is seeded with one row of placeholder values, so the check sees the columns of a row but
not their contents.
*/
import fs from "node:fs";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { compileSingleRowExpression, makeComparator, toBooleanPredicate } from "@tanstack/react-db";
import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import fc from "fast-check";

const { db, getCaller, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { loadTableSubset } = await import("@/db/functions/table-subset");
const { appRouter } = await import("@/trpc/app-router");
const { adminProcedure } = await import("@/trpc/index");
const { ADMIN_ONLY_MESSAGE } = await import("@/messages/common");
const { DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE } = await import("@/messages/delivery-note");

type TColumnType = "text" | "integer" | "boolean" | "timestamp";
type TTable = "client" | "delivery_note" | "printer" | "audit_log";
type TPlainRow = Record<string, unknown>;
type TExpression =
  | { type: "ref"; path: Array<string> }
  | { type: "val"; value: unknown }
  | { type: "date"; value: string }
  | { type: "func"; name: string; args: Array<TExpression> };
interface TOrderItem {
  expression: TExpression;
  direction: "asc" | "desc";
  nulls: "first" | "last";
}
interface TRequest {
  table: TTable;
  where: TExpression | undefined;
  orderBy: Array<TOrderItem> | undefined;
  limit: number | undefined;
  offset: number | undefined;
  cursor: { whereCurrent: TExpression; whereFrom: TExpression } | undefined;
}
interface TCall {
  isAdmin: boolean;
  request: TRequest;
  bulk?: boolean;
}
interface TSubsetObservation {
  rows: Array<TPlainRow>;
  result: Array<TPlainRow> | null;
  failure: string | null;
}
interface TSubsetExpectation {
  rows: Array<TPlainRow>;
  nullAllowed: boolean;
  nullRequired: boolean;
  ordered: boolean;
}
interface TProcedureCall {
  path: string;
  input: unknown;
}
type TIR = Parameters<typeof compileSingleRowExpression>[0];

const COLUMN_TYPES: Record<TTable, Record<string, TColumnType>> = {
  client: {
    country: "text",
    defaultPaymentMethodId: "integer",
    deletedAt: "timestamp",
    id: "integer",
    name: "text",
    splitSellOrdersInDeliveryNotes: "boolean",
  },
  delivery_note: { clientId: "integer", createdAt: "timestamp", deliveryDate: "timestamp", id: "integer" },
  printer: { forTags: "boolean", id: "integer", name: "text", password: "text" },
  audit_log: { id: "integer", ip: "text", ok: "boolean", path: "text", timestamp: "timestamp" },
};
const JS_TYPES: Record<TColumnType, string> = {
  text: "string",
  integer: "number",
  boolean: "boolean",
  timestamp: "object",
};
const ADMIN_ONLY_TABLES: Array<TTable> = ["audit_log"];
const SUBSET_TABLES = {
  client: schema.dbTableClient,
  delivery_note: schema.dbTableDeliveryNote,
  printer: schema.dbTablePrinter,
  audit_log: schema.dbTableAuditLog,
} as const;
const TABLE_NAMES = Object.keys(SUBSET_TABLES) as Array<TTable>;
// The columns that the fixed world leaves null on some client, so an order by them puts nulls first or last
const NULLABLE_KEYS: Partial<Record<TTable, Array<string>>> = { client: ["defaultPaymentMethodId", "deletedAt"] };

// A NUL and a lone surrogate are values no Postgres text holds
const TEXT_VALUES = ["ES", "FR", "x", "😀x", "İstanbul", "Café", "a_b", "%", "", "a\u0000", "\uD800"];
const PATTERNS = ["%_x%", "_x", "%_%", "%__%", "%_ _%", "%_stanbul%", "%__stanbul%", "%e%", "_", "%", "%é%", "İ%"];
// JavaScript lowercases the Σ that ends a word to ς and Postgres to σ
const SEARCHES = ["x", "e", "cafe", "CAFÉ", "ISTANBUL", "σ", "ς", "%", "_", "", "a\u0000", "\uD800"];
// The integers of Postgres, and numbers its integer columns do not hold
const MIN_INTEGER = -(2 ** 31);
const MAX_INTEGER = 2 ** 31 - 1;
const UNSTORABLE_NUMBERS = [1.5, MIN_INTEGER - 1, MAX_INTEGER + 1, Number.NaN];
const UNSTORABLE_TEXT = /[\0\p{Cs}]/u;
const DATES = ["2026-05-01T10:00:00.123Z", "2026-05-01T10:00:00.122Z", "2026-05-01T10:00:00.000Z"];
// Postgres keeps microseconds past this millisecond in the row, so only this date tells a truncated timestamp from a whole one
const MICROSECOND_DATE = DATES[0];
const LOOKUP_KEY_LIMIT = 100;
const LOOKUP_KEYS = Array.from({ length: LOOKUP_KEY_LIMIT + 1 }, (_, index) => index + 1);
const KEYS_AT_LIMIT = LOOKUP_KEYS.slice(0, LOOKUP_KEY_LIMIT);
const KEYS_WITH_NULL = [...KEYS_AT_LIMIT, null];
const ROW_LIMIT = 20_000;

const plainRow = (row: Record<string, unknown>): TPlainRow =>
  Object.fromEntries(
    Object.entries(row).map(([column, value]) => [column, value instanceof Date ? value.toISOString() : value]),
  );
const revive = (table: TTable, row: TPlainRow): TPlainRow =>
  Object.fromEntries(
    Object.entries(row).map(([column, value]) => [
      column,
      COLUMN_TYPES[table][column] === "timestamp" && typeof value === "string" ? new Date(value) : value,
    ]),
  );
const idOf = (row: TPlainRow) => Number(row.id);
const byId = (rows: ReadonlyArray<TPlainRow>) => [...rows].sort((a, b) => idOf(a) - idOf(b));

// ---- The sync streams: what each keeps back from a non-admin, as the sync config states it ----

function readStreams(text: string): Map<string, string> {
  const streams = new Map<string, string>();
  let current: string | null = null;
  let folded = false;
  for (const line of text.split("\n")) {
    const stream = /^ {2}([a-z_]+):\s*$/.exec(line);
    if (stream) {
      current = stream[1];
      folded = false;
      continue;
    }
    const query = /^ {4}query: (.*)$/.exec(line);
    if (query && current !== null) {
      folded = query[1] === ">-";
      streams.set(current, folded ? "" : query[1]);
      continue;
    }
    if (folded && current !== null && /^ {6}\S/.test(line)) {
      streams.set(current, `${streams.get(current)} ${line.trim()}`.trim());
    }
  }
  return streams;
}

const STREAMS = readStreams(fs.readFileSync("docker/powersync/sync-config.yaml", "utf8"));
const ROLE_GATE = /auth\.parameter\('role'\)\s*=\s*'admin'/;
const DERIVED_KEY = "id";

// The columns a stream selects, from its select list: `*` is every column of the table
function handedOver(query: string, columns: Array<string>): Array<string> {
  const select = /^SELECT (.+) FROM /s.exec(query);
  if (select === null) throw new Error(`A stream without a plain SELECT: ${query}`);
  const names = select[1].split(",").map((item) => {
    const alias = /\bAS\s+"?(\w+)"?$/.exec(item.trim());
    return alias ? alias[1] : item.trim().replaceAll('"', "");
  });
  return [...new Set(names.flatMap((name) => (name === "*" ? columns : [name])))];
}

function keptBack(table: string, columns: Array<string>): Array<string> {
  const query = STREAMS.get(table);
  if (query === undefined) throw new Error(`No sync stream for ${table}`);
  const handed = handedOver(query, columns);
  return columns.filter((name) => !handed.includes(name));
}

// ---- The subset: the model's own reading of the collection's filter, with TanStack DB's evaluator ----

function toIR(expression: TExpression): TIR {
  if (expression.type === "func")
    return { type: "func", name: expression.name, args: expression.args.map(toIR) } as TIR;
  if (expression.type === "date") return { type: "val", value: new Date(expression.value) } as TIR;
  return expression as TIR;
}

const conjunction = (...parts: Array<TExpression | undefined>): TExpression | undefined => {
  const present = parts.filter((part): part is TExpression => part !== undefined);
  return present.length <= 1 ? present[0] : { type: "func", name: "and", args: present };
};

const isIdOrder = (item: TOrderItem) => item.expression.type === "ref" && item.expression.path[0] === "id";
const isNullableKey = (table: TTable, item: TOrderItem) =>
  item.expression.type === "ref" && (NULLABLE_KEYS[table] ?? []).includes(item.expression.path[0]);
const typeOf = (table: TTable, expression: TExpression): TColumnType | undefined =>
  expression.type === "ref" ? COLUMN_TYPES[table][expression.path[0]] : undefined;
const isExactType = (type: TColumnType | undefined) => type === "integer" || type === "timestamp";
const isExactOrder = (table: TTable, orderBy: Array<TOrderItem> | undefined) =>
  orderBy !== undefined &&
  orderBy.some(isIdOrder) &&
  orderBy.every((item) => isExactType(typeOf(table, item.expression)));

function windowRows({ isAdmin, request }: TCall, rows: ReadonlyArray<TPlainRow>): Array<TPlainRow> {
  const { table, where, orderBy, limit, offset, cursor } = request;
  const visible = isAdmin || !ADMIN_ONLY_TABLES.includes(table) ? rows.map((row) => omitSecrets(table, row)) : [];
  const items = visible.map((plain) => ({ plain, live: revive(table, plain) }));
  const keep = (expression: TExpression | undefined) => {
    if (expression === undefined) return items;
    const predicate = compileSingleRowExpression(toIR(expression));
    return items.filter(({ live }) => toBooleanPredicate(predicate(live)));
  };
  const sortBy = (list: typeof items) => {
    if (orderBy === undefined) return list;
    const comparators = orderBy.map((item) => ({
      read: compileSingleRowExpression(toIR(item.expression)),
      compare: makeComparator({ direction: item.direction, nulls: item.nulls }),
    }));
    return [...list].sort((a, b) => {
      for (const { read, compare } of comparators) {
        const result = compare(read(a.live), read(b.live));
        if (result !== 0) return result;
      }
      return 0;
    });
  };
  const window = (list: typeof items) =>
    list.slice(offset ?? 0, limit === undefined ? undefined : (offset ?? 0) + limit);
  // The collection orders integers and timestamps as Postgres does, and text with its own comparison, so a window
  // is only exact when the order is by the unique id with integer and timestamp keys
  if (!isExactOrder(table, orderBy)) return keep(where).map(({ plain }) => plain);
  if (cursor !== undefined) {
    const current = sortBy(keep(conjunction(where, cursor.whereCurrent)));
    const from = window(sortBy(keep(conjunction(where, cursor.whereFrom))));
    return [...current, ...from].map(({ plain }) => plain);
  }
  return window(sortBy(keep(where))).map(({ plain }) => plain);
}

// An equality of a visible column with a value of its type, which the subset always translates exactly
function isPlainEquality({ request }: TCall): boolean {
  const { table, where, cursor } = request;
  if (cursor !== undefined || where?.type !== "func" || where.name !== "eq") return false;
  const [column, value] = where.args;
  if (column.type !== "ref" || value.type !== "val" || value.value === null) return false;
  const type = typeOf(table, column);
  const hidden = keptBack(table, Object.keys(COLUMN_TYPES[table])).includes(column.path[0]);
  return !hidden && type !== undefined && typeof value.value === JS_TYPES[type];
}

const TRANSLATED_EQUALITY = new Set<TColumnType>(["text", "integer", "boolean"]);
const ASCII_PATTERN = /^[ -~]*$/;

const isInteger = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= MIN_INTEGER && value <= MAX_INTEGER;

// Whether a column of a type can be compared with a value in Postgres at all
const isStorable = (type: TColumnType, value: unknown) =>
  typeof value === JS_TYPES[type] &&
  (type !== "integer" || isInteger(value)) &&
  (typeof value !== "string" || !UNSTORABLE_TEXT.test(value));

// Whether Postgres returns exactly the rows the filter keeps, so that null would be a wrong answer. A comparison is only
// translated where Postgres and TanStack DB compare the same values the same way: equality of text, integers and
// booleans, order of integers and timestamps, ILIKE of an ASCII pattern on text, accentContains of a text that is ASCII
// without its accents, and membership of keys up to the limit
function translatesExactly({ isAdmin, request }: TCall): boolean {
  const { table, where, orderBy, cursor } = request;
  if (!isAdmin && ADMIN_ONLY_TABLES.includes(table)) return true;
  const hidden = keptBack(table, Object.keys(COLUMN_TYPES[table]));
  const columnType = (expression: TExpression): TColumnType | undefined =>
    expression.type === "ref" && !hidden.includes(expression.path[0])
      ? COLUMN_TYPES[table][expression.path[0]]
      : undefined;
  const operandsOf = ([first, second]: Array<TExpression>) => {
    const reversed = columnType(first) === undefined;
    const type = columnType(reversed ? second : first);
    const operand = reversed ? first : second;
    return type !== undefined && (operand.type === "val" || operand.type === "date")
      ? { type, reversed, operand }
      : undefined;
  };
  const isNullValue = (operand: TExpression) =>
    operand.type === "val" && (operand.value === null || operand.value === undefined);
  const exactNode = (node: TExpression): boolean => {
    if (node.type !== "func") return false;
    const [first, second] = node.args;
    switch (node.name) {
      case "and":
      case "or":
        return node.args.every(exactNode);
      case "not":
        return exactNode(first);
      case "isNull":
        return columnType(first) !== undefined;
      case "isUndefined":
        return columnType(first) !== undefined || (first.type === "val" && first.value !== undefined);
      case "eq": {
        const pair = operandsOf(node.args);
        if (pair === undefined) return false;
        return (
          isNullValue(pair.operand) ||
          (pair.operand.type === "val" &&
            TRANSLATED_EQUALITY.has(pair.type) &&
            isStorable(pair.type, pair.operand.value))
        );
      }
      case "in": {
        const column = columnType(first);
        const list = node.args.at(1);
        if (column === undefined || list?.type !== "val" || !Array.isArray(list.value)) return false;
        const items = list.value.filter((item) => item !== null && item !== undefined);
        if (items.length > LOOKUP_KEY_LIMIT) return false;
        return (
          items.length === 0 || (TRANSLATED_EQUALITY.has(column) && items.every((item) => isStorable(column, item)))
        );
      }
      case "ilike": {
        const pair = operandsOf(node.args);
        if (pair === undefined) return false;
        if (isNullValue(pair.operand)) return true;
        return (
          !pair.reversed &&
          pair.type === "text" &&
          pair.operand.type === "val" &&
          typeof pair.operand.value === "string" &&
          ASCII_PATTERN.test(pair.operand.value)
        );
      }
      case "accentContains": {
        const pair = operandsOf(node.args);
        if (pair === undefined) return false;
        if (isNullValue(pair.operand)) return true;
        return (
          !pair.reversed &&
          pair.type === "text" &&
          pair.operand.type === "val" &&
          typeof pair.operand.value === "string" &&
          ASCII_PATTERN.test(pair.operand.value.normalize("NFD").replace(/\p{M}/gu, ""))
        );
      }
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        const firstType = columnType(first);
        const secondType = columnType(second);
        if (firstType !== undefined && secondType !== undefined) {
          return firstType === "integer" && secondType === "integer";
        }
        const pair = operandsOf(node.args);
        if (pair === undefined) return false;
        if (isNullValue(pair.operand)) return true;
        if (pair.type === "integer") return pair.operand.type === "val" && isInteger(pair.operand.value);
        return pair.type === "timestamp" && pair.operand.type === "date";
      }
      default:
        return false;
    }
  };
  const cursorExact =
    cursor === undefined ||
    !isExactOrder(table, orderBy) ||
    (exactNode(cursor.whereCurrent) && exactNode(cursor.whereFrom));
  return (where === undefined || exactNode(where)) && cursorExact;
}

const expectedSubset = (call: TCall, rows: ReadonlyArray<TPlainRow>): TSubsetExpectation => {
  const subset = windowRows(call, rows);
  const overRowLimit = subset.length > ROW_LIMIT;
  const overLookupLimit =
    (call.isAdmin || !ADMIN_ONLY_TABLES.includes(call.request.table)) &&
    someNode(call.request, (node) => listLength(node) > LOOKUP_KEY_LIMIT);
  const nullRequired = overRowLimit || overLookupLimit;
  const ordered = isExactOrder(call.request.table, call.request.orderBy);
  return { rows: subset, nullAllowed: nullRequired || !translatesExactly(call), nullRequired, ordered };
};

function omitSecrets(table: TTable, row: TPlainRow): TPlainRow {
  const secrets = keptBack(table, Object.keys(row));
  return Object.fromEntries(Object.entries(row).filter(([column]) => !secrets.includes(column)));
}

// ---- The database the subset reads ----

async function createSubsetWorld() {
  await resetDatabase();
  await db.insert(schema.dbTablePaymentMethod).values([{ name: "Contado" }, { name: "Pagaré" }]);
  await db.insert(schema.dbTableClient).values([
    {
      address: "a",
      city: "c",
      postalCode: "1",
      taxId: "t",
      legalName: "x",
      name: "x",
      country: "ES",
      defaultPaymentMethodId: 1,
    },
    {
      address: "a",
      city: "c",
      postalCode: "1",
      taxId: "t",
      legalName: "😀x",
      name: "😀x",
      country: "FR",
      defaultPaymentMethodId: 2,
    },
    { address: "a", city: "c", postalCode: "1", taxId: "t", legalName: "İstanbul", name: "İstanbul", country: null },
    {
      address: "a",
      city: "c",
      postalCode: "1",
      taxId: "t",
      legalName: "Café",
      name: "Café",
      country: "TR",
      deletedAt: new Date(DATES[0]),
    },
  ]);
  // A row that was updated lies after the others on disk, so a read without an ORDER BY does not come back by id
  await db.execute(sql`UPDATE client SET name = name WHERE id = 1`);
  await db.insert(schema.dbTableDeliveryNote).values([
    { clientId: 1, createdAt: new Date(DATES[1]), deliveryDate: new Date(DATES[1]) },
    { clientId: 2, createdAt: new Date(DATES[2]), deliveryDate: new Date(DATES[2]) },
  ]);
  // Postgres keeps microseconds, which the collection's Dates do not have
  await db.execute(sql`UPDATE delivery_note SET "deliveryDate" = '2026-05-01 10:00:00.123456+00' WHERE id = 1`);
  await db.insert(schema.dbTablePrinter).values([
    { address: "10.0.0.1", name: "Etiquetas", password: "x", forTags: true },
    { address: "10.0.0.2", name: "ΟΔΟΣ", password: null, forTags: false },
  ]);
  await db.insert(schema.dbTableAuditLog).values({
    ip: "10.0.0.9",
    isAdmin: true,
    month: 202605,
    ok: true,
    path: "deliveryNoteLine.update",
    timestamp: new Date(DATES[0]),
  });
}

async function readRows(table: TTable): Promise<Array<TPlainRow>> {
  return byId((await db.select().from(SUBSET_TABLES[table])).map(plainRow));
}

async function addBulkRows() {
  await db.execute(
    sql`INSERT INTO delivery_note ("clientId", "createdAt", "deliveryDate") SELECT 1, ${new Date(DATES[2])}, ${new Date(DATES[2])} FROM generate_series(1, ${ROW_LIMIT})`,
  );
}

async function observeSubset(call: TCall) {
  try {
    const result = await loadTableSubset(call.request, call.isAdmin);
    if ((result as unknown) === undefined) return { result: null, failure: "gave undefined, not rows or null" };
    const rows = result?.map(plainRow) ?? null;
    const ordered = isExactOrder(call.request.table, call.request.orderBy);
    return { result: rows === null || ordered ? rows : byId(rows), failure: null };
  } catch (error) {
    return { result: null, failure: error instanceof Error ? error.message : String(error) };
  }
}

// ---- The histories ----

const refTo = (names: Array<string>) =>
  fc.record({
    type: fc.constant("ref" as const),
    path: fc.array(fc.constantFrom(...names), { minLength: 1, maxLength: 1 }),
  });
const valueArb = (values: Array<unknown>) =>
  fc.record({ type: fc.constant("val" as const), value: fc.constantFrom(...values) });
const listArb = (values: Array<unknown>) =>
  fc.record({
    type: fc.constant("val" as const),
    value: fc.oneof(fc.array(fc.constantFrom(...values), { maxLength: 3 }), fc.constant(LOOKUP_KEYS)),
  });
const dateArb = () => fc.record({ type: fc.constant("date" as const), value: fc.constantFrom(...DATES) });
const func = <TArgs extends Array<TExpression>>(name: string, args: fc.Arbitrary<TArgs>) =>
  fc.record({ type: fc.constant("func" as const), name: fc.constant(name), args });

const ORDERINGS = ["gt", "gte", "lt", "lte"];
const orderings = (left: fc.Arbitrary<TExpression>, right: fc.Arbitrary<TExpression>) =>
  ORDERINGS.map((name) => func(name, fc.tuple(left, right)));
const keyListArb = fc.record({
  type: fc.constant("val" as const),
  value: fc.constantFrom(KEYS_AT_LIMIT, KEYS_WITH_NULL),
});

function leafFor(column: string, type: TColumnType): fc.Arbitrary<TExpression> {
  const ref = refTo([column]);
  const isNull = func("isNull", fc.tuple(ref));
  const isUndefined = func("isUndefined", fc.tuple(ref));
  if (type === "text") {
    return fc.oneof(
      func("eq", fc.tuple(ref, valueArb([...TEXT_VALUES, null, 1, undefined]))),
      func("in", fc.tuple(ref, listArb([...TEXT_VALUES, 1, undefined]))),
      func("ilike", fc.tuple(ref, valueArb([...PATTERNS, null, 1, undefined]))),
      func("ilike", fc.tuple(valueArb(PATTERNS), ref)),
      func("accentContains", fc.tuple(ref, valueArb([...SEARCHES, null, 1, undefined]))),
      func("accentContains", fc.tuple(valueArb(SEARCHES), ref)),
      func("lower", fc.tuple(ref)),
      ...orderings(ref, valueArb([...TEXT_VALUES, null, undefined])),
      isNull,
      isUndefined,
    );
  }
  if (type === "integer") {
    return fc.oneof(
      func(
        "eq",
        fc.tuple(ref, valueArb([1, 2, 3, MIN_INTEGER, MAX_INTEGER, null, "x", undefined, ...UNSTORABLE_NUMBERS])),
      ),
      func("in", fc.tuple(ref, listArb([1, 2, 3, null, "x", undefined, ...UNSTORABLE_NUMBERS]))),
      func("in", fc.tuple(ref, keyListArb)),
      func("ilike", fc.tuple(ref, valueArb(["1"]))),
      func("accentContains", fc.tuple(ref, valueArb(["1"]))),
      ...orderings(ref, valueArb([1, 2, ROW_LIMIT, MAX_INTEGER, null, "x", undefined, ...UNSTORABLE_NUMBERS])),
      ...orderings(valueArb([1, 2]), ref),
      isNull,
      isUndefined,
    );
  }
  if (type === "boolean") {
    return fc.oneof(
      func("eq", fc.tuple(ref, valueArb([true, false, null, 1, undefined]))),
      func("in", fc.tuple(ref, listArb([true, false, null]))),
      isNull,
      isUndefined,
    );
  }
  return fc.oneof(
    ...orderings(ref, dateArb()),
    ...orderings(dateArb(), ref),
    ...orderings(ref, valueArb([null, undefined])),
    func("eq", fc.tuple(ref, dateArb())),
    func("in", fc.tuple(ref, listArb(DATES))),
    isNull,
    isUndefined,
  );
}

function expressionOfTable(table: TTable): fc.Arbitrary<TExpression> {
  const names = Object.keys(COLUMN_TYPES[table]);
  const integers = names.filter((name) => COLUMN_TYPES[table][name] === "integer");
  const booleans = names.filter((name) => COLUMN_TYPES[table][name] === "boolean");
  const leaves = Object.entries(COLUMN_TYPES[table]).map(([column, type]) => leafFor(column, type));
  const leaf = fc.oneof(
    ...leaves,
    ...booleans.map((name) => refTo([name])),
    func("isNull", fc.tuple(valueArb([null, 1]))),
    func("isUndefined", fc.tuple(valueArb([1, null, undefined]))),
    func("eq", fc.tuple(refTo(names), refTo(names))),
    func("in", fc.tuple(refTo(names), valueArb([1, "x", null]))),
    func("in", fc.tuple(valueArb([1]), listArb([1]))),
    ...orderings(refTo(integers), refTo(names)),
    ...orderings(refTo(names), refTo(names)),
  );
  return fc.oneof(
    leaf,
    func("and", fc.array(leaf, { minLength: 1, maxLength: 2 })),
    func("or", fc.array(leaf, { minLength: 1, maxLength: 2 })),
    func("not", fc.tuple(leaf)),
  );
}

const orderItemOf = (table: TTable): fc.Arbitrary<TOrderItem> =>
  fc.record({
    expression: refTo(Object.keys(COLUMN_TYPES[table])),
    direction: fc.constantFrom("asc" as const, "desc" as const),
    nulls: fc.constantFrom("first" as const, "last" as const),
  });

const cursorOf = (): fc.Arbitrary<NonNullable<TRequest["cursor"]>> =>
  fc.record({
    whereCurrent: fc.oneof(
      func("eq", fc.tuple(refTo(["id"]), valueArb([1, 2]))),
      func("lte", fc.tuple(refTo(["id"]), valueArb([1, 2, 3, ROW_LIMIT]))),
    ),
    whereFrom: func("gt", fc.tuple(refTo(["id"]), valueArb([1, 2, 3, ROW_LIMIT + 2]))),
  });

const requestOf = (table: TTable): fc.Arbitrary<TRequest> =>
  fc.record({
    table: fc.constant(table),
    where: fc.option(expressionOfTable(table), { nil: undefined }),
    orderBy: fc.option(fc.array(orderItemOf(table), { minLength: 1, maxLength: 2 }), { nil: undefined }),
    limit: fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined }),
    offset: fc.option(fc.integer({ min: 0, max: 2 }), { nil: undefined }),
    cursor: fc.option(cursorOf(), { nil: undefined }),
  });

const callArbitrary: fc.Arbitrary<TCall> = fc.oneof(
  ...TABLE_NAMES.map((table) =>
    fc.record({
      isAdmin: fc.boolean(),
      request: requestOf(table),
      bulk: fc.oneof({ weight: 49, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
    }),
  ),
);

// ---- The law that the subset must keep ----

const LAW_SUBSET = "access-subset-rows";
const subExpressions = (expression: TExpression | undefined): Array<TExpression> =>
  expression === undefined
    ? []
    : [expression, ...(expression.type === "func" ? expression.args.flatMap((arg) => subExpressions(arg)) : [])];
const someNode = (request: TRequest, predicate: (node: TExpression) => boolean) =>
  subExpressions(request.where).some(predicate);
const isFunc = (node: TExpression, name: string): node is Extract<TExpression, { type: "func" }> =>
  node.type === "func" && node.name === name;
const listLength = (node: TExpression) =>
  node.type === "func" && node.args[1]?.type === "val" && Array.isArray(node.args[1].value)
    ? node.args[1].value.filter((item) => item !== null && item !== undefined).length
    : -1;
const hasUnderscore = (node: TExpression) =>
  isFunc(node, "ilike") &&
  node.args.some((arg) => arg.type === "val" && typeof arg.value === "string" && arg.value.includes("_"));
const isCountryNullUnderNot = (node: TExpression) => {
  if (!isFunc(node, "not")) return false;
  const [inner] = node.args;
  if (!isFunc(inner, "in")) return false;
  const [column] = inner.args;
  return column.type === "ref" && column.path[0] === "country" && listLength(inner) === 0;
};
const isRefPair = (node: Extract<TExpression, { type: "func" }>) => node.args.every((arg) => arg.type === "ref");
const SUBSET_STATES: Array<[string, (call: TCall) => boolean]> = [
  [
    "a null under not against an empty list",
    ({ request }) => request.table === "client" && someNode(request, isCountryNullUnderNot),
  ],
  ["a pattern with an underscore", ({ request }) => someNode(request, hasUnderscore)],
  [
    "an id window with a limit",
    ({ request }) =>
      request.limit !== undefined && request.orderBy?.some(isIdOrder) === true && request.cursor === undefined,
  ],
  [
    "a window ordered by text",
    ({ request }) =>
      request.limit !== undefined &&
      request.orderBy?.some((item) => typeOf(request.table, item.expression) === "text") === true,
  ],
  [
    "a window ordered by the id and a text",
    ({ request }) =>
      request.limit !== undefined &&
      request.orderBy?.some(isIdOrder) === true &&
      request.orderBy.some((item) => typeOf(request.table, item.expression) === "text"),
  ],
  [
    "a window ordered without the id",
    ({ request }) => request.limit !== undefined && request.orderBy !== undefined && !request.orderBy.some(isIdOrder),
  ],
  [
    "an order by a key that can be null",
    ({ request }) => request.orderBy?.some((item) => isNullableKey(request.table, item)) === true,
  ],
  [
    "an integer ordered against text",
    ({ request }) =>
      someNode(request, (node) => isFunc(node, "gt") && node.args[1]?.type === "val" && node.args[1].value === "x"),
  ],
  ["a cursor", ({ request }) => request.cursor !== undefined],
  [
    "a cursor over several rows",
    ({ request }) => request.cursor !== undefined && isFunc(request.cursor.whereCurrent, "lte"),
  ],
  [
    "more keys than the lookup limit",
    ({ request }) => someNode(request, (node) => listLength(node) > LOOKUP_KEY_LIMIT),
  ],
  [
    "a secret column filtered",
    ({ request }) =>
      request.table === "printer" && someNode(request, (node) => node.type === "ref" && node.path[0] === "password"),
  ],
  [
    "a timestamp at microseconds",
    ({ request }) =>
      request.table === "delivery_note" &&
      someNode(request, (node) => node.type === "date" && node.value === MICROSECOND_DATE),
  ],
  ["an accent filter", ({ request }) => someNode(request, (node) => isFunc(node, "accentContains"))],
  ["an unfiltered request", ({ request }) => request.where === undefined],
  ["a plain equality", (call) => isPlainEquality(call)],
  [
    "an admin table asked by a non-admin",
    ({ isAdmin, request }) => !isAdmin && ADMIN_ONLY_TABLES.includes(request.table),
  ],
  ["a filter of two columns", ({ request }) => someNode(request, (node) => isFunc(node, "eq") && isRefPair(node))],
  [
    "a number Postgres cannot store",
    ({ request }) =>
      someNode(
        request,
        (node) => node.type === "val" && UNSTORABLE_NUMBERS.some((each) => Object.is(each, node.value)),
      ),
  ],
  ["a request over the row limit", ({ bulk, request }) => bulk === true && request.where === undefined],
  [
    "a request keeping the row limit",
    ({ bulk, request }) =>
      bulk === true &&
      someNode(
        request,
        (node) => isFunc(node, "lte") && node.args[1]?.type === "val" && node.args[1].value === ROW_LIMIT,
      ),
  ],
];

const subsetCall = (
  table: TTable,
  where: TExpression | undefined,
  extra: Partial<TRequest> = {},
  isAdmin = true,
): TCall => ({
  isAdmin,
  bulk: false,
  request: { table, where, orderBy: undefined, limit: undefined, offset: undefined, cursor: undefined, ...extra },
});
const idOrder: Array<TOrderItem> = [{ expression: { type: "ref", path: ["id"] }, direction: "asc", nulls: "last" }];
const nameOrder: Array<TOrderItem> = [{ expression: { type: "ref", path: ["name"] }, direction: "asc", nulls: "last" }];
const fn = (name: string, ...args: Array<TExpression>): TExpression => ({ type: "func", name, args });
const ref = (...path: Array<string>): TExpression => ({ type: "ref", path });
const val = (value: unknown): TExpression => ({ type: "val", value });

const SUBSET_CONSTRUCTED = [
  {
    name: "a null under not against an empty list",
    enters: ["a null under not against an empty list"],
    build: (): Array<TCall> => [subsetCall("client", fn("not", fn("in", ref("country"), val([]))))],
  },
  {
    name: "a pattern with an underscore against an astral name",
    enters: ["a pattern with an underscore"],
    build: (): Array<TCall> => [subsetCall("client", fn("ilike", ref("name"), val("_x")))],
  },
  {
    name: "an id window with a limit",
    enters: ["an id window with a limit"],
    build: (): Array<TCall> => [subsetCall("client", undefined, { orderBy: idOrder, limit: 2 })],
  },
  {
    name: "a window ordered by text",
    enters: ["a window ordered by text"],
    build: (): Array<TCall> => [subsetCall("client", undefined, { orderBy: nameOrder, limit: 2 })],
  },
  {
    name: "a window ordered by the id and a text",
    enters: ["a window ordered by the id and a text"],
    build: (): Array<TCall> => [subsetCall("client", undefined, { orderBy: [...idOrder, ...nameOrder], limit: 2 })],
  },
  {
    name: "a window ordered without the id",
    enters: ["a window ordered without the id"],
    build: (): Array<TCall> => [
      subsetCall("client", undefined, {
        orderBy: [{ expression: ref("defaultPaymentMethodId"), direction: "asc", nulls: "last" }],
        limit: 1,
      }),
    ],
  },
  {
    name: "a window ascending with nulls first on a payment method",
    enters: ["an order by a key that can be null"],
    build: (): Array<TCall> => [
      subsetCall("client", undefined, {
        orderBy: [{ expression: ref("defaultPaymentMethodId"), direction: "asc", nulls: "first" }, ...idOrder],
        limit: 3,
      }),
    ],
  },
  {
    name: "a window ascending with nulls last on a payment method",
    enters: ["an order by a key that can be null"],
    build: (): Array<TCall> => [
      subsetCall("client", undefined, {
        orderBy: [{ expression: ref("defaultPaymentMethodId"), direction: "asc", nulls: "last" }, ...idOrder],
        limit: 3,
      }),
    ],
  },
  {
    name: "a window descending with nulls last on a deletion date",
    enters: ["an order by a key that can be null"],
    build: (): Array<TCall> => [
      subsetCall("client", undefined, {
        orderBy: [{ expression: ref("deletedAt"), direction: "desc", nulls: "last" }, ...idOrder],
        limit: 3,
      }),
    ],
  },
  {
    name: "a cursor page descending with nulls first on a payment method",
    enters: ["an order by a key that can be null", "a cursor over several rows"],
    build: (): Array<TCall> => [
      subsetCall("client", undefined, {
        orderBy: [{ expression: ref("defaultPaymentMethodId"), direction: "desc", nulls: "first" }, ...idOrder],
        limit: 1,
        cursor: { whereCurrent: fn("lte", ref("id"), val(3)), whereFrom: fn("gt", ref("id"), val(3)) },
      }),
    ],
  },
  {
    name: "an integer ordered against text",
    enters: ["an integer ordered against text"],
    build: (): Array<TCall> => [subsetCall("client", fn("gt", ref("id"), val("x")))],
  },
  {
    name: "a cursor",
    enters: ["a cursor"],
    build: (): Array<TCall> => [
      subsetCall("client", undefined, {
        orderBy: idOrder,
        limit: 1,
        cursor: { whereCurrent: fn("eq", ref("id"), val(1)), whereFrom: fn("gt", ref("id"), val(1)) },
      }),
    ],
  },
  {
    name: "a cursor over several rows",
    enters: ["a cursor over several rows"],
    build: (): Array<TCall> => [
      subsetCall("client", undefined, {
        orderBy: idOrder,
        limit: 1,
        cursor: { whereCurrent: fn("lte", ref("id"), val(3)), whereFrom: fn("gt", ref("id"), val(3)) },
      }),
    ],
  },
  {
    name: "more keys than the lookup limit",
    enters: ["more keys than the lookup limit"],
    build: (): Array<TCall> => [
      subsetCall("client", fn("in", ref("id"), val(LOOKUP_KEYS))),
      subsetCall("client", fn("in", ref("id"), val(KEYS_AT_LIMIT))),
      subsetCall("client", fn("in", ref("id"), val(KEYS_WITH_NULL))),
      subsetCall("client", fn("in", ref("id"), val([1, null]))),
    ],
  },
  {
    name: "a secret column filtered",
    enters: ["a secret column filtered"],
    build: (): Array<TCall> => [subsetCall("printer", fn("eq", ref("password"), val("x")), {}, false)],
  },
  {
    name: "a timestamp at microseconds",
    enters: ["a timestamp at microseconds"],
    build: (): Array<TCall> => [
      subsetCall("delivery_note", fn("gt", ref("deliveryDate"), { type: "date", value: MICROSECOND_DATE })),
    ],
  },
  {
    name: "accent filters",
    enters: ["an accent filter"],
    build: (): Array<TCall> => [
      subsetCall("client", fn("accentContains", ref("name"), val("cafe"))),
      subsetCall("client", fn("not", fn("accentContains", ref("name"), val("CAFÉ")))),
      subsetCall("client", fn("accentContains", ref("name"), val("%"))),
      subsetCall("client", fn("accentContains", ref("name"), val("_"))),
      subsetCall("client", fn("accentContains", ref("name"), val(null))),
      subsetCall("client", fn("not", fn("accentContains", ref("name"), val(undefined)))),
      subsetCall("client", fn("accentContains", ref("name"), val(1))),
      subsetCall("client", fn("accentContains", val("e"), ref("name"))),
      subsetCall("client", fn("accentContains", ref("id"), val("1"))),
      subsetCall("client", fn("accentContains", ref("name"), val("a\u0000"))),
      subsetCall("printer", fn("accentContains", ref("name"), val("σ")), {}, false),
      subsetCall("printer", fn("not", fn("accentContains", ref("name"), val("ς"))), {}, false),
    ],
  },
  {
    name: "a plain equality",
    enters: ["a plain equality"],
    build: (): Array<TCall> => [subsetCall("client", fn("eq", ref("name"), val("x")))],
  },
  {
    name: "an unfiltered request",
    enters: ["an unfiltered request"],
    build: (): Array<TCall> => [subsetCall("client", undefined)],
  },
  {
    name: "an admin table asked by a non-admin",
    enters: ["an admin table asked by a non-admin"],
    build: (): Array<TCall> => [subsetCall("audit_log", undefined, {}, false)],
  },
  {
    name: "a request over the row limit",
    enters: ["a request over the row limit"],
    build: (): Array<TCall> => [{ ...subsetCall("delivery_note", undefined), bulk: true }],
  },
  {
    name: "a request keeping the row limit",
    enters: ["a request keeping the row limit"],
    build: (): Array<TCall> => [{ ...subsetCall("delivery_note", fn("lte", ref("id"), val(ROW_LIMIT))), bulk: true }],
  },
  // Each is a filter the subset refuses or reads as unknown, chosen so that reading it any other way changes the rows
  {
    name: "filters of no plain column and value",
    enters: ["a filter of two columns"],
    build: (): Array<TCall> => [
      subsetCall("client", fn("eq", ref("id"), ref("id"))),
      subsetCall("printer", ref("forTags")),
      subsetCall("client", fn("isUndefined", ref("name"))),
      subsetCall("client", fn("isUndefined", val(undefined))),
      subsetCall("client", fn("not", fn("isUndefined", val(undefined)))),
      subsetCall("client", fn("in", ref("id"), val(1))),
      subsetCall("client", fn("in", val(1), val([1]))),
      subsetCall("client", fn("gt", ref("id"), ref("name"))),
      subsetCall("client", fn("lower", ref("name"))),
      subsetCall("client", fn("gt", ref("name"), val("x"))),
      subsetCall("client", fn("isNull", ref("country"))),
      subsetCall("client", fn("gte", ref("id"), ref("id"))),
    ],
  },
  {
    name: "comparisons with a missing value or a value of another type",
    enters: ["an integer ordered against text"],
    build: (): Array<TCall> => [
      subsetCall("client", fn("eq", ref("name"), val(null))),
      subsetCall("client", fn("gt", ref("id"), val(null))),
      subsetCall("client", fn("lt", ref("id"), val(undefined))),
      subsetCall("client", fn("eq", ref("id"), val("x"))),
      subsetCall("client", fn("in", ref("id"), val(["x"]))),
      subsetCall("client", fn("gt", ref("id"), val("x"))),
      subsetCall("client", fn("ilike", ref("name"), val(null))),
      subsetCall("client", fn("ilike", ref("name"), val("%_x%"))),
      subsetCall("client", fn("ilike", val("%e%"), ref("name"))),
      subsetCall("client", fn("ilike", ref("id"), val("1"))),
      subsetCall("client", fn("ilike", ref("name"), val("İ%"))),
    ],
  },
  {
    name: "values Postgres cannot store",
    enters: ["a number Postgres cannot store"],
    build: (): Array<TCall> => [
      subsetCall("client", fn("eq", ref("id"), val(MIN_INTEGER))),
      subsetCall("client", fn("gt", ref("id"), val(MAX_INTEGER))),
      subsetCall("client", fn("eq", ref("id"), val(1.5))),
      subsetCall("client", fn("eq", ref("id"), val(MAX_INTEGER + 1))),
      subsetCall("client", fn("gt", ref("id"), val(MIN_INTEGER - 1))),
      subsetCall("client", fn("in", ref("id"), val([1, Number.NaN]))),
      subsetCall("client", fn("eq", ref("name"), val("a\u0000"))),
      subsetCall("client", fn("in", ref("name"), val(["\uD800"]))),
      subsetCall(
        "printer",
        undefined,
        { orderBy: [...idOrder, { ...nameOrder[0], expression: ref("password") }] },
        false,
      ),
    ],
  },
  {
    name: "a window and a cursor page over the row limit",
    enters: ["a request over the row limit"],
    build: (): Array<TCall> => [
      { ...subsetCall("delivery_note", undefined), bulk: true },
      { ...subsetCall("delivery_note", undefined, { orderBy: idOrder }), bulk: true },
      {
        ...subsetCall("delivery_note", undefined, {
          orderBy: idOrder,
          cursor: {
            whereCurrent: fn("lte", ref("id"), val(ROW_LIMIT)),
            whereFrom: fn("gt", ref("id"), val(ROW_LIMIT + 2)),
          },
        }),
        bulk: true,
      },
    ],
  },
];

const SUBSET_CALIBRATION = "an id window with a limit";
const PLAIN_EQUALITY_CALIBRATION = "a plain equality";

oracleProperty({
  id: LAW_SUBSET,
  owns: ["src/db/functions/table-subset.ts#loadTableSubset"],
  law: {
    statement:
      "For every subset request, the rows are exactly the visible rows that the collection's own filter keeps, in the " +
      "requested window and order, ties by id, when the order is by the id with integer and timestamp keys, or null when Postgres would not " +
      "return exactly those rows, when there are more than the subset's row limit, or when an `in` has more keys than " +
      "the lookup limit.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T12): the law above. Its reason is written " +
      'in src/db/functions/table-subset.ts: "An extra row is as wrong as a missing one". Decision by Jaime Resano ' +
      "(GitHub Jaime02), 2026-12-15: null is given only where Postgres would not return exactly the rows, or more than the " +
      "row limit, as the doc comment of that file states, so an equality of a visible column with a value of its type is " +
      "never null. Decision by Jaime Resano (GitHub Jaime02), 2026-12-16: null above the lookup limit is kept, as a " +
      "performance limit, because PowerSync brings those rows. Decision by Jaime Resano (GitHub Jaime02), 2026-12-21: a " +
      "window comes in the requested order, ties by id, so that a cursor page never repeats or skips a row.",
    limits:
      "Histories of up to twelve requests on a fixed world of four clients, two delivery notes, two printers and one audit " +
      "entry. A call marked bulk first adds 20,000 delivery notes, the only way the row limit of 20,000 is reached. An " +
      "unfiltered request and an equality of a visible column with a value of its " +
      "type must not be null. A null for other filters is accepted when this model does not independently establish " +
      "that Postgres can return the exact rows. A text order gets every visible row, as the code documents. The flag " +
      "comes from the driver. The secret columns are the ones the sync config keeps back. A table name the app does not " +
      "have is not in the law: loadTableSubset throws for it before any filter, and the decision of 2026-12-16 leaves " +
      "that error out, so its guard in table-subset.ts stays open with that reason.",
  },
  histories: {
    arbitrary: fc.array(callArbitrary, { maxLength: 12 }),
    states: SUBSET_STATES.map(([name]) => name),
    runs: 30,
    bases: 1,
    fixedSeeds: [20261214],
    constructed: SUBSET_CONSTRUCTED.map(({ name, enters, build }) => ({ name, enters, build })),
  },
  model: (calls: Array<TCall>, trace: ReadonlyArray<Observation>) =>
    calls.map((call, index) => expectedSubset(call, (trace[index].value as TSubsetObservation).rows)),
  reached: (calls: Array<TCall>) => SUBSET_STATES.filter(([, entered]) => calls.some(entered)).map(([name]) => name),
  driver: async (calls: Array<TCall>, observe: (checkpoint: string, value: unknown) => void) => {
    await createSubsetWorld();
    let bulked = false;
    for (const [index, call] of calls.entries()) {
      if (call.bulk === true && !bulked) {
        await addBulkRows();
        bulked = true;
      }
      const rows = await readRows(call.request.table);
      const { result, failure } = await observeSubset(call);
      observe(`request ${index + 1}`, { rows, result, failure } satisfies TSubsetObservation);
    }
  },
  check: (calls: Array<TCall>, observations: ReadonlyArray<Observation>, expected: Array<TSubsetExpectation>) => {
    for (const [index, { checkpoint, value }] of observations.entries()) {
      const observed = value as TSubsetObservation;
      if (observed.failure !== null) {
        return violation(checkpoint, `the subset request failed: ${observed.failure}`, LAW_SUBSET);
      }
      if (observed.result === null) {
        if (expected[index].nullAllowed) continue;
        return violation(checkpoint, "the subset gave null for a request this model predicts is exact", LAW_SUBSET);
      }
      if (expected[index].nullRequired) {
        return violation(
          checkpoint,
          "the subset gave rows for a request over the row limit or the lookup limit, which need null",
          LAW_SUBSET,
        );
      }
      const verdict = differs(
        checkpoint,
        LAW_SUBSET,
        expected[index].ordered ? observed.result : byId(observed.result),
        expected[index].ordered ? expected[index].rows : byId(expected[index].rows),
        expected[index].ordered
          ? "the rows differ from the rows the collection's filter keeps, or are not in the requested order"
          : "the rows differ from the rows the collection's filter keeps",
      );
      if (verdict !== undefined) return verdict;
    }
    return pass;
  },
  calibrations: [
    {
      name: "every row of the table, whatever the filter keeps",
      law: LAW_SUBSET,
      history: { constructed: SUBSET_CALIBRATION },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => {
          const observed = value as TSubsetObservation;
          return { checkpoint, value: { ...observed, result: observed.rows } };
        }),
    },
    {
      name: "null for a plain equality",
      law: LAW_SUBSET,
      history: { constructed: PLAIN_EQUALITY_CALIBRATION },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => ({ checkpoint, value: { ...(value as object), result: null } })),
    },
    {
      name: "null for an unfiltered request",
      law: LAW_SUBSET,
      history: { constructed: SUBSET_CALIBRATION },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => ({ checkpoint, value: { ...(value as object), result: null } })),
    },
    {
      name: "rows for a request over the row limit",
      law: LAW_SUBSET,
      history: { constructed: "a request over the row limit" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => {
          const observed = value as TSubsetObservation;
          return { checkpoint, value: { ...observed, result: observed.rows } };
        }),
    },
    {
      name: "rows in the reverse order",
      law: LAW_SUBSET,
      history: { constructed: "a cursor over several rows" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => {
          const observed = value as TSubsetObservation;
          return { checkpoint, value: { ...observed, result: [...(observed.result ?? [])].reverse() } };
        }),
    },
    {
      name: "the nulls of a key at the other end of the order",
      law: LAW_SUBSET,
      history: { constructed: "a window ascending with nulls first on a payment method" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => {
          const observed = value as TSubsetObservation;
          const rows = observed.result ?? [];
          const isNull = (row: TPlainRow) => row.defaultPaymentMethodId === null;
          return {
            checkpoint,
            value: { ...observed, result: [...rows.filter((row) => !isNull(row)), ...rows.filter(isNull)] },
          };
        }),
    },
    {
      name: "null for a request keeping exactly the row limit",
      law: LAW_SUBSET,
      history: { constructed: "a request keeping the row limit" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => ({ checkpoint, value: { ...(value as object), result: null } })),
    },
  ],
});

// ---- The law that the subset and the sync stream keep the same from a non-admin ----

const LAW_SYNC = "access-sync-keeps-back";

interface TStreamPlan {
  table: string;
  query: string;
}

async function seedOneRow(table: string) {
  const columns = (
    await db.execute<{ column_name: string; data_type: string }>(
      sql`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table}
      AND is_nullable = 'NO' AND column_default IS NULL AND is_identity = 'NO' ORDER BY ordinal_position`,
    )
  ).rows;
  const placeholder = (type: string, index: number) => {
    if (["integer", "bigint", "smallint", "numeric"].includes(type)) return String(index + 1);
    if (type === "boolean") return "false";
    if (type.startsWith("timestamp")) return "'2026-01-01T00:00:00Z'";
    if (type === "date") return "'2026-01-01'";
    return "'x'";
  };
  // A line has either a part reference or a description, so the one that is left out is given
  const extra = table === "sell_order_line" ? { names: [`"description"`], values: [`'x'`] } : { names: [], values: [] };
  const names = [...columns.map(({ column_name }) => `"${column_name}"`), ...extra.names];
  const values = [...columns.map(({ data_type }, index) => placeholder(data_type, index)), ...extra.values];
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL session_replication_role = replica`);
    await tx.execute(sql.raw(`INSERT INTO "${table}" (${names.join(", ")}) VALUES (${values.join(", ")})`));
  });
}

async function columnNames(table: string): Promise<Array<string>> {
  return (
    await db.execute<{ column_name: string }>(
      sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table}`,
    )
  ).rows.map(({ column_name }) => column_name);
}

oracleProperty({
  id: LAW_SYNC,
  owns: [
    "src/db/functions/table-subset.ts#ADMIN_ONLY_TABLES",
    "src/db/functions/table-subset.ts#PUBLIC_COLUMNS",
    "src/db/schema.ts#PUBLIC_PRINTER_COLUMNS",
  ],
  law: {
    statement:
      "For every non-admin, neither Postgres nor the sync config hands over what the other keeps back: the columns and " +
      "rows the subset returns for a table are those its sync stream selects, and an admin-only stream gives no rows.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T12): the law above. The sync config's " +
      'comments in docker/powersync/sync-config.yaml: "Only the token of an admin session gets rows" and "Every column ' +
      'but the password".',
    limits:
      "One placeholder row per table, so the check sees the columns and not the values. The stream's SQL is read as text " +
      "and the PowerSync service is not run. A table keyed by other columns has no id column, so the id its stream derives " +
      "is not compared; every other id is.",
  },
  histories: {
    enumerated: [...STREAMS].map(([table, query]) => ({ table, query })),
  },
  label: (plan: TStreamPlan) => plan.table,
  model: (plan: TStreamPlan, trace: ReadonlyArray<Observation>) => {
    const { columns } = trace[0].value as { columns: Array<string> };
    const gated = ROLE_GATE.test(plan.query);
    return {
      keys: gated
        ? []
        : handedOver(plan.query, columns)
            .filter((name) => name !== DERIVED_KEY || columns.includes(DERIVED_KEY))
            .sort(),
    };
  },
  driver: async (plan: TStreamPlan, observe: (checkpoint: string, value: unknown) => void) => {
    await resetDatabase();
    await seedOneRow(plan.table);
    const columns = await columnNames(plan.table);
    const result = await loadTableSubset({ table: plan.table }, false);
    const keys = result === null || result.length === 0 ? [] : Object.keys(result[0]).sort();
    observe("the subset for a non-admin", { columns, keys });
  },
  check: (_plan: TStreamPlan, observations: ReadonlyArray<Observation>, expected: { keys: Array<string> }) => {
    const { checkpoint, value } = observations[0];
    const observed = (value as { keys: Array<string> }).keys;
    const leaked = observed.filter((name) => !expected.keys.includes(name));
    if (leaked.length > 0) {
      return violation(
        checkpoint,
        `the subset hands over ${leaked.join(", ")}, which the sync stream keeps back`,
        LAW_SYNC,
      );
    }
    const withheld = expected.keys.filter((name) => !observed.includes(name));
    if (withheld.length > 0) {
      return violation(
        checkpoint,
        `the subset keeps back ${withheld.join(", ")}, which the sync stream hands over`,
        LAW_SYNC,
      );
    }
    return pass;
  },
  calibrations: [
    {
      name: "the password handed to a non-admin",
      law: LAW_SYNC,
      difference: "hands over password",
      history: { enumerated: "printer" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => ({
          checkpoint,
          value: {
            ...(value as { columns: Array<string>; keys: Array<string> }),
            keys: [...(value as { keys: Array<string> }).keys, "password"],
          },
        })),
    },
  ],
});

// ---- The mutations that adminProcedure builds, which a non-admin is refused ----

const LAW_ADMIN = "access-admin-only-mutations";
const REFUSAL_CODE = "FORBIDDEN";
type TProcedureBuilder = { _def: { type: string; middlewares: Array<unknown> } };
const adminGate = (adminProcedure as unknown as TProcedureBuilder)._def.middlewares.at(-1);
const procedures = (appRouter as unknown as { _def: { procedures: Record<string, TProcedureBuilder> } })._def
  .procedures;
const ADMIN_MUTATIONS = Object.entries(procedures)
  .filter(([, procedure]) => procedure._def.type === "mutation" && procedure._def.middlewares.includes(adminGate))
  .map(([path]) => path);
const UI_INPUTS: Record<string, unknown> = {
  "deliveryNoteLine.create": {
    deliveryNoteId: 1,
    description: "new",
    quantity: 2,
    unitPrice: "1.00",
    partReferenceId: null,
  },
  "deliveryNoteLine.updatePrice": { id: 1, unitPrice: "2.50" },
  "deliveryNoteLine.delete": { id: 1 },
  "deliveryNote.delete": { id: 1 },
};
// A line is added by anyone, and refused inside the procedure when it carries a price
const adminCalls: Array<TProcedureCall> = [...ADMIN_MUTATIONS, "deliveryNoteLine.create"].map((path) => ({
  path,
  input: UI_INPUTS[path] ?? {},
}));

const MUTATION_STATES: Array<[string, (call: TProcedureCall) => boolean]> = [
  ["a line added with a price", ({ path }) => path === "deliveryNoteLine.create"],
  ["a line's price changed", ({ path }) => path === "deliveryNoteLine.updatePrice"],
  ["a line deleted", ({ path }) => path === "deliveryNoteLine.delete"],
  ["a delivery note deleted", ({ path }) => path === "deliveryNote.delete"],
];

async function createMutationWorld() {
  await resetDatabase();
  await db.insert(schema.dbTableConfiguration).values({
    legalName: "Legal",
    vatPercentage: 21,
    taxId: "T",
    address: "A",
    city: "C",
    postalCode: "1",
  });
  await db.insert(schema.dbTableClient).values({
    address: "a",
    city: "c",
    postalCode: "1",
    taxId: "t",
    name: "n",
    legalName: "n",
  });
  await db.insert(schema.dbTableDeliveryNote).values([
    { clientId: 1, createdAt: new Date(DATES[1]), deliveryDate: new Date(DATES[1]) },
    { clientId: 1, createdAt: new Date(DATES[2]), deliveryDate: new Date(DATES[2]) },
  ]);
  await db.insert(schema.dbTableDeliveryNoteLine).values([
    { deliveryNoteId: 1, description: "line", quantity: 3, vatPercentage: 21 },
    { deliveryNoteId: 2, description: "other", quantity: 2, vatPercentage: 21 },
  ]);
}

async function snapshot(): Promise<string> {
  const tables = (
    await db.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'audit_log'`,
    )
  ).rows;
  const contents = await Promise.all(
    tables.map(async ({ table_name }) => {
      const { rows } = await db.execute<{ row: string }>(
        sql.raw(`SELECT row_to_json(t)::text AS row FROM "${table_name}" t`),
      );
      return `${table_name}: ${rows
        .map(({ row }) => row)
        .sort()
        .join(" | ")}`;
    }),
  );
  return contents.sort().join("\n");
}

async function sendProcedure({ path, input }: TProcedureCall) {
  const [namespace, name] = path.split(".");
  const caller = getCaller(false) as unknown as Record<string, Record<string, (input: unknown) => Promise<unknown>>>;
  await caller[namespace][name](input);
}

oracleProperty({
  id: LAW_ADMIN,
  owns: ["src/trpc/index.ts#adminProcedure"],
  law: {
    statement:
      "For every mutation the UI shows only to the Administrador, a non-admin call is refused and writes nothing, on " +
      "every table but the audit log.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-13 (oracles-plan.md, T12): the law above. The message " +
      "ADMIN_ONLY_MESSAGE in src/messages/common.ts is the refusal the UI explains.",
    limits:
      "The mutations are every one that adminProcedure builds, read from the router when the file loads, which is wider " +
      "than the set the UI shows, and deliveryNoteLine.create with a price, which refuses inside. The four the UI shows " +
      "with a line or a delivery note get a valid input, the others an empty one, and the check reads the refusal's code and message, so a refusal for " +
      "another reason is reported. Mutations built on the plain procedure are not judged, such as deliveryNote.update, " +
      "which changes the Transporte of an Albarán for a non-admin. The audit entry a refusal writes is not compared.",
  },
  histories: {
    enumerated: adminCalls,
    states: MUTATION_STATES.map(([name]) => name),
  },
  label: (call: TProcedureCall) => call.path,
  reached: (call: TProcedureCall) => MUTATION_STATES.filter(([, entered]) => entered(call)).map(([name]) => name),
  driver: async (call: TProcedureCall, observe: (checkpoint: string, value: unknown) => void) => {
    await createMutationWorld();
    const before = await snapshot();
    let refusal: { code: string | null; message: string | null } = { code: null, message: null };
    try {
      await sendProcedure(call);
    } catch (error) {
      refusal =
        error instanceof TRPCError
          ? { code: error.code, message: error.message }
          : { code: null, message: String(error) };
    }
    observe("the call", { ...refusal, unchanged: before === (await snapshot()) });
  },
  model: (call: TProcedureCall) => ({
    code: REFUSAL_CODE,
    message: call.path === "deliveryNoteLine.create" ? DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE : ADMIN_ONLY_MESSAGE,
    unchanged: true,
  }),
  check: (_call: TProcedureCall, observations: ReadonlyArray<Observation>, expected: object) => {
    const { checkpoint, value } = observations[0];
    return (
      differs(
        checkpoint,
        LAW_ADMIN,
        value,
        expected,
        "a non-admin call was accepted, refused for another reason, or wrote",
      ) ?? pass
    );
  },
  calibrations: [
    {
      name: "a non-admin call that is accepted",
      law: LAW_ADMIN,
      history: { enumerated: "deliveryNoteLine.create" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => ({
          checkpoint,
          value: { ...(value as object), code: null, message: null },
        })),
    },
    {
      name: "a non-admin call refused for another reason",
      law: LAW_ADMIN,
      history: { enumerated: "deliveryNoteLine.create" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => ({
          checkpoint,
          value: { ...(value as object), code: "BAD_REQUEST" },
        })),
    },
    {
      name: "a refused non-admin call that wrote",
      law: LAW_ADMIN,
      history: { enumerated: "deliveryNoteLine.create" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map(({ checkpoint, value }) => ({
          checkpoint,
          value: { ...(value as object), unchanged: false },
        })),
    },
  ],
});

// ---- A database that fails a subset request ----

const LAW_DATABASE_ERROR = "access-database-error-thrown";

oracleProperty({
  id: LAW_DATABASE_ERROR,
  owns: ["src/db/functions/table-subset.ts#loadTableSubset"],
  law: {
    statement: "For every subset request that the database fails, the error is thrown, never answered as null.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-24: this law.",
    limits: "One failure, a table that is not in the database, on an unfiltered request.",
  },
  histories: ["client"],
  model: () => "thrown",
  driver: async (table: string, observe: (checkpoint: string, value: unknown) => void) => {
    await resetDatabase();
    await db.execute(sql`ALTER TABLE ${sql.identifier(table)} RENAME TO gone`);
    let outcome: string;
    try {
      outcome = (await loadTableSubset({ table }, true)) === null ? "null" : "rows";
    } catch {
      outcome = "thrown";
    } finally {
      await db.execute(sql`ALTER TABLE gone RENAME TO ${sql.identifier(table)}`);
    }
    observe("the subset of a failing database", outcome);
  },
  check: (_table: string, [{ checkpoint, value }]: ReadonlyArray<Observation>, expected: string) =>
    differs(checkpoint, LAW_DATABASE_ERROR, value, expected, "the database error was not thrown") ?? pass,
  calibrations: [
    {
      name: "a failure answered as null",
      law: LAW_DATABASE_ERROR,
      history: { enumerated: 0 },
      corrupt: (trace: ReadonlyArray<Observation>) => [{ ...trace[0], value: "null" }],
    },
  ],
});
