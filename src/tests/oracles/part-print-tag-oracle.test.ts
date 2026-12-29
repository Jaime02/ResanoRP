import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import type { AnyRouter } from "@trpc/server";
import { getTableName } from "drizzle-orm";
import fc from "fast-check";
/*
This oracle owns what each tag printed by `part.printTag` states, the file it is written to and how a print is refused,
read from the document and path handed to the PDF renderer, and owns the procedure in src/trpc/part.ts.

```ts
part.printTag({ sellOrderLines, tagGroups }) // → one tag per box asked, each with the units typed of each Pedido
part.printTag({ sellOrderLines, tagGroups: [{ partQuantity: 3, tagQuantity: 1, sellOrders: [{ id, quantity: 2 }] }] }) // → refused
part.printTag({ sellOrderLines: [ofRefA, ofRefB], tagGroups }) // → the box of both is headed "REF-A, REF-B"
part.printTag({ deliveryNoteLineId, tagGroups }) // → the tags of an Albarán line, typed by hand or of a Pedido
```

Why is a box not headed by the reference of its first line? One Artículo can have two client references, and staged lines
are grouped by Artículo, so one box can hold units ordered under both.

Each box of staged lines says how many units of each Pedido it holds. Within one Pedido, its lines are a queue, each
giving its quantity in the order sent and the last one never running out, and the boxes take from it one after the other.
Everything a tag states is that of the units in its box.

Box content: for every accepted print, there is one tag per box asked for, and each states the Cliente, the Artículo's
description and tratamiento, the box's units, the names and units of the Pedidos in that box (a Pedido without client
reference is never named), and the earliest requested delivery date among them. Box references: each tag is headed by
every client reference among the units of its box, once each, or by the line's text when there is none. Decisions by
Jaime Resano (GitHub Jaime02), 2026-12-22.

Split: for every accepted print of staged lines, each tag states exactly the units of each Pedido typed for its box;
within one Pedido, its lines give their units in order, which decides the date and reference heading. A print whose split
does not add up to the box's units, or names a Pedido not among the lines, is refused. Decision by Jaime Resano (GitHub
Jaime02), 2026-12-22.

The model lists the units of each box by the line they come from and writes the tag's texts from them. The order of the
texts is that of the tag from top to bottom.

Refusals: for every print that mixes Artículos (two lines without one count as mixed) or Clientes, or names a line that
does not exist, nothing is rendered and the refusal names a fault the print actually has, as NOT_FOUND for what is not
there and BAD_REQUEST for a broken rule. Decision by Jaime Resano (GitHub Jaime02), 2026-12-22 and, for the code,
2026-12-23.

File: every accepted print writes its PDF under the name the screen asks for, built by getPartTagName from the Albarán
line or the first line of the Pedido and the print id. Decision by Jaime Resano (GitHub Jaime02), 2026-12-23.

Log: every accepted print logs one line with the file name, how long the print and its rendering took, the steps of the
printing and who printed it. Declared writes: the tables a print changes are among those its procedure declares. Decisions
by Jaime Resano (GitHub Jaime02), 2026-12-24 and, for the writes, 2026-12-22.

Limits: the layout and sizes are not judged, nor is printing something deleted. An Albarán line is printed for the
Cliente of its Pedido.
*/
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

import type { TProcedureMeta } from "@/trpc";

// The texts of each tag of the last print, and the name of its file
let printed: Array<Array<string>> = [];
let printedFile: string | null = null;
// The renderer takes a moment and records it as a step of the print, so the logged times and steps have something to state
const RENDER_MS = 2;
const RENDER_STEP = { step: "render" };
vi.mock("@/files", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  renderPdf: async ({ document, path }: { document: Array<ReactNode>; path: string }) => {
    printedFile = path.split(/[\\/]/).at(-1)!;
    const until = Date.now() + RENDER_MS;
    while (Date.now() < until);
    const { printTrace } = await import("@/files/printer/common");
    printTrace.getStore()?.push(RENDER_STEP);
    printed = document.map((tag) =>
      renderToStaticMarkup(tag)
        .replace(/<svg.*?<\/svg>/g, "")
        .split(/<[^>]*>/)
        .map((text) => text.trim())
        .filter((text) => text !== ""),
    );
  },
}));

