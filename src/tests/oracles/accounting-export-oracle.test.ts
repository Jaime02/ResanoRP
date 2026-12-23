/*
This oracle owns the promise of the file exported to Prisma, the accounting program: fixed-width records that hold each
Factura's amounts and text. It is checked on the bytes of `encodeAccountingExportCsv(getAccountingExportCsv(facturas))`,
parsed back into records, and owns src/files/accounting-export.ts.

```ts
getAccountingExportCsv([factura]) // → a record of one kind has one width, whatever the Cliente's text
                                  // → debits = credits = the total; one VAT record per rate, with its base and VAT
                                  // → every date is the Europe/Madrid day of the Factura's creation or due date
hasAmountTooLarge(factura) // → true exactly when an amount is larger than its field holds
encodeAccountingExportCsv(getAccountingExportCsv([factura])) // → ISO-8859-1, "?" for each character it can not hold,
                                                              // widths unchanged
```

A Cliente called "UNO 😀" is 6 UTF-16 units and 5 characters. Padding by units and then writing one "?" for the emoji
gives a record one byte short, and every field after the name moves.

Two things make the behaviour. A field is found by its position, so its width is the contract: 10 digits for an
amount, a fixed number of characters for a text. And the file has one byte per character, while the text it is made of
is Unicode.

Record widths: for every Factura, every record of one kind has the same width whatever the Cliente's text, but for two
fields the old program's export wrote longer (decided by Jaime Resano (GitHub Jaime02), 2026-12-14): the income line of a
long name, which holds up to 38 characters of "PRES SERV " and the name, and a postal code, written in full: "every field
is fixed width" (src/files/accounting-export.ts). The widths are those of the file the old program exported
(src/tests/e2e/invoice-accounting.test.ts). Balance: for every Factura, debits equal credits and are its total, and
each rate has one VAT record with its base and VAT. Amounts: for every amount the guard accepts, every amount field
holds it in full: "A longer amount would shift every field after it". The journal entry credits the output VAT "once
for each rate, also one that charges none, the income once for the whole taxable base", and debits the Cliente "with the total"
(the e2e test). ISO-8859-1: for every text, the characters the file can not hold are replaced "instead of being written
as other characters", keeping the widths; a quote, which would end its field, is written as an apostrophe, and a line
break, which would end its record, as a space (decided by Jaime Resano (GitHub Jaime02), 2026-12-14). A rate that
charges no VAT is filed under 2100, as the old program did (decided by Jaime Resano (GitHub Jaime02), 2026-12-22). Laws
approved by Jaime Resano (GitHub Jaime02), 2026-12-13. A break gives Prisma a record it reads wrong. Dates: for every
date in the export, it is the Europe/Madrid day of the Factura's creation or due date. Guard: for every Factura, the
guard refuses it exactly when one of its amounts is larger than a field holds, so the largest amount is accepted and one
cent more is refused. Content (decided by Jaime Resano (GitHub Jaime02), 2026-12-21): for every
Factura, its records come in this order: the debit of the Cliente's account with the concept "N/FACTURA" and its number,
one VAT record per rate with the ledger constant, the receipt with its due date when it has one, one credit of the
output VAT account per rate, also one that charges none, and the credit of the income account, each dated with the day of its
creation.

The model is a table of field widths and, for the other laws, the amounts and texts read straight from the Factura.
The driver exports the history's Facturas in one file, as the app does, and also records the guard's answer. The check
reads the file as ISO-8859-1 and splits it into records and fields.

Limits: the sign of a negative amount is one more character, as in the old program's file, and the widths are judged
without it. Which of its two dates a date field holds is judged only by the content law, with digits for the accounts. The
order of Facturas is judged by invoice-lifecycle-oracle.
VAT rates are those the app accepts, up to `MAX_VAT_PERCENTAGE`. A decomposed accent is composed before the characters the file can not hold are replaced. Lone surrogates are not generated.
*/
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import fc from "fast-check";

import { encodeAccountingExportCsv, getAccountingExportCsv, hasAmountTooLarge } from "@/files/accounting-export";
import type { TAccountingExportInvoice } from "@/files/accounting-export";
import { MAX_VAT_PERCENTAGE } from "@/schemas";

// Dates are kept as instants, so that a history is plain data
type TFactura = Omit<TAccountingExportInvoice, "createdAt" | "dueDate" | "vatBreakdown"> & {
  createdAt: number;
  dueDate: number;
  // Cents as numbers, which hold every amount generated here exactly
  vatBreakdown: Array<{ vatPercentage: number; taxableBaseInCents: number; vatInCents: number }>;
};
type TVat = TFactura["vatBreakdown"][number];
type TClient = TFactura["client"];

interface THistory {
  facturas: Array<TFactura>;
}

interface TExport {
  // The file as Prisma reads it, one character for each byte
  file: string;
  tooLarge: Array<boolean>;
  // What production threw, which no law allows
  error?: string;
}

const WIDTHS_LAW = "record widths";
const BALANCE_LAW = "balance";
const AMOUNTS_LAW = "amounts in full";
const LATIN1_LAW = "ISO-8859-1";
const DATES_LAW = "dates";
const GUARD_LAW = "guard";

// The 10 digits of an amount field, and the largest amount that fits them
const AMOUNT_DIGITS = 10;
const MAX = 9_999_999_999;

// The model of the record widths: each field of the three kinds as the old program wrote it, quotes included
const WIDTHS: Record<string, Array<number>> = {
  '"1"': [3, 6, 11, 37, 17, 3, AMOUNT_DIGITS, 32, 17, 37, 7, 36],
  '"2"': [3, 6, 11, 32, 17, 4, 4, ...Array<number>(4).fill(AMOUNT_DIGITS), 17, 3, 3],
  '"3"': [3, 6, 6, 11, AMOUNT_DIGITS, 17, 3, 17],
};
const AMOUNT_FIELDS: Record<string, Array<number>> = { '"1"': [6], '"2"': [7, 8, 9, 10], '"3"': [4] };
const INVOICE_NUMBER_FIELD: Record<string, number> = { '"1"': 4, '"2"': 11, '"3"': 5 };