const { db, getCaller, readTables, resetDatabase } = await import("./database");
const { appRouter } = await import("@/trpc/app-router");
const { default: logger } = await import("@/logging/logger");
const { LogMessages } = await import("@/logging/types");
const schema = await import("@/db/schema");
const { formatDate, formatPartUnits } = await import("@/lib/formatters");
// The screen asks for the file by this name
const { getPartTagName, PartTagSource } = await import("@/lib/part-tag");
const { CLIENT_LABEL, COATING_LABEL, PART_LABEL, QUANTITY_LABEL, TOTAL_LABEL } = await import("@/messages/common");
const { DELIVERY_LABEL, SELL_ORDER_LABEL } = await import("@/messages/sell-order");
const {
  TAG_DELIVERY_NOTE_LINE_NOT_FOUND_MESSAGE,
  TAG_MIXED_CLIENTS_ERROR_MESSAGE,
  TAG_MIXED_PARTS_ERROR_MESSAGE,
  TAG_SELL_ORDER_LINE_NOT_FOUND_MESSAGE,
  TAG_SPLIT_MISMATCH_ERROR_MESSAGE,
  TAG_UNKNOWN_SELL_ORDER_ERROR_MESSAGE,
} = await import("@/messages/part");

const CLIENT = "ACME";
const DESCRIPTION = "bracket";
const COATING = "zinc";
const REFERENCES = ["REF-A", "REF-B"];
const LOOSE_TEXT = "loose work";
const PRINT_ID = "00000000-0000-4000-8000-000000000000";
// The Albarán line printed is the second, so a print that takes just any line shows
const NOTE_LINE_ID = 2;
const HEADING_LABEL = `${PART_LABEL}:`;
const USER = { ip: "10.0.0.9", name: "Warehouse" };

const logged = vi.spyOn(logger, "debug").mockImplementation(() => logger);
const getPrintingCaller = () => appRouter.createCaller({ cookie: null, db, ip: USER.ip, isAdmin: false });

interface TLine {
  sellOrder: number;
  reference: number;
  day: number | null;
  quantity: number;
}

interface THistory {
  // Whether the Artículo has a tratamiento
  coated: boolean;
  clientReferences: ReadonlyArray<string | null>;
  lines: ReadonlyArray<TLine>;
  // The units of each of the three Pedidos in each box
  boxes: ReadonlyArray<{ tagQuantity: number; units: ReadonlyArray<number> }>;
  // Staged lines, one line without a reference, the Albarán line of the first line, or one typed by hand
  source: "lines" | "loose" | "note" | "hand";
}

const getDate = (day: number | null) => (day === null ? null : new Date(Date.UTC(2026, 2, 1 + day, 12)));

const historyArbitrary: fc.Arbitrary<THistory> = fc.record({
  coated: fc.boolean(),
  clientReferences: fc.tuple(
    fc.constantFrom(null, "PO-1"),
    fc.constantFrom(null, "PO-2"),
    fc.constantFrom(null, "PO-3"),
  ),
  lines: fc.array(
    fc.record({
      sellOrder: fc.nat({ max: 2 }),
      reference: fc.nat({ max: REFERENCES.length - 1 }),
      day: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
      quantity: fc.integer({ min: 1, max: 20 }),
    }),
    { minLength: 1, maxLength: 4 },
  ),
  boxes: fc.array(
    fc.record({
      tagQuantity: fc.integer({ min: 1, max: 2 }),
      units: fc.tuple(fc.nat({ max: 15 }), fc.nat({ max: 15 }), fc.nat({ max: 15 })),
    }),
    { minLength: 1, maxLength: 3 },
  ),
  source: fc.constantFrom("lines", "loose", "note", "hand"),
});

// ---- The model ----

interface TContribution {
  line: TLine;
  units: number;
}

// A loose line is printed on its own
const getSent = ({ lines, source }: THistory) => (source === "loose" ? lines.slice(0, 1) : lines);

const getSellOrders = (history: THistory) => [...new Set(getSent(history).map((sent) => sent.sellOrder))];

// What each box asks of each Pedido on the lines sent. A box holds at least one unit
function getAsked(history: THistory) {
  const sellOrders = getSellOrders(history);
  return history.boxes.flatMap((box) => {
    const asked = sellOrders.map((sellOrder) => ({ sellOrder, units: box.units[sellOrder] }));
    if (asked.every(({ units }) => units === 0)) asked[0].units = 1;
    return Array.from({ length: box.tagQuantity }, () => asked);
  });
}

const getSize = (asked: Array<{ units: number }>) => asked.reduce((total, { units }) => total + units, 0);

// The units of each box by the line they come from: a queue of the lines of each Pedido whose last one never runs out.
// An Albarán line is all in every box, and one typed by hand has no line of a Pedido
function getBoxes(history: THistory): Array<{ units: number; contributions: Array<TContribution> }> {
  const { lines, source } = history;
  const boxes = getAsked(history);
  if (source === "hand") return boxes.map((asked) => ({ units: getSize(asked), contributions: [] }));
  if (source === "note") {
    return boxes.map((asked) => ({
      units: getSize(asked),
      contributions: [{ line: lines[0], units: getSize(asked) }],
    }));
  }
  const queues = new Map(
    getSellOrders(history).map((sellOrder) => {
      const own = getSent(history).filter((sent) => sent.sellOrder === sellOrder);
      return [
        sellOrder,
        own.flatMap((sent, index) =>
          Array.from({ length: index === own.length - 1 ? 200 : sent.quantity }, () => sent),
        ),
      ];
    }),
  );
  return boxes.map((asked) => {
    const taken = asked.flatMap(({ sellOrder, units }) => queues.get(sellOrder)!.splice(0, units));
    const contributions = [...new Set(taken)].map((sent) => ({
      line: sent,
      units: taken.filter((u) => u === sent).length,
    }));
    return { units: getSize(asked), contributions };
  });
}

const hasReference = ({ source }: THistory) => source === "lines" || source === "note";

function getHeading(history: THistory, contributions: Array<TContribution>) {
  if (!hasReference(history)) return LOOSE_TEXT;
  return [...new Set(contributions.map(({ line }) => REFERENCES[line.reference]))].join(", ");
}

function getEntries(history: THistory, contributions: Array<TContribution>) {
  const names = contributions.map(({ line }) => history.clientReferences[line.sellOrder]);
  return [...new Set(names)].map((name) => ({
    name,
    units: contributions.reduce((total, { units }, index) => total + (names[index] === name ? units : 0), 0),
  }));
}

// The texts of a tag without its heading, from top to bottom
function getContent(history: THistory, units: number, contributions: Array<TContribution>): Array<string> {
  const times = contributions.flatMap(({ line }) => getDate(line.day)?.getTime() ?? []);
  const entries = getEntries(history, contributions);
  const named = entries.flatMap(({ name, units: own }) => (name === null ? [] : [{ name, units: own }]));
  const isSingle = named.length === 1;
  const isMixed = !isSingle || named.length < entries.length;
  const rows = named.flatMap(({ name, units: own }) => [
    isSingle ? `${SELL_ORDER_LABEL}: ${name}` : name,
    // From three Pedidos on there is no room for the word
    named.length < 3 ? formatPartUnits(own) : String(own),
  ]);
  return [
    ...(times.length === 0 ? [] : [DELIVERY_LABEL, formatDate(new Date(Math.min(...times)))!]),
    `${CLIENT_LABEL}: ${CLIENT}`,
    HEADING_LABEL,
    ...(hasReference(history) ? [DESCRIPTION, ...(history.coated ? [`${COATING_LABEL}: ${COATING}`] : [])] : []),
    ...(named.length === 0
      ? [QUANTITY_LABEL, String(units)]
      : [...rows, ...(isMixed ? [TOTAL_LABEL, String(units)] : [])]),
  ];
}

interface TExpected {
  contents: Array<Array<string>>;
  headings: Array<string>;
  file: string;
}

function model(history: THistory): TExpected {
  const boxes = getBoxes(history);
  return {
    contents: boxes.map(({ units, contributions }) => getContent(history, units, contributions)),
    headings: boxes.map(({ contributions }) => getHeading(history, contributions)),
    // The first staged line is the one with id 1
    file: `${
      history.source === "note" || history.source === "hand"
        ? getPartTagName(PartTagSource.DeliveryNoteLine, NOTE_LINE_ID, PRINT_ID)
        : getPartTagName(PartTagSource.SellOrderLine, 1, PRINT_ID)
    }.pdf`,
  };
}

// ---- The driver ----

async function createWorld({ coated, clientReferences, lines, source }: THistory) {
  await resetDatabase();
  await db.insert(schema.dbTableUser).values(USER);
  await db
    .insert(schema.dbTableClient)
    .values({ address: "a", city: "c", legalName: "l", name: CLIENT, postalCode: "0", taxId: "t" });
  await db.insert(schema.dbTableCoating).values({ name: COATING });
  await db.insert(schema.dbTablePart).values({ coatingId: coated ? 1 : null, description: DESCRIPTION });
  await db
    .insert(schema.dbTablePartReference)
    .values(REFERENCES.map((reference) => ({ clientDescription: "x", clientId: 1, partId: 1, reference })));
  await db
    .insert(schema.dbTableSellOrder)
    .values(clientReferences.map((clientReference) => ({ clientId: 1, clientReference, receptionDate: getDate(0)! })));
  const isLoose = source === "loose" || source === "hand";
  await db.insert(schema.dbTableSellOrderLine).values(
    lines.map(({ sellOrder, reference, day, quantity }) => ({
      description: isLoose ? LOOSE_TEXT : null,
      partReferenceId: isLoose ? null : reference + 1,
      pendingQuantity: quantity,
      quantity,
      requestedDeliveryDate: getDate(day),
      sellOrderId: sellOrder + 1,
    })),
  );
  if (source !== "note" && source !== "hand") return;
  await db
    .insert(schema.dbTableDeliveryNote)
    .values({ clientId: 1, createdAt: getDate(0)!, deliveryDate: getDate(0)! });
  await db.insert(schema.dbTableDeliveryNoteLine).values([
    { deliveryNoteId: 1, description: "another line", quantity: 1, vatPercentage: 21 },
    {
      deliveryNoteId: 1,
      description: source === "hand" ? LOOSE_TEXT : "of the Pedido",
      partReferenceId: source === "note" ? lines[0].reference + 1 : null,
      quantity: 1,
      sellOrderLineId: source === "note" ? 1 : null,
      vatPercentage: 21,
    },
  ]);
}