// The name of a journal line. The income line is the credit that is not under the output VAT account
const NAME_FIELD = 7;
const isIncomeLine = (kind: string, fields: Array<string>) =>
  kind === '"1"' && fields[5] === '"H"' && !fields[2].startsWith('"477');

// The model of the fields that grow with a Cliente's text, quotes included. A postal code is written in full. The income
// line's name is "PRES SERV " and the name as the other lines hold it, in 30 characters that grow up to 38
const POSTAL_CODE_FIELD = 10;
const getCharacters = (value: string) => Array.from(value.normalize("NFC").replace(/\r\n|\r|\n/g, " "));
const withWidth = (widths: Array<number>, field: number, width: number) =>
  widths.map((other, index) => (index === field ? width : other));

function getWidths({ legalName, postalCode }: TClient): Record<string, Array<number>> {
  const name = getCharacters(legalName).slice(0, 30).join("").trimEnd();
  const incomeNameWidth = Math.min(38, Math.max(30, "PRES SERV ".length + getCharacters(name).length)) + 2;
  const journal = withWidth(WIDTHS['"1"'], POSTAL_CODE_FIELD, Math.max(5, getCharacters(postalCode).length) + 2);
  return { ...WIDTHS, '"1"': journal, income: withWidth(journal, NAME_FIELD, incomeNameWidth) };
}

// A field is quoted text, which may hold commas but no quote, or unquoted characters
const FIELD = /("[^"]*"|[^",]*)(,|$)/y;

function parseFields(line: string): Array<string> | null {
  const fields: Array<string> = [];
  FIELD.lastIndex = 0;
  for (;;) {
    const match = FIELD.exec(line);
    if (match === null) return null;
    fields.push(match[1]);
    if (match[2] === "") return fields;
  }
}

interface TRecord {
  kind: string;
  fields: Array<string>;
  facturaId: number;
}

// The records of a file, or what stops a reader: every record ends in CR LF and holds no other line break
function parseFile(file: string): Array<TRecord> | string {
  if (!file.endsWith("\r\n")) return "the file does not end its last record with CR LF";
  const records: Array<TRecord> = [];
  for (const line of file.slice(0, -2).split("\r\n")) {
    if (/[\r\n]/.test(line)) return `a record holds a line break: ${JSON.stringify(line)}`;
    const fields = parseFields(line);
    if (fields === null || !(fields[0] in WIDTHS)) return `not a record: ${JSON.stringify(line)}`;
    const number = fields[INVOICE_NUMBER_FIELD[fields[0]]] ?? "";
    records.push({ kind: fields[0], fields, facturaId: Number(number.slice(1, -1)) });
  }
  return records;
}

const getExport = (observations: ReadonlyArray<Observation>) => observations[0].value as TExport;

// Parses the file and hands each Factura its records, in the file's order
function checkFacturas(
  law: string,
  history: THistory,
  observations: ReadonlyArray<Observation>,
  judge: (factura: TFactura, records: Array<TRecord>, tooLarge: boolean) => Verdict | undefined,
): Verdict {
  const { file, tooLarge, error } = getExport(observations);
  if (error !== undefined) return violation("the export", `the export threw: ${error}`, law);
  const records = parseFile(file);
  if (typeof records === "string") return violation("the file", records, law);
  const stray = records.find((record) => !history.facturas.some((factura) => factura.id === record.facturaId));
  if (stray) return violation("the file", `a record of no Factura: ${stray.fields.join(",")}`, law);
  for (const [index, factura] of history.facturas.entries()) {
    const verdict = judge(
      factura,
      records.filter((record) => record.facturaId === factura.id),
      tooLarge[index],
    );
    if (verdict) return verdict;
  }
  return pass;
}

const driver = ({ facturas }: THistory, observe: (checkpoint: string, value: TExport) => void) => {
  const invoices = facturas.map((factura) => ({
    ...factura,
    createdAt: new Date(factura.createdAt),
    dueDate: new Date(factura.dueDate),
    vatBreakdown: factura.vatBreakdown.map((item) => ({
      vatPercentage: item.vatPercentage,
      taxableBaseInCents: BigInt(item.taxableBaseInCents),
      vatInCents: BigInt(item.vatInCents),
    })),
  }));
  try {
    observe("export", {
      file: encodeAccountingExportCsv(getAccountingExportCsv(invoices)).toString("latin1"),
      tooLarge: invoices.map(hasAmountTooLarge),
    });
  } catch (error) {
    observe("export", { file: "", tooLarge: [], error: String(error) });
  }
};

// The grammar. Text is any sequence of code points, weighted towards the ones that matter to a fixed-width quoted file
const NOTABLE = ["A", "z", " ", '"', "'", ",", "ñ", "Ç", "º", "ÿ", "Ā", "€", "Ⅳ", "́", "😀", "\r", "\n", "\t"];
const textArbitrary = (maxLength: number) =>
  fc.oneof(
    fc.string({ unit: fc.constantFrom(...NOTABLE), maxLength, size: "max" }),
    fc.string({ unit: "binary", maxLength, size: "max" }),
    fc.string({ unit: "grapheme-ascii", maxLength, size: "max" }),
  );
const anyText = textArbitrary(50);
const plainText = fc.string({ unit: "grapheme-ascii", maxLength: 20, size: "max" });

const digits = (maxLength: number) =>
  fc.string({ unit: fc.constantFrom(...Array.from("0123456789")), maxLength, size: "max" });