async function driver(history: THistory, observe: (checkpoint: string, value: unknown) => void) {
  await createWorld(history);
  printed = [];
  printedFile = null;
  logged.mockClear();
  const { source, boxes } = history;
  const sent = getSent(history);
  const asked = getAsked(history);
  let next = 0;
  const boxGroups = boxes.map(({ tagQuantity }) => {
    const own = asked[next];
    next += tagQuantity;
    return {
      partQuantity: getSize(own),
      tagQuantity,
      sellOrders: own.map(({ sellOrder, units }) => ({ id: sellOrder + 1, quantity: units })),
    };
  });
  const options = { labelSize: null, printId: PRINT_ID };
  let error: string | null = null;
  const before = await readTables();
  const startedAt = Date.now();
  try {
    await getPrintingCaller().part.printTag(
      source === "note" || source === "hand"
        ? {
            ...options,
            // An Albarán line has no split to send
            tagGroups: boxGroups.map(({ partQuantity, tagQuantity }) => ({ partQuantity, tagQuantity })),
            deliveryNoteLineId: NOTE_LINE_ID,
          }
        : {
            ...options,
            tagGroups: boxGroups,
            sellOrderLines: sent.map(({ quantity }, index) => ({ id: index + 1, quantity })) as [
              { id: number; quantity: number },
            ],
          },
    );
  } catch (thrown) {
    error = String(thrown);
  }
  const tookMs = Date.now() - startedAt;
  const after = await readTables();
  // The type of appRouter nests the routers, but at runtime every procedure is in one record, by its full path
  const procedures = (appRouter as AnyRouter)._def.procedures as Record<
    string,
    { _def: { meta?: Partial<TProcedureMeta> } }
  >;
  const declared = procedures["part.printTag"]._def.meta?.writes?.map(getTableName);
  observe("printed", {
    error,
    tags: printed,
    file: printedFile,
    logged: (logged.mock.calls as unknown as Array<[string, Record<string, number>]>)
      .filter(([message]) => message === LogMessages.partTagRendered)
      .map(([, { elapsedMs, renderElapsedMs, ...rest }]) => {
        const timed = renderElapsedMs >= RENDER_MS && elapsedMs >= renderElapsedMs && elapsedMs <= tookMs;
        return { ...rest, timed };
      }),
    undeclared:
      declared === undefined
        ? ["the procedure declares no tables"]
        : Object.keys(before).filter((table) => before[table] !== after[table] && !declared.includes(table)),
  });
}

interface TPrinted {
  error: string | null;
  tags: Array<Array<string>>;
  file: string | null;
  logged: Array<Record<string, unknown>>;
  undeclared: Array<string>;
}

const headingOf = (tag: Array<string>) => tag[tag.indexOf(HEADING_LABEL) + 1];
const contentOf = (tag: Array<string>) => tag.filter((_, index) => index !== tag.indexOf(HEADING_LABEL) + 1);

// ---- The histories ----

const line = (sellOrder: number, quantity: number, day: number | null = sellOrder, reference = 0): TLine => ({
  day,
  quantity,
  reference,
  sellOrder,
});
const box = (units: Array<number>, tagQuantity = 1) => ({ tagQuantity, units });
const history = (lines: Array<TLine>, units: Array<number>, overrides: Partial<THistory> = {}): THistory => ({
  boxes: [box(units)],
  coated: true,
  clientReferences: ["PO-1", "PO-2", "PO-3"],
  lines,
  source: "lines",
  ...overrides,
});