const clientArbitrary = (text: fc.Arbitrary<string>, onlyDigitAccounts: boolean): fc.Arbitrary<TClient> =>
  fc.record({
    accountingAccountId: onlyDigitAccounts ? digits(9) : fc.oneof(digits(9), text),
    legalName: text,
    taxId: text,
    address: text,
    postalCode: fc.oneof({ arbitrary: digits(5), weight: 4 }, { arbitrary: text, weight: 1 }),
    city: text,
  });

// Amounts that always fit, and amounts around and beyond what fits
const smallAmount = fc.integer({ min: -100_000, max: 100_000 });
const wideAmount = fc.oneof(
  { arbitrary: smallAmount, weight: 4 },
  { arbitrary: fc.constantFrom(0, MAX, -MAX, MAX + 1, -MAX - 1), weight: 1 },
  { arbitrary: fc.integer({ min: -2 * MAX, max: 2 * MAX }), weight: 1 },
);

// A breakdown has each rate once. VAT is not derived from the base: the type takes any amount
const vatArbitrary = (amount: fc.Arbitrary<number>): fc.Arbitrary<Array<TVat>> =>
  fc.uniqueArray(
    fc.record({
      vatPercentage: fc.oneof(
        fc.constantFrom(0, 4, 10, 21, MAX_VAT_PERCENTAGE),
        fc.integer({ min: 0, max: MAX_VAT_PERCENTAGE }),
      ),
      taxableBaseInCents: amount,
      vatInCents: amount,
    }),
    { selector: (item) => item.vatPercentage, maxLength: 3 },
  );

const instant = fc.integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2099, 11, 31) });

function historyArbitrary(
  text: fc.Arbitrary<string>,
  amount: fc.Arbitrary<number>,
  onlyDigitAccounts = false,
): fc.Arbitrary<THistory> {
  const factura: fc.Arbitrary<TFactura> = fc.record({
    id: fc.oneof(fc.integer({ min: 1, max: 999_999 }), fc.integer({ min: 1_000_000, max: 2_147_483_647 })),
    createdAt: instant,
    dueDate: instant,
    generatesReceipt: fc.boolean(),
    vatBreakdown: vatArbitrary(amount),
    client: clientArbitrary(text, onlyDigitAccounts),
  });
  return fc.record({
    facturas: fc.uniqueArray(factura, { selector: (item) => item.id, minLength: 1, maxLength: 3 }),
  });
}

// The constructed histories: a plain Factura with one thing changed
const PLAIN_CLIENT: TClient = {
  accountingAccountId: "430000123",
  legalName: "EMPRESA, S.L.",
  taxId: "B12345678",
  address: "CALLE 1, NAVE 2",
  postalCode: "00001",
  city: "CIUDAD UNO",
};
const vat = (vatPercentage: number, taxableBaseInCents: number, vatInCents: number): TVat => ({
  vatPercentage,
  taxableBaseInCents,
  vatInCents,
});

const plain = (over: Partial<TFactura> = {}, client: Partial<TClient> = {}): TFactura => ({
  id: 4600,
  // 00:30 in Spain on the first day of 2027, still 2026 in UTC
  createdAt: Date.UTC(2026, 11, 31, 23, 30),
  dueDate: Date.UTC(2027, 0, 25, 12),
  generatesReceipt: true,
  vatBreakdown: [vat(21, 12_000, 2520), vat(0, 300, 0)],
  client: { ...PLAIN_CLIENT, ...client },
  ...over,
});

// Each constructed history is named after the one state it enters. The id changes with the generated base, so the
// five bases do not all repeat one Factura
interface TCase {
  name: string;
  factura: TFactura;
  others?: Array<TFactura>;
}

function historiesOf(arbitrary: fc.Arbitrary<THistory>, cases: Array<TCase>) {
  return {
    arbitrary,
    states: cases.map((item) => item.name),
    runs: 100,
    fixedSeeds: [20261212],
    constructed: cases.map(({ name, factura, others = [] }) => ({
      name,
      enters: [name],
      build: (): THistory => ({ facturas: [factura, ...others] }),
    })),
  };
}

// A state is entered by the history that holds exactly the case's Factura first
const reachedBy = (cases: Array<TCase>) => (history: THistory) => {
  const first = JSON.stringify(history.facturas[0]);
  return new Set(cases.filter((item) => JSON.stringify(item.factura) === first).map((item) => item.name));
};

const textCase = (name: string, client: Partial<TClient>): TCase => ({ name, factura: plain({}, client) });
const vatCase = (name: string, ...vatBreakdown: Array<TVat>): TCase => ({
  name,
  factura: plain({ vatBreakdown }),
});

const LONG = "X".repeat(45);
const widthCases: Array<TCase> = [
  { name: "a plain Factura", factura: plain() },
  textCase("quotes and commas", { legalName: 'A "B", C', address: '",",' }),
  textCase("long texts", {
    accountingAccountId: LONG,
    taxId: LONG,
    address: LONG,
    city: LONG,
  }),
  // The name field of a journal line, and the income line's "PRES SERV " before it
  textCase("a name followed by spaces, cut", { legalName: `ABC${" ".repeat(30)}D` }),
  textCase("characters out of ISO-8859-1 in one unit", { legalName: "€ Ⅳ Ā", city: "José" }),
  {
    name: "a 7 digit id and two Facturas",
    factura: plain({ id: 1_234_567 }),
    others: [plain({ id: 7, generatesReceipt: false })],
  },
  vatCase("no lines"),
  vatCase("negative amounts", vat(21, -12_000, -2520)),
  // The edges where the widths break
  textCase("an emoji in the legal name", { legalName: "UNO 😀" }),
  textCase("a line break in the address", { address: "CALLE\r\nNAVE" }),
  textCase("a legal name of 21 characters", { legalName: "X".repeat(21) }),
  textCase("a postal code of 6 digits", { postalCode: "123456" }),
  vatCase("the highest VAT rate", vat(MAX_VAT_PERCENTAGE, 500, 495)),
];

oracleProperty({
  id: "accounting-export-widths",
  law: {
    statement:
      "For every Factura, every record of one kind has the same width in the file whatever the Cliente's text, but for " +
      "the income line of a long name, whose name field holds up to 38 characters, and a postal code, written in full.",
    authority:
      'src/files/accounting-export.ts: "every field is fixed width", "A longer amount would shift every field after ' +
      "it\"; the widths of the old program's file, src/tests/e2e/invoice-accounting.test.ts. Approved by Jaime " +
      "Resano (GitHub Jaime02), 2026-12-13. The longer fields: decided by Jaime Resano, 2026-12-14.",
    limits: "Judged without the sign of a negative amount. Amounts always fit. Lone surrogates are not generated.",
  },
  owns: ["src/files/accounting-export.ts"],
  histories: historiesOf(historyArbitrary(anyText, smallAmount), widthCases),
  model: (history) => history.facturas.map(({ client }) => getWidths(client)),
  reached: reachedBy(widthCases),
  driver,
  // Each record of the file, field by field
  check: (history, observations, expected) =>
    checkFacturas(WIDTHS_LAW, history, observations, (factura, records) => {
      const widths = expected[history.facturas.indexOf(factura)];
      for (const { kind, fields } of records) {
        const verdict = differs(
          `a "${kind[1]}" record of Factura ${factura.id}`,
          WIDTHS_LAW,
          fields.map((field, index) =>
            AMOUNT_FIELDS[kind].includes(index) ? field.replace(/^-/, "").length : field.length,
          ),
          widths[isIncomeLine(kind, fields) ? "income" : kind],
          `the field widths differ: ${fields.join(",")}`,
        );
        if (verdict) return verdict;
      }
      return records.length === 0
        ? violation(`Factura ${factura.id}`, "the file holds no record of it", WIDTHS_LAW)
        : undefined;
    }),
  calibrations: [
    {
      name: "a name one space short",
      law: WIDTHS_LAW,
      history: { constructed: "a plain Factura" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          const { legalName } = PLAIN_CLIENT;
          return {
            ...observation,
            value: { ...value, file: value.file.replace(`"${legalName.padEnd(30)}"`, `"${legalName.padEnd(29)}"`) },
          };
        }),
    },
    {
      name: "a long postal code cut",
      law: WIDTHS_LAW,
      history: { constructed: "a postal code of 6 digits" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replace('"123456"', '"12345"') } };
        }),
    },
    {
      name: "a long name's income line cut a character short",
      law: WIDTHS_LAW,
      history: { constructed: "a legal name of 21 characters" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          const file = value.file.replace(`PRES SERV ${"X".repeat(21)}`, `PRES SERV ${"X".repeat(20)}`);
          return { ...observation, value: { ...value, file } };
        }),
    },
  ],
});

// The old program filed a rate that charges no VAT under the general one, 21 %
const ledgerRate = ({ vatPercentage }: { vatPercentage: number }) => (vatPercentage || 21) * 100;

// The total a Factura states: what its rates add up to
const getTotal = ({ vatBreakdown }: TFactura) =>
  vatBreakdown.reduce((total, item) => total + item.taxableBaseInCents + item.vatInCents, 0);
const getBase = ({ vatBreakdown }: TFactura) =>
  vatBreakdown.reduce((total, item) => total + item.taxableBaseInCents, 0);

// The model of the balance: the total on each side of the entry, and the rate, base and VAT of each VAT record
const getBalance = (factura: TFactura) => ({
  debit: getTotal(factura),
  credit: getTotal(factura),
  vatRecords: factura.vatBreakdown
    .map((item) => [ledgerRate(item), item.taxableBaseInCents, item.vatInCents])
    .sort(([a, b], [c, d]) => a - c || b - d),
});

// An amount that does not fit is never written, so the balance is read only where every amount fits
const fits = (factura: TFactura) =>
  [
    getTotal(factura),
    getBase(factura),
    ...factura.vatBreakdown.flatMap((item) => [
      item.taxableBaseInCents,
      item.vatInCents,
      item.taxableBaseInCents + item.vatInCents,
    ]),
  ].every((cents) => Math.abs(cents) <= MAX);

const amountCases: Array<TCase> = [1, -1].flatMap((sign) => {
  const name = (text: string) => `${text}${sign < 0 ? ", negative" : ""}`;
  const items = (name_: string, ...rows: Array<[number, number, number]>) =>
    vatCase(name(name_), ...rows.map(([rate, base, tax]) => vat(rate, sign * base, sign * tax + 0)));
  return [
    items("the largest amount", [21, 8_264_462_809, 1_735_537_190]),
    items("one cent above the largest amount", [21, 8_264_462_809, 1_735_537_191]),
    // One amount too large in each, and only that one
    items("only the total base too large", [0, 7_500_000_000, 0], [10, 7_500_000_000, 0], [21, -4_500_000_000, -1e9]),
    items("only the total too large", [21, 6e9, 0], [10, 3e9, 2e9]),
    items("only a rate's base too large", [0, MAX + 1, 0], [21, -100, -21]),
    items("only a rate's VAT too large", [21, -5e9, 12e9]),
    items("only a rate's total too large", [21, 8e9, 3e9], [10, -5e9, -1e9]),
  ];
});

const balanceCases: Array<TCase> = [
  { name: "several rates, one of them 0 %", factura: plain() },
  vatCase("the highest VAT rate", vat(MAX_VAT_PERCENTAGE, 500, 495)),
  vatCase("no lines"),
  vatCase("negative amounts", vat(21, -196_842, -41_337)),
  vatCase("rates that cancel to a zero base", vat(21, 100, 21), vat(10, -100, -10)),
  vatCase("the largest amount", vat(21, 8_264_462_809, 1_735_537_190)),
  {
    name: "two Facturas, without and with a receipt",
    factura: plain({ generatesReceipt: false }),
    others: [plain({ id: 4601 })],
  },
];