const CASES: Array<{ name: string; history: THistory }> = [
  {
    name: "two references in one box",
    history: history([line(0, 4), line(1, 6, 1, 1)], [4, 6, 0]),
  },
  {
    name: "a box for each Pedido and one of both",
    history: history([line(0, 12), line(1, 8)], [10, 0, 0], { boxes: [box([10, 0, 0]), box([2, 8, 0])] }),
  },
  {
    name: "a later Pedido in the first box",
    history: history([line(0, 12), line(1, 8)], [0, 8, 0], { boxes: [box([0, 8, 0]), box([12, 0, 0])] }),
  },
  {
    name: "a later line of a Pedido with an earlier date",
    history: history([line(0, 5, 3), line(0, 5, 1)], [10, 0, 0]),
  },
  { name: "three Pedidos in one box", history: history([line(0, 2), line(1, 2), line(2, 2)], [2, 2, 2]) },
  {
    name: "a Pedido without client reference beside a named one",
    history: history([line(0, 4), line(1, 6)], [4, 6, 0], { clientReferences: [null, "PO-2", "PO-3"] }),
  },
  {
    name: "only a Pedido without client reference",
    history: history([line(0, 4, null)], [10, 0, 0], { clientReferences: [null, null, null] }),
  },
  { name: "a loose line", history: history([line(0, 4)], [10, 0, 0], { source: "loose" }) },
  { name: "an Albarán line of a Pedido", history: history([line(0, 4)], [1, 0, 0], { source: "note" }) },
  { name: "an Albarán line typed by hand", history: history([line(0, 4)], [3, 0, 0], { source: "hand" }) },
  { name: "two references of one Pedido in one box", history: history([line(0, 4), line(0, 6, 0, 1)], [10, 0, 0]) },
  {
    name: "a dated line after an undated one of its Pedido",
    history: history([line(0, 5, null), line(0, 5, 1)], [10, 0, 0]),
  },
  { name: "a later line of a Pedido with a later date", history: history([line(0, 5, 1), line(0, 5, 3)], [10, 0, 0]) },
  {
    name: "an undated line after a dated one of its Pedido",
    history: history([line(0, 5, 1), line(0, 5, null)], [10, 0, 0]),
  },
  { name: "two undated lines of one Pedido", history: history([line(0, 5, null), line(0, 5, null)], [10, 0, 0]) },
  { name: "a box asked twice", history: history([line(0, 12)], [], { boxes: [box([4, 0, 0], 2)] }) },
  { name: "an Artículo without tratamiento", history: history([line(0, 4)], [4, 0, 0], { coated: false }) },
];

type TBoxes = ReturnType<typeof getBoxes>;

const isSeveral = (values: Array<unknown>) => new Set(values).size > 1;

// Whether a box holds units of two lines of a Pedido, the second one served after the first
const hasLinesOfOnePedido = (boxes: TBoxes, matches: (first: TLine, second: TLine) => boolean) =>
  boxes.some(({ contributions }) =>
    contributions.some(({ line: first }, index) =>
      contributions
        .slice(index + 1)
        .some(({ line: second }) => first.sellOrder === second.sellOrder && matches(first, second)),
    ),
  );

const getNames = ({ clientReferences }: THistory, contributions: Array<TContribution>) =>
  contributions.map(({ line: held }) => clientReferences[held.sellOrder]);

// What a history must do to be in each state, read from the boxes the model fills
const STATES: Record<string, (history: THistory, boxes: TBoxes) => boolean> = {
  "two references in one box": (built, boxes) =>
    hasReference(built) &&
    boxes.some(({ contributions }) => isSeveral(contributions.map(({ line: held }) => held.reference))),
  "two references of one Pedido in one box": (built, boxes) =>
    hasReference(built) && hasLinesOfOnePedido(boxes, (first, second) => first.reference !== second.reference),
  "a box for each Pedido and one of both": (_built, boxes) => {
    const counts = boxes.map(
      ({ contributions }) => new Set(contributions.map(({ line: held }) => held.sellOrder)).size,
    );
    return counts.includes(1) && counts.some((count) => count > 1);
  },
  "a later Pedido in the first box": ({ lines }, boxes) => {
    const holdsFirst = boxes.map(({ contributions }) =>
      contributions.some(({ line: held }) => held.sellOrder === lines[0].sellOrder),
    );
    return boxes[0].contributions.length > 0 && !holdsFirst[0] && holdsFirst.includes(true);
  },
  "a later line of a Pedido with an earlier date": (_built, boxes) =>
    hasLinesOfOnePedido(boxes, (first, second) => first.day !== null && second.day !== null && second.day < first.day),
  "a dated line after an undated one of its Pedido": (_built, boxes) =>
    hasLinesOfOnePedido(boxes, (first, second) => first.day === null && second.day !== null),
  "a later line of a Pedido with a later date": (_built, boxes) =>
    hasLinesOfOnePedido(boxes, (first, second) => first.day !== null && second.day !== null && second.day > first.day),
  "an undated line after a dated one of its Pedido": (_built, boxes) =>
    hasLinesOfOnePedido(boxes, (first, second) => first.day !== null && second.day === null),
  "two undated lines of one Pedido": (_built, boxes) =>
    hasLinesOfOnePedido(boxes, (first, second) => first.day === null && second.day === null),
  "three Pedidos in one box": (_built, boxes) =>
    boxes.some(({ contributions }) => new Set(contributions.map(({ line: held }) => held.sellOrder)).size === 3),
  "a Pedido without client reference beside a named one": (built, boxes) =>
    boxes.some(({ contributions }) => {
      const names = getNames(built, contributions);
      return names.includes(null) && names.some((name) => name !== null);
    }),
  "only a Pedido without client reference": (built, boxes) =>
    boxes.some(
      ({ contributions }) => contributions.length > 0 && getNames(built, contributions).every((name) => name === null),
    ),
  "a loose line": ({ source }) => source === "loose",
  "an Albarán line of a Pedido": ({ source }) => source === "note",
  "an Albarán line typed by hand": ({ source }) => source === "hand",
  "a box asked twice": ({ boxes }) => boxes.some(({ tagQuantity }) => tagQuantity > 1),
  "an Artículo without tratamiento": (built) => !built.coated && hasReference(built),
};

const histories = {
  arbitrary: historyArbitrary,
  states: Object.keys(STATES),
  runs: 15,
  bases: 1,
  fixedSeeds: [20261222],
  constructed: CASES.map(({ name, history: built }) => ({ name, enters: [name], build: () => built })),
};

const reached = (generated: THistory) => {
  const boxes = getBoxes(generated);
  return Object.keys(STATES).filter((name) => STATES[name](generated, boxes));
};

const LAWS = [
  {
    id: "part-tag-box-content",
    statement:
      "For every accepted print, there is one tag per box asked for, and each states the Cliente, the Artículo's " +
      "description and tratamiento, the box's units, the names and units of the Pedidos in that box (a Pedido without " +
      "client reference is never named), and the earliest requested delivery date among them.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-22: this law.",
    expected: ({ contents }: TExpected): unknown => contents,
    read: ({ tags }: TPrinted): unknown => tags.map(contentOf),
    wrong: { from: "10 unidades", to: "11 unidades" },
    history: "a box for each Pedido and one of both",
  },
  {
    id: "part-tag-box-references",
    statement:
      "For every accepted print, each tag is headed by every client reference among the units of its box, once each, " +
      "or by the line's text when there is none.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-22: this law.",
    expected: ({ headings }: TExpected): unknown => headings,
    read: ({ tags }: TPrinted): unknown => tags.map(headingOf),
    wrong: { from: "REF-A, REF-B", to: "REF-A" },
    history: "two references in one box",
  },
  {
    id: "part-tag-file-name",
    statement: "For every accepted print, the PDF is written under the name the screen asks for.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-23: this law.",
    expected: ({ file }: TExpected): unknown => file,
    read: ({ file }: TPrinted): unknown => file,
    wrong: { from: PRINT_ID, to: "another print" },
    history: "two references in one box",
  },
  {
    id: "part-tag-log",
    statement:
      "For every accepted print, one line is logged with its file name, how long the print and its rendering took, the " +
      "steps of the printing and who printed it.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-24: this law.",
    expected: ({ file }: TExpected): unknown => [
      { tagName: file.replace(/\.pdf$/, ""), steps: [RENDER_STEP], ip: USER.ip, userName: USER.name, timed: true },
    ],
    read: ({ logged: lines }: TPrinted): unknown => lines,
    wrong: { from: USER.name, to: "someone else" },
    history: "two references in one box",
  },
  {
    id: "part-tag-writes-declared",
    statement:
      "For every accepted print, the tables it changes are among those its procedure declares in `meta.writes`.",
    authority: 'Decision by Jaime Resano (GitHub Jaime02), 2026-12-22: writes are declared. README, "Audit checks".',
    expected: (): unknown => [],
    read: ({ undeclared }: TPrinted): unknown => undeclared,
    wrong: { from: '"undeclared":[]', to: '"undeclared":["client"]' },
    history: "two references in one box",
  },
];

for (const law of LAWS) {
  oracleProperty({
    id: law.id,
    owns: [
      "src/trpc/part.ts",
      "src/lib/part-tag.ts#allocateSplitTagSellOrders",
      "src/lib/part-tag.ts#allocateTagSellOrders",
      "src/lib/part-tag.ts#addToEntry",
      "src/lib/part-tag.ts#getEarliestDeliveryDate",
      "src/lib/part-tag.ts#getTagContents",
      "src/lib/part-tag.ts#getTagSellOrder",
    ],
    law: {
      statement: law.statement,
      authority: law.authority,
      limits:
        "Up to four staged lines of three Pedidos and two references of one Artículo. The layout and printing something " +
        "deleted are not judged, and an Albarán line is printed for the Cliente of its Pedido.",
    },
    histories,
    model,
    reached,
    driver,
    check: (_history: THistory, observations: ReadonlyArray<Observation>, expected: TExpected) => {
      const seen = observations[0].value as TPrinted;
      if (seen.error !== null) return violation("printed", `the print was refused: ${seen.error}`, law.id);
      return differs("printed", law.id, law.read(seen), law.expected(expected), "the print differs") ?? pass;
    },
    calibrations: [
      {
        name: "a tag that states something else",
        law: law.id,
        history: { constructed: law.history },
        corrupt: (trace: ReadonlyArray<Observation>) =>
          trace.map((observation) => ({
            ...observation,
            value: JSON.parse(JSON.stringify(observation.value).replace(law.wrong.from, law.wrong.to)) as TPrinted,
          })),
      },
    ],
  });
}