oracleProperty({
  id: "accounting-export-balance",
  law: {
    statement:
      "For every Factura, debits equal credits, and each VAT record matches its rate's base and VAT, a rate that " +
      "charges no VAT being written as 2100.",
    authority:
      'src/files/accounting-export.ts: "Every Factura becomes a journal entry ("1" lines), a record of the VAT ledger ' +
      'for each VAT rate ("2")"; src/tests/e2e/invoice-accounting.test.ts: "the Cliente is debited with the total". ' +
      "Approved by Jaime Resano (GitHub Jaime02), 2026-12-13. Decision by Jaime Resano (GitHub Jaime02), 2026-12-22: " +
      "the file has the format and data of the old program's, which wrote 2100 on a VAT record that charges none.",
    limits: "Read only where every amount fits, with printable ASCII text, which the widths law does not restrict.",
  },
  owns: ["src/files/accounting-export.ts"],
  histories: historiesOf(historyArbitrary(plainText, wideAmount), balanceCases),
  model: (history) => history.facturas.map(getBalance),
  reached: reachedBy(balanceCases),
  driver,
  // The sides of each Factura's entry and its VAT records
  check: (history, observations, expected) =>
    checkFacturas(BALANCE_LAW, history, observations, (factura, records) => {
      if (!fits(factura)) return undefined;
      const sumSide = (side: string) =>
        records
          .filter((record) => record.kind === '"1"' && record.fields[5] === side)
          .reduce((total, record) => total + Number(record.fields[6]), 0);
      return differs(
        `Factura ${factura.id}`,
        BALANCE_LAW,
        {
          debit: sumSide('"D"'),
          credit: sumSide('"H"'),
          vatRecords: records
            .filter((record) => record.kind === '"2"')
            .map((record) => [Number(record.fields[5]), Number(record.fields[7]), Number(record.fields[8])])
            .sort(([a, b], [c, d]) => a - c || b - d),
        },
        expected[history.facturas.indexOf(factura)],
        "the entry does not balance on the total, or the VAT records do not state the rates",
      );
    }),
  calibrations: [
    {
      name: "a debit one cent off",
      law: BALANCE_LAW,
      history: { constructed: "several rates, one of them 0 %" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replace('"D",0000014820', '"D",0000014821') } };
        }),
    },
  ],
});

// The model of the amount fields: every one the records of a Factura must state, keyed by where it stands
function getAmounts(factura: TFactura): Array<Array<string | number>> {
  const { vatBreakdown } = factura;
  return sortRows([
    ["1", '"D"', getTotal(factura)],
    ...vatBreakdown.map((item) => ["1", '"H"', item.vatInCents]),
    ["1", '"H"', getBase(factura)],
    ...vatBreakdown.map((item) => [
      "2",
      ledgerRate(item),
      item.taxableBaseInCents,
      item.vatInCents,
      0,
      item.taxableBaseInCents + item.vatInCents,
    ]),
    ...(factura.generatesReceipt ? [["3", getTotal(factura)]] : []),
  ]);
}

function sortRows<T>(rows: Array<T>): Array<T> {
  return rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

const AMOUNT_FIELD = new RegExp(`^-?\\d{${AMOUNT_DIGITS}}$`);

function readAmounts(records: Array<TRecord>): Array<Array<string | number>> {
  return sortRows(
    records.map(({ kind, fields }) => [
      kind[1],
      ...(kind === '"1"' ? [fields[5]] : kind === '"2"' ? [Number(fields[5])] : []),
      ...AMOUNT_FIELDS[kind].map((index) => Number(fields[index])),
    ]),
  );
}

const VAT_LEDGER_LAW = "VAT ledger constant";
const VAT_LEDGER_CONSTANT = "0500";

oracleProperty({
  id: "accounting-export-vat-ledger",
  law: {
    statement: `For every Factura, every VAT record ("2") of the export holds the ledger constant ${VAT_LEDGER_CONSTANT} in its sixth field.`,
    authority:
      'src/files/accounting-export.ts: "const VAT_LEDGER_CONSTANT = "0500"". Approved by Jaime Resano (GitHub Jaime02), ' +
      "2026-12-16: the VAT constant is promised. The flags, concept, accounts and record order are promised by the content law since the decision of 2026-12-21.",
    limits:
      "Only the VAT constant is read. The flags, concept, accounts and the order of records within a Factura are read by " +
      "accounting-export-content. The order of Facturas is checked by invoice-lifecycle-oracle.",
  },
  owns: ["src/files/accounting-export.ts"],
  histories: historiesOf(historyArbitrary(anyText, wideAmount), balanceCases),
  model: (history) => history.facturas.map((factura) => factura.vatBreakdown.map(() => VAT_LEDGER_CONSTANT)),
  reached: reachedBy(balanceCases),
  driver,
  check: (history, observations, expected) =>
    checkFacturas(VAT_LEDGER_LAW, history, observations, (factura, records) =>
      differs(
        `Factura ${factura.id}`,
        VAT_LEDGER_LAW,
        records.filter((record) => record.kind === '"2"').map((record) => record.fields[6]),
        expected[history.facturas.indexOf(factura)],
        "a VAT record does not hold the ledger constant",
      ),
    ),
  calibrations: [
    {
      name: "a VAT record with another ledger constant",
      law: VAT_LEDGER_LAW,
      history: { constructed: "several rates, one of them 0 %" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replace(",0500,", ",0400,") } };
        }),
    },
  ],
});