// ---- Refused prints ----

interface TRefusedPrint {
  // The staged lines that exist: the Cliente of each one's Pedido and its Artículo, if it has one
  lines: ReadonlyArray<{ client: number; part: number | null }>;
  missing: "nothing" | "line" | "note";
  split: "right" | "over" | "under" | "pedido";
}

function getFaults({ lines, missing, split }: TRefusedPrint) {
  if (missing === "note") return [TAG_DELIVERY_NOTE_LINE_NOT_FOUND_MESSAGE];
  const parts = new Set(lines.map(({ part }, index) => part ?? -1 - index));
  return [
    ...(split === "over" || split === "under" ? [TAG_SPLIT_MISMATCH_ERROR_MESSAGE] : []),
    ...(split === "pedido" ? [TAG_UNKNOWN_SELL_ORDER_ERROR_MESSAGE] : []),
    ...(missing === "line" ? [TAG_SELL_ORDER_LINE_NOT_FOUND_MESSAGE] : []),
    ...(parts.size > 1 ? [TAG_MIXED_PARTS_ERROR_MESSAGE] : []),
    ...(new Set(lines.map(({ client }) => client)).size > 1 ? [TAG_MIXED_CLIENTS_ERROR_MESSAGE] : []),
  ];
}

const NOT_THERE_MESSAGES = [TAG_DELIVERY_NOTE_LINE_NOT_FOUND_MESSAGE, TAG_SELL_ORDER_LINE_NOT_FOUND_MESSAGE];

async function createRefusedWorld({ lines }: TRefusedPrint) {
  await resetDatabase();
  const client = { address: "a", city: "c", legalName: "l", postalCode: "0", taxId: "t" };
  await db.insert(schema.dbTableClient).values([
    { ...client, name: CLIENT },
    { ...client, name: "OTHER" },
  ]);
  await db.insert(schema.dbTablePart).values([{ description: DESCRIPTION }, { description: "plate" }]);
  await db
    .insert(schema.dbTablePartReference)
    .values(
      REFERENCES.map((reference, index) => ({ clientDescription: "x", clientId: 1, partId: index + 1, reference })),
    );
  await db
    .insert(schema.dbTableSellOrder)
    .values(lines.map(({ client: owner }) => ({ clientId: owner + 1, receptionDate: getDate(0)! })));
  await db.insert(schema.dbTableSellOrderLine).values(
    lines.map(({ part }, index) => ({
      description: part === null ? LOOSE_TEXT : null,
      partReferenceId: part === null ? null : part + 1,
      pendingQuantity: 1,
      quantity: 1,
      sellOrderId: index + 1,
    })),
  );
}

async function refusedDriver(refused: TRefusedPrint, observe: (checkpoint: string, value: unknown) => void) {
  await createRefusedWorld(refused);
  printed = [];
  const { lines, missing, split } = refused;
  const sent = [...lines.map((_, index) => index + 1), ...(missing === "line" ? [99] : [])];
  const options = {
    labelSize: null,
    printId: PRINT_ID,
    tagGroups: [
      {
        partQuantity: 1,
        tagQuantity: 1,
        sellOrders: [{ id: split === "pedido" ? 99 : 1, quantity: split === "over" ? 2 : split === "under" ? 0 : 1 }],
      },
    ],
  };
  let error: string | null = null;
  let errorCode: string | null = null;
  try {
    await getCaller(false).part.printTag(
      missing === "note"
        ? { ...options, deliveryNoteLineId: 99 }
        : { ...options, sellOrderLines: sent.map((id) => ({ id, quantity: 1 })) as [{ id: number; quantity: number }] },
    );
  } catch (thrown) {
    ({ code: errorCode, message: error } = thrown as Error & { code: string });
  }
  observe("refused", { error, code: errorCode, tags: printed });
}

const refusedLine = (client = 0, part: number | null = 0) => ({ client, part });