oracleProperty({
  id: "accounting-export-amounts",
  law: {
    statement: "For every amount the guard accepts, every amount field holds it in full.",
    authority:
      'src/files/accounting-export.ts: "A longer amount would shift every field after it. Each VAT rate is checked on ' +
      'its own", and "when its payment method generates one, the receipt"; src/tests/e2e/invoice-accounting.test.ts: ' +
      '"The output VAT is credited once for each rate, also one that charges none, the income once for the whole taxable base, ' +
      'and the Cliente is debited with the total". Approved by Jaime Resano (GitHub Jaime02), 2026-12-13.',
    limits: "Says nothing of an amount the guard refuses, which accounting-export-guard judges. Printable ASCII text.",
  },
  owns: ["src/files/accounting-export.ts"],
  histories: historiesOf(historyArbitrary(plainText, wideAmount), [...amountCases, ...balanceCases.slice(0, 1)]),
  model: (history) => history.facturas.map(getAmounts),
  reached: reachedBy([...amountCases, ...balanceCases.slice(0, 1)]),
  driver,
  // Each amount field of a Factura the guard accepts: sign and 10 digits, and the Factura's amount
  check: (history, observations, expected) =>
    checkFacturas(AMOUNTS_LAW, history, observations, (factura, records, tooLarge) => {
      if (tooLarge) return undefined;
      const long = records
        .flatMap(({ kind, fields }) => AMOUNT_FIELDS[kind].map((index) => fields[index]))
        .find((field) => !AMOUNT_FIELD.test(field));
      if (long !== undefined) {
        return violation(
          `Factura ${factura.id}`,
          `the guard accepted it and the field "${long}" is not an amount of ${AMOUNT_DIGITS} digits`,
          AMOUNTS_LAW,
        );
      }
      return differs(
        `Factura ${factura.id}`,
        AMOUNTS_LAW,
        readAmounts(records),
        expected[history.facturas.indexOf(factura)],
        "an amount field does not hold the Factura's amount",
      );
    }),
  calibrations: [
    {
      name: "the largest amount cut by a digit",
      law: AMOUNTS_LAW,
      history: { constructed: "the largest amount" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replace(String(MAX), "999999999") } };
        }),
    },
  ],
});

// The Europe/Madrid day of an instant, written as the export writes a date: yyMMdd
const madridDay = (instant: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(instant).slice(2).replaceAll("-", "");

const DATE_FIELDS: Record<string, Array<number>> = { '"1"': [1], '"2"': [1], '"3"': [1, 2] };

const dateCases: Array<TCase> = [
  { name: "a creation after Madrid midnight", factura: plain() },
  { name: "a creation just before Madrid midnight", factura: plain({ createdAt: Date.UTC(2026, 11, 31, 22, 59) }) },
  { name: "a summer creation after Madrid midnight", factura: plain({ createdAt: Date.UTC(2026, 6, 15, 22, 30) }) },
  { name: "a due date after Madrid midnight", factura: plain({ dueDate: Date.UTC(2027, 0, 25, 23, 30) }) },
];

oracleProperty({
  id: "accounting-export-dates",
  law: {
    statement: "For every date in the export, it is the Europe/Madrid day of the Factura's creation or due date.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-15: every date in the export is the Europe/Madrid day of the " +
      "Factura's creation or due date.",
    limits: "Which of the two dates a date field holds is not judged. Printable ASCII text.",
  },
  owns: ["src/files/accounting-export.ts"],
  histories: historiesOf(historyArbitrary(plainText, smallAmount), dateCases),
  model: (history) => history.facturas.map((factura) => [madridDay(factura.createdAt), madridDay(factura.dueDate)]),
  reached: reachedBy(dateCases),
  driver,
  // Each date field of the file, against the two days of its Factura
  check: (history, observations, expected) =>
    checkFacturas(DATES_LAW, history, observations, (factura, records) => {
      const days = expected[history.facturas.indexOf(factura)];
      for (const { kind, fields } of records) {
        for (const index of DATE_FIELDS[kind]) {
          const verdict = differs(
            `a "${kind[1]}" record of Factura ${factura.id}`,
            DATES_LAW,
            days.includes(fields[index]),
            true,
            `the date ${fields[index]} is neither the creation day nor the due day`,
          );
          if (verdict) return verdict;
        }
      }
      return undefined;
    }),
  calibrations: [
    {
      name: "the creation day taken in UTC",
      law: DATES_LAW,
      history: { constructed: "a creation after Madrid midnight" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replace('"1",270101,', '"1",261231,') } };
        }),
    },
  ],
});

oracleProperty({
  id: "accounting-export-guard",
  law: {
    statement: "For every Factura, the guard refuses it exactly when one of its amounts is larger than a field holds.",
    authority:
      'src/files/accounting-export.ts: "A longer amount would shift every field after it"; src/messages/invoice.ts: a ' +
      'Factura is refused for "importes mayores de" the largest amount, which "no caben en el archivo de Prisma".',
    limits: "Amounts up to twice the largest, the range of the histories.",
  },
  owns: ["src/files/accounting-export.ts#hasAmountTooLarge"],
  histories: historiesOf(historyArbitrary(plainText, wideAmount), amountCases),
  model: (history) => history.facturas.map((factura) => !fits(factura)),
  reached: reachedBy(amountCases),
  driver,
  // The guard's answer for each Factura, against whether one of its amounts is too large
  check: (history, observations, expected) => {
    const { tooLarge, error } = getExport(observations);
    if (error !== undefined) return violation("the export", `the export threw: ${error}`, GUARD_LAW);
    for (const [index, factura] of history.facturas.entries()) {
      const verdict = differs(
        `Factura ${factura.id}`,
        GUARD_LAW,
        tooLarge[index],
        expected[index],
        "the guard refuses a Factura exactly when one of its amounts is too large",
      );
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    {
      name: "the largest amount refused",
      law: GUARD_LAW,
      history: { constructed: "the largest amount" },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: { ...(observation.value as TExport), tooLarge: [true] },
        })),
    },
    {
      name: "one cent above the largest amount accepted",
      law: GUARD_LAW,
      history: { constructed: "one cent above the largest amount" },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: { ...(observation.value as TExport), tooLarge: [false] },
        })),
    },
  ],
});

// The model of the text: what a field of the file holds of a Cliente's text. Each character ISO-8859-1 can not hold is
// "?", a quote is an apostrophe, a line break is a space, a letter with its accent apart is the letter with its accent,
// and the field takes as many characters as it has room for
function getFieldText(value: string, width: number): string {
  return Array.from(value.normalize("NFC").replace(/\r\n|\r|\n/g, " "))
    .slice(0, width)
    .map((character) => (character === '"' ? "'" : character.codePointAt(0)! > 0xff ? "?" : character))
    .join("")
    .trimEnd();
}

// The text fields each record of a Factura must hold, keyed by the record they stand in
function getTexts({ client, vatBreakdown, generatesReceipt }: TFactura) {
  const account = getFieldText(client.accountingAccountId, 9);
  const name = getFieldText(client.legalName, 30);
  const taxId = getFieldText(client.taxId, 15);
  const rest = [
    taxId,
    getFieldText(client.address, 35),
    // "the longer ones are not cut"
    getFieldText(client.postalCode, Infinity),
    getFieldText(client.city, 34),
  ];
  return sortRows([
    ["1", account, name, ...rest],
    ...vatBreakdown.map(() => ["2", account, name, taxId]),
    ...(generatesReceipt ? [["3", account]] : []),
    // An output VAT line names the Cliente too, under the VAT account
    ...vatBreakdown.map(() => ["1", name, ...rest]),
    // The income line, under the income account. The old program cut its name at 38
    ["1", getFieldText(`PRES SERV ${client.legalName}`, 38), ...rest],
  ]);
}

const content = (field: string) => field.slice(1, -1).trimEnd();

function readTexts(records: Array<TRecord>) {
  return sortRows(
    records.map(({ kind, fields }) => {
      if (kind === '"2"') return ["2", ...[2, 3, 4].map((index) => content(fields[index]))];
      if (kind === '"3"') return ["3", content(fields[3])];
      // Only the debit line is under the Cliente's account
      const indexes = fields[5] === '"D"' ? [2, 7, 8, 9, 10, 11] : [7, 8, 9, 10, 11];
      return ["1", ...indexes.map((index) => content(fields[index]))];
    }),
  );
}

const textCases: Array<TCase> = [
  { name: "accents of ISO-8859-1", factura: plain({}, { legalName: "PEÑA Ç º ÿ", address: 'C/ "A", Nº 5' }) },
  textCase("accents written apart", { legalName: "Jose\u0301 Pen\u0303a", city: "A\u0301" }),
  textCase("characters out of ISO-8859-1", { legalName: "€ Ⅳ Ā ÿ", city: "José", address: "￿" }),
  textCase("a short text with astral characters", { legalName: "A 😀", city: "\u{10FFFF}" }),
  textCase("long texts", {
    accountingAccountId: "4300000012345",
    legalName: "FABRICA IMAGINARIA DE RECUBRIMIENTOS, S.L.",
    taxId: "B".repeat(20),
    address: "Y".repeat(40),
    postalCode: "1234567",
    city: "Z".repeat(40),
  }),
  textCase("a long name with an astral character", { legalName: `😀${"X".repeat(30)}` }),
  textCase("several astral characters before the cut of the income line", { legalName: `😀😀😀${"X".repeat(30)}` }),
  textCase("line breaks of each kind", { legalName: "UNO\r\nDOS", address: "A\rB\nC" }),
];

oracleProperty({
  id: "accounting-export-latin1",
  law: {
    statement:
      "For every text, the file is ISO-8859-1 with unknown characters replaced and line breaks written as spaces, " +
      "keeping the record widths (those are judged by accounting-export-widths).",
    authority:
      'src/files/accounting-export.ts: "Prisma reads the file as ISO-8859-1, so the characters it cannot hold are ' +
      'replaced instead of being written as other characters", "the longer ones are not cut"; ' +
      'src/tests/e2e/invoice-accounting.test.ts: "the quotes inside a field would end it". Approved by Jaime Resano ' +
      "(GitHub Jaime02), 2026-12-13. A line break is a space: decided by Jaime Resano, 2026-12-14. A letter with its accent apart is written as the letter with its accent: decided by Jaime Resano (GitHub Jaime02), 2026-12-15.",
    limits:
      "Only the composition of a letter with a mark Unicode has a letter for is judged. Lone surrogates are not generated.",
  },
  owns: ["src/files/accounting-export.ts"],
  histories: historiesOf(historyArbitrary(anyText, smallAmount), textCases),
  model: (history) => history.facturas.map(getTexts),
  reached: reachedBy(textCases),
  driver,
  // Every field of the Cliente's text, read from the file
  check: (history, observations, expected) =>
    checkFacturas(LATIN1_LAW, history, observations, (factura, records) =>
      differs(
        `Factura ${factura.id}`,
        LATIN1_LAW,
        readTexts(records),
        expected[history.facturas.indexOf(factura)],
        "a field does not hold the Cliente's text as ISO-8859-1 can",
      ),
    ),
  calibrations: [
    {
      name: "a character written as another",
      law: LATIN1_LAW,
      history: { constructed: "accents of ISO-8859-1" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replaceAll("Ñ", "N") } };
        }),
    },
  ],
});

const CONTENT_LAW = "record content";
const OUTPUT_VAT_ACCOUNT = "4770000";
const CLIENT_ACCOUNT_WIDTH = 9;

const quoted = (value: string, width: number) => `"${value.padEnd(width)}"`;