const REFUSED_CASES: Array<{ name: string; history: TRefusedPrint }> = [
  { name: "two Clientes", history: { lines: [refusedLine(), refusedLine(1)], missing: "nothing", split: "right" } },
  { name: "two Artículos", history: { lines: [refusedLine(), refusedLine(0, 1)], missing: "nothing", split: "right" } },
  {
    name: "two lines without Artículo",
    history: { lines: [refusedLine(0, null), refusedLine(0, null)], missing: "nothing", split: "right" },
  },
  { name: "a missing line", history: { lines: [refusedLine()], missing: "line", split: "right" } },
  { name: "a split over the units of its box", history: { lines: [refusedLine()], missing: "nothing", split: "over" } },
  {
    name: "a split under the units of its box",
    history: { lines: [refusedLine()], missing: "nothing", split: "under" },
  },
  { name: "a split of another Pedido", history: { lines: [refusedLine()], missing: "nothing", split: "pedido" } },
  { name: "a missing Albarán line", history: { lines: [refusedLine()], missing: "note", split: "right" } },
];

// An Albarán line reads neither the staged lines nor the split
const ofStagedLines = (matches: (refused: TRefusedPrint) => boolean) => (refused: TRefusedPrint) =>
  refused.missing !== "note" && matches(refused);

const REFUSED_STATES: Record<string, (refused: TRefusedPrint) => boolean> = {
  "two Clientes": ofStagedLines(({ lines }) => isSeveral(lines.map(({ client }) => client))),
  "two Artículos": ofStagedLines(({ lines }) => isSeveral(lines.flatMap(({ part }) => part ?? []))),
  "two lines without Artículo": ofStagedLines(({ lines }) => lines.filter(({ part }) => part === null).length > 1),
  "a missing line": ({ missing }) => missing === "line",
  "a split over the units of its box": ofStagedLines(({ split }) => split === "over"),
  "a split under the units of its box": ofStagedLines(({ split }) => split === "under"),
  "a split of another Pedido": ofStagedLines(({ split }) => split === "pedido"),
  "a missing Albarán line": ({ missing }) => missing === "note",
};

oracleProperty({
  id: "part-tag-refusals",
  owns: ["src/trpc/part.ts"],
  law: {
    statement:
      "For every print that mixes Artículos (two lines without one count as mixed) or Clientes, or names a line that " +
      "does not exist, or whose split does not add up to the box's units or names a Pedido not among the lines, nothing " +
      "is rendered and the refusal names a fault the print actually has, as NOT_FOUND for what is not there and " +
      "BAD_REQUEST for a broken rule.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-22: this law, and 2026-12-23: its code.",
    limits: "Up to three lines of two Clientes and two Artículos.",
  },
  histories: {
    arbitrary: fc
      .record({
        lines: fc.array(fc.record({ client: fc.nat({ max: 1 }), part: fc.option(fc.nat({ max: 1 }), { nil: null }) }), {
          minLength: 1,
          maxLength: 3,
        }),
        missing: fc.constantFrom<TRefusedPrint["missing"]>("nothing", "line", "note"),
        split: fc.constantFrom<TRefusedPrint["split"]>("right", "over", "under", "pedido"),
      })
      .filter((refused) => getFaults(refused).length > 0),
    states: Object.keys(REFUSED_STATES),
    runs: 10,
    bases: 1,
    fixedSeeds: [20261222],
    constructed: REFUSED_CASES.map(({ name, history: built }) => ({ name, enters: [name], build: () => built })),
  },
  model: getFaults,
  reached: (generated: TRefusedPrint) => Object.keys(REFUSED_STATES).filter((name) => REFUSED_STATES[name](generated)),
  driver: refusedDriver,
  check: (_history: TRefusedPrint, observations: ReadonlyArray<Observation>, faults: Array<string>) => {
    const { error, code, tags } = observations[0].value as {
      error: string | null;
      code: string | null;
      tags: Array<Array<string>>;
    };
    if (tags.length > 0) return violation("refused", "a tag was rendered", "part-tag-refusals");
    if (error === null || !faults.includes(error)) {
      return violation("refused", `refused with ${error}, the faults are ${faults.join(", ")}`, "part-tag-refusals");
    }
    const owedCode = NOT_THERE_MESSAGES.includes(error) ? "NOT_FOUND" : "BAD_REQUEST";
    if (code !== owedCode) return violation("refused", `refused as ${code}, not ${owedCode}`, "part-tag-refusals");
    return pass;
  },
  calibrations: [
    {
      name: "a refusal that names a fault the print has not",
      law: "part-tag-refusals",
      history: { constructed: "two Clientes" },
      corrupt: (trace: ReadonlyArray<Observation>) =>
        trace.map((observation) => ({
          ...observation,
          value: { error: TAG_MIXED_PARTS_ERROR_MESSAGE, code: "BAD_REQUEST", tags: [] },
        })),
    },
  ],
});