// What the accounting program reads from each record of a Factura, in the order of the file: the entry debits the
// Cliente, then each rate's VAT record, the receipt, the VAT credit of each rate and the income credit
function getContent(factura: TFactura): Array<Array<string>> {
  const { id, client, vatBreakdown } = factura;
  const number = String(id).padStart(6, "0");
  const clientAccount = quoted(client.accountingAccountId, CLIENT_ACCOUNT_WIDTH);
  // The old program cut the account to 7 digits, so Clientes with 9 digit accounts share their income account
  const incomeAccount = quoted(`705${client.accountingAccountId.slice(3, 7)}`, CLIENT_ACCOUNT_WIDTH);
  const created = madridDay(factura.createdAt);
  const journal = (account: string, side: string) => [
    '"1"',
    created,
    account,
    quoted(`N/FACTURA ${number}`, 35),
    quoted(number, 15),
    `"${side}"`,
  ];
  return [
    journal(clientAccount, "D"),
    ...vatBreakdown.map((item) => [
      '"2"',
      created,
      clientAccount,
      String(ledgerRate(item)).padStart(4, "0"),
      VAT_LEDGER_CONSTANT,
      quoted(number, 15),
      '" "',
      '"R"',
    ]),
    ...(factura.generatesReceipt
      ? [['"3"', created, madridDay(factura.dueDate), clientAccount, quoted(number, 15), '"C"', quoted("", 15)]]
      : []),
    ...vatBreakdown.map(() => journal(quoted(OUTPUT_VAT_ACCOUNT, CLIENT_ACCOUNT_WIDTH), "H")),
    journal(incomeAccount, "H"),
  ];
}

const CONTENT_FIELDS: Record<string, Array<number>> = {
  '"1"': [0, 1, 2, 3, 4, 5],
  '"2"': [0, 1, 2, 5, 6, 11, 12, 13],
  '"3"': [0, 1, 2, 3, 5, 6, 7],
};

const contentCases: Array<TCase> = [
  { name: "a Factura with VAT and a receipt", factura: plain() },
  { name: "a Factura without a receipt", factura: plain({ generatesReceipt: false }) },
  vatCase("a Factura with no VAT charged", vat(0, 300, 0)),
  vatCase("a Factura with no lines"),
  vatCase("two rates that charge VAT", vat(21, 1000, 210), vat(10, 500, 50), vat(4, 100, 4)),
  textCase("a Cliente with a 9 digit account", { accountingAccountId: "430123456" }),
  textCase("a Cliente with a short account", { accountingAccountId: "43" }),
  { name: "a 7 digit number", factura: plain({ id: 1_234_567 }), others: [plain({ id: 12 })] },
];

oracleProperty({
  id: "accounting-export-content",
  law: {
    statement:
      "For every Factura, its records are, in this order, the debit of the Cliente's account with the Factura's " +
      "concept and number, one VAT record per rate with the ledger constant, the receipt with the due date when it has " +
      "one, one credit of the output VAT account per rate, also one that charges none, and the credit of the income account " +
      "(group 705 and the digits 4 to 7 of the Cliente's account), each dated with the Madrid day of its creation.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-21: pin everything the accounting program reads, which " +
      "replaces the decision of 2026-12-16 that left the flags, concept, accounts and record order out. Decision by " +
      "Jaime Resano (GitHub Jaime02), 2026-12-21: the file matches the old program's, which credits the output VAT " +
      "account for every rate, a rate that charges no VAT included, with an amount of 0. " +
      'src/files/accounting-export.ts: "Every Factura becomes a journal entry ("1" lines), a record of the VAT ledger ' +
      'for each VAT rate ("2") and, when its payment method generates one, the receipt with its due date ("3")"; ' +
      'src/tests/e2e/invoice-accounting.test.ts: "the Cliente is debited with the total", "the income once for the ' +
      'whole taxable base".',
    limits:
      "Printable ASCII text and digits for the account. The amounts, the Cliente's texts and the widths are judged by their own " +
      "laws, so they are not read here. The order of Facturas in the file is judged by invoice-lifecycle-oracle.",
  },
  owns: ["src/files/accounting-export.ts"],
  histories: historiesOf(historyArbitrary(plainText, smallAmount, true), contentCases),
  model: (history) => history.facturas.map(getContent),
  reached: reachedBy(contentCases),
  driver,
  check: (history, observations, expected) =>
    checkFacturas(CONTENT_LAW, history, observations, (factura, records) =>
      differs(
        `Factura ${factura.id}`,
        CONTENT_LAW,
        records.map(({ kind, fields }) => CONTENT_FIELDS[kind].map((index) => fields[index])),
        expected[history.facturas.indexOf(factura)],
        "a record does not hold what the accounting program reads, or the records are not in order",
      ),
    ),
  calibrations: [
    {
      name: "a VAT credit on another account",
      law: CONTENT_LAW,
      history: { constructed: "a Factura with VAT and a receipt" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replace('"4770000  "', '"4770001  "') } };
        }),
    },
    {
      name: "the receipt written before the VAT records",
      law: CONTENT_LAW,
      history: { constructed: "a Factura with VAT and a receipt" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          const lines = value.file.split("\r\n");
          const receipt = lines.findIndex((line) => line.startsWith('"3"'));
          const [line] = lines.splice(receipt, 1);
          lines.splice(1, 0, line);
          return { ...observation, value: { ...value, file: lines.join("\r\n") } };
        }),
    },
    {
      name: "a receipt flag of a debit",
      law: CONTENT_LAW,
      history: { constructed: "a Factura with VAT and a receipt" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replace(',"C",', ',"D",') } };
        }),
    },
    {
      name: "another concept",
      law: CONTENT_LAW,
      history: { constructed: "a Factura without a receipt" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replaceAll("N/FACTURA", "S/FACTURA") } };
        }),
    },
    {
      name: "the income on the 9 digit account of the Cliente",
      law: CONTENT_LAW,
      history: { constructed: "a Cliente with a 9 digit account" },
      corrupt: (trace) =>
        trace.map((observation) => {
          const value = observation.value as TExport;
          return { ...observation, value: { ...value, file: value.file.replaceAll('"7051234  "', '"430123456"') } };
        }),
    },
  ],
});
