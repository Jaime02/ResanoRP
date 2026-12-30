/*
This oracle owns what a request gets back when it touches a record that is deleted by a date, either editing or deleting
it, or linking another record to it. It is checked on the answer of the real router (appRouter.createCaller) and on the
rows of the real Postgres after it.

```ts
coating.update({ id: 1, name: "other" }) // → answered as for a Tratamiento that is not there, when 1 is deleted
coating.delete({ id: 1 }) // → the same: its deletion date does not move
client.create({ ...data, defaultPaymentMethodId: 1 }) // → BAD_REQUEST when the Forma de pago 1 is deleted
sellOrder.update(sameLinks) // → accepted, when the Pedido already had the Forma de pago before its deletion
```

The easy mistake is to select the row by its id alone. The screens show a deleted record as read-only, so only a request
made while another user deletes it reaches the server, and there it would rename the record or move its deletion date.

A link is easy to miss because the foreign key is satisfied: the deleted row is still there. The screens leave deleted
records out of their choices, so it takes a deletion made while another user is choosing.

Laws. For every edit or deletion of a record, once it is deleted it is refused with the code and message of a record that
is not there, and no row changes; while it is not deleted, it is accepted and changes rows. For every request that newly
links a record to a deleted one, it is refused as a bad request that names the reason, and no row changes; a record that
already had the link can still be saved, and a link to a record that is not deleted is taken. For every Cliente saved
while its default Transporte or Forma de pago is deleted, it never ends up holding the deleted one: the save that read
the old default before the deletion cleared it must not write it back.

The histories are enumerated: every model, every request that edits or deletes it, on a live and on a deleted record, and
every link below, to a live and to a deleted record, kept or new. The model reads only whether that record is deleted and
whether the link was already there. A save and a deletion at once are run in both orders, the first paused before each of
its statements.

Limits: only the record's own deletion date counts, so a record under a deleted parent (a Línea of a deleted Pedido,
the Materiales of a deleted Artículo, the Referencia of a deleted Artículo) is not claimed. Restores and prints are not
claimed, and a Material has no edit. Links to a Tratamiento, a Material, a Materia prima, a Máquina and an Orden de
producción, and deliveries of a deleted Línea, are claimed by the oracles of those records. A price estimate of a deleted
Artículo is taken, as the price calculator saves it. Two requests at once are run only for a Cliente and its defaults.
*/
import fs from "node:fs";

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

const { db, getCaller, readTables, resetDatabase } = await import("./database");
const schema = await import("@/db/schema");
const { interleave } = await import("./interleave");
const { DELETED_CLIENT_NOT_ASSIGNABLE_MESSAGE } = await import("@/messages/client");
const { DELETED_DELIVERY_METHOD_NOT_ASSIGNABLE_MESSAGE } = await import("@/messages/delivery-method");
const { DELETED_PAYMENT_METHOD_NOT_ASSIGNABLE_MESSAGE } = await import("@/messages/payment-method");
const { PART_DELETED_TOOLTIP_MESSAGE, PART_REFERENCE_DELETED_TOOLTIP_MESSAGE } = await import("@/messages/part");
const { DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE } = await import("@/messages/sell-order");

const DELETED_AT = new Date("2020-01-01T00:00:00Z");
const MISSING = 99;
const DAY = "2026-01-02";

const TABLES = {
  client: schema.dbTableClient,
  coating: schema.dbTableCoating,
  deliveryMethod: schema.dbTableDeliveryMethod,
  machine: schema.dbTableMachine,
  material: schema.dbTableMaterial,
  part: schema.dbTablePart,
  partReference: schema.dbTablePartReference,
  paymentMethod: schema.dbTablePaymentMethod,
  productionOrder: schema.dbTableProductionOrder,
  rawMaterial: schema.dbTableRawMaterial,
  sellOrder: schema.dbTableSellOrder,
  sellOrderLine: schema.dbTableSellOrderLine,
};
type TModel = keyof typeof TABLES;
type TCaller = ReturnType<typeof getCaller>;

const clientData = {
  address: "a",
  city: "c",
  country: null,
  defaultDeliveryMethodId: null,
  defaultPaymentMethodId: null,
  iban: null,
  legalName: "l",
  name: "ACME",
  notes: null,
  phone: null,
  postalCode: "0",
  prismaAccountingAccountId: null,
  province: null,
  splitSellOrdersInDeliveryNotes: false,
  taxId: "t",
};

const form = (fields: Record<string, string | Blob>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
};

const REQUESTS: Record<TModel, Record<string, (caller: TCaller, id: number) => Promise<unknown>>> = {
  client: {
    update: async (caller, id) => caller.client.update({ ...clientData, id, name: "other" }),
    delete: async (caller, id) => caller.client.delete({ id }),
  },
  coating: {
    update: async (caller, id) => caller.coating.update({ id, name: "other" }),
    delete: async (caller, id) => caller.coating.delete({ id }),
  },
  deliveryMethod: {
    update: async (caller, id) => caller.deliveryMethod.update({ id, name: "other" }),
    delete: async (caller, id) => caller.deliveryMethod.delete({ id }),
  },
  machine: {
    update: async (caller, id) => caller.machine.update({ id, name: "other", minDiameter: null, maxDiameter: null }),
    delete: async (caller, id) => caller.machine.delete({ id }),
  },
  material: { delete: async (caller, id) => caller.material.delete({ id }) },
  part: {
    update: async (caller, id) =>
      caller.part.update({
        id,
        description: "other",
        coatingId: null,
        length: null,
        notes: null,
        shapeId: null,
        width: null,
      }),
    delete: async (caller, id) => caller.part.delete({ id }),
  },
  partReference: {
    update: async (caller, id) =>
      caller.partReference.update({ id, clientDescription: "other", reference: "other", clientId: null }),
    delete: async (caller, id) => caller.partReference.delete({ id }),
  },
  paymentMethod: {
    update: async (caller, id) =>
      caller.paymentMethod.update({ id, name: "other", generatesReceipt: true, paymentDeadlineDays: null }),
    delete: async (caller, id) => caller.paymentMethod.delete({ id }),
  },
  productionOrder: {
    update: async (caller, id) =>
      caller.productionOrder.update({ id, notes: "other", qualityControl: true, urgent: true }),
    "edit from its Máquina": async (caller, id) =>
      caller.machine.updateMachineProductionOrder({ productionOrderId: id, notes: "other" }),
    delete: async (caller, id) => caller.productionOrder.delete({ id }),
  },
  rawMaterial: {
    update: async (caller, id) => caller.rawMaterial.update({ id, name: "other", price: null, density: null }),
    delete: async (caller, id) => caller.rawMaterial.delete({ id }),
  },
  sellOrder: {
    update: async (caller, id) => caller.sellOrder.update(form({ id: String(id), receptionDate: DAY })),
    delete: async (caller, id) => caller.sellOrder.delete({ id }),
    "delete its file": async (caller, id) => caller.sellOrder.deleteFile(id),
  },
  sellOrderLine: {
    update: async (caller, id) => caller.sellOrderLine.update({ id, notes: "other" }),
    delete: async (caller, id) => caller.sellOrderLine.delete({ id }),
  },
};

interface THistory {
  model: TModel;
  request: string;
  deleted: boolean;
}

const HISTORIES: Array<THistory> = (Object.keys(REQUESTS) as Array<TModel>).flatMap((model) =>
  Object.keys(REQUESTS[model]).flatMap((request) => [true, false].map((deleted) => ({ model, request, deleted }))),
);

const getName = ({ model, request, deleted }: THistory) =>
  `${model} ${request}, ${deleted ? "deleted" : "not deleted"}`;

// ---- The driver ----

// One record of each model, all with id 1. Returns the answers of the requests that build it, which the checks require
// to be accepted: thrown, a broken request would crash the setup before any law judged it. It stops at the first one
// refused, as the rows inserted next need what it writes
async function createWorld(caller: TCaller) {
  await resetDatabase();
  await db.insert(schema.dbTableCoating).values({ name: "zinc" });
  await db.insert(schema.dbTableDeliveryMethod).values({ name: "truck" });
  await db.insert(schema.dbTablePaymentMethod).values({ name: "cash" });
  await db.insert(schema.dbTableRawMaterial).values({ name: "steel" });
  await db.insert(schema.dbTableMaterial).values({ rawMaterialId: 1, width: "1" });
  await db.insert(schema.dbTableMachine).values({ name: "lathe" });
  await db.insert(schema.dbTablePart).values({ description: "piece" });
  const answers = [await answer(caller.client.create(clientData))];
  if (!isBuilt(answers)) return answers;
  await db
    .insert(schema.dbTablePartReference)
    .values({ clientDescription: "d", clientId: 1, partId: 1, reference: "r" });
  answers.push(
    await answer(
      caller.sellOrder.create(
        form({
          clientId: "1",
          receptionDate: "2026-01-01",
          sellOrderFile: new File(["%PDF-1.4"], "order.pdf", { type: "application/pdf" }),
        }),
      ),
    ),
  );
  if (!isBuilt(answers)) return answers;
  await db
    .insert(schema.dbTableSellOrderLine)
    .values({ description: "x", pendingQuantity: 1, quantity: 1, sellOrderId: 1 });
  await db.insert(schema.dbTableProductionOrder).values({ createdAt: new Date(), partId: 1 });
  return answers;
}

const isBuilt = (setup: Array<string>): boolean => setup.every((own) => own === "accepted");

async function answer(request: Promise<unknown>) {
  try {
    await request;
    return "accepted";
  } catch (error) {
    if (!(error instanceof TRPCError)) throw error;
    return `${error.code} ${error.message}`;
  }
}

async function driver({ model, request, deleted }: THistory, observe: (checkpoint: string, value: unknown) => void) {
  const caller = getCaller(true);
  const setup = await createWorld(caller);
  if (!isBuilt(setup)) return observe("after the request", { setup, missing: "", own: "", changed: false });
  const table = TABLES[model];
  if (deleted) await db.update(table).set({ deletedAt: DELETED_AT }).where(eq(table.id, 1));
  const missing = await answer(REQUESTS[model][request](caller, MISSING));
  const before = JSON.stringify(await readTables());
  const own = await answer(REQUESTS[model][request](caller, 1));
  observe("after the request", {
    setup,
    missing: missing.replaceAll(String(MISSING), "1"),
    own,
    changed: JSON.stringify(await readTables()) !== before,
  });
}

interface TSeen {
  setup: Array<string>;
  missing: string;
  own: string;
  changed: boolean;
}

oracleProperty({
  id: "deleted-record-refused",
  owns: [
    "src/trpc/client.ts",
    "src/trpc/coating.ts",
    "src/trpc/delivery-method.ts",
    "src/trpc/machine.ts",
    "src/trpc/material.ts",
    "src/trpc/part.ts",
    "src/trpc/part-reference.ts",
    "src/trpc/payment-method.ts",
    "src/trpc/production-order.ts",
    "src/trpc/raw-material.ts",
    "src/trpc/sell-order.ts",
    "src/trpc/sell-order-line.ts",
  ],
  law: {
    statement:
      "For every edit or deletion of a record, once it is deleted it is refused with the code and message of a record " +
      "that is not there, and no row changes; while it is not deleted, it is accepted and changes rows.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-23: editing or deleting a deleted record is refused, for " +
      "every model, as for a deleted Máquina.",
    limits:
      "Only the record's own deletion date counts, not its parent's. Restores, prints and creations are not claimed. " +
      "One request at a time.",
  },
  histories: HISTORIES,
  label: getName,
  model: ({ deleted }: THistory) => deleted,
  driver,
  check: ({ deleted }: THistory, observations: ReadonlyArray<Observation>) => {
    const { setup, missing, own, changed } = observations[0].value as TSeen;
    const kept = own === missing && missing.startsWith("NOT_FOUND ") && !changed;
    const taken = own === "accepted" && changed;
    return isBuilt(setup) && (deleted ? kept : taken)
      ? pass
      : violation(
          observations[0].checkpoint,
          `answered ${own}, a missing one ${missing}, rows ${changed ? "changed" : "unchanged"}`,
          "deleted-record-refused",
        );
  },
  calibrations: [
    {
      name: "a deleted record taken",
      law: "deleted-record-refused",
      history: { enumerated: getName({ model: "coating", request: "delete", deleted: true }) },
      corrupt: (trace: ReadonlyArray<Observation>) => {
        const copy = structuredClone(trace) as Array<Observation>;
        (copy[0].value as TSeen).changed = true;
        return copy;
      },
    },
  ],
});

// ---- Links to a deleted record ----

const MESSAGES = {
  client: DELETED_CLIENT_NOT_ASSIGNABLE_MESSAGE,
  deliveryMethod: DELETED_DELIVERY_METHOD_NOT_ASSIGNABLE_MESSAGE,
  part: PART_DELETED_TOOLTIP_MESSAGE,
  partReference: PART_REFERENCE_DELETED_TOOLTIP_MESSAGE,
  paymentMethod: DELETED_PAYMENT_METHOD_NOT_ASSIGNABLE_MESSAGE,
  sellOrder: DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE,
};

interface TLink {
  target: keyof typeof MESSAGES;
  send: (caller: TCaller) => Promise<unknown>;
  // What the request needs besides the world
  prepare?: () => Promise<unknown>;
  // Gives the edited record the link before the other one is deleted
  keep?: () => Promise<unknown>;
}

const configuration = { legalName: "Legal", vatPercentage: 21 };
const price = { createdAt: new Date(DAY), price: "2", quantity: null };

const newPart = (clientId: number, priceClientId: number | null) =>
  form({
    clientDescription: "d",
    clientId: String(clientId),
    description: "new",
    materialIds: "[]",
    prices: JSON.stringify([{ ...price, clientId: priceClientId }]),
    reference: "new",
  });

// Sets the Forma de pago 1
const editSellOrder = (id: number) => form({ id: String(id), paymentMethodId: "1", receptionDate: DAY });

const createSellOrder = (fields: Record<string, string>) => form({ clientId: "1", receptionDate: DAY, ...fields });

const sellOrderLine = {
  notes: null,
  partPrice: null,
  quantity: 1,
  requestedDeliveryDate: null,
  sellOrderId: 1,
};

const LINKS: Record<string, TLink> = {
  "client.create defaultDeliveryMethodId": {
    target: "deliveryMethod",
    send: async (caller) => caller.client.create({ ...clientData, name: "new", defaultDeliveryMethodId: 1 }),
  },
  "client.create defaultPaymentMethodId": {
    target: "paymentMethod",
    send: async (caller) => caller.client.create({ ...clientData, name: "new", defaultPaymentMethodId: 1 }),
  },
  // The second Cliente is edited, so the link it had is read from its own row
  "client.update defaultDeliveryMethodId": {
    target: "deliveryMethod",
    send: async (caller) => caller.client.update({ ...clientData, id: 2, name: "new", defaultDeliveryMethodId: 1 }),
    keep: async () =>
      db.update(schema.dbTableClient).set({ defaultDeliveryMethodId: 1 }).where(eq(schema.dbTableClient.id, 2)),
  },
  "client.update defaultPaymentMethodId": {
    target: "paymentMethod",
    send: async (caller) => caller.client.update({ ...clientData, id: 2, name: "new", defaultPaymentMethodId: 1 }),
    keep: async () =>
      db.update(schema.dbTableClient).set({ defaultPaymentMethodId: 1 }).where(eq(schema.dbTableClient.id, 2)),
  },
  "partStock.create partId": {
    target: "part",
    send: async (caller) => caller.partStock.create({ partId: 1, quantity: 1 }),
  },
  "partPrice.create partId": {
    target: "part",
    send: async (caller) => caller.partPrice.create({ ...price, clientId: null, partId: 1 }),
  },
  "partFeature.create partId": {
    target: "part",
    send: async (caller) => caller.partFeature.create({ feature: "new", maxValue: null, minValue: null, partId: 1 }),
  },
  "partMaterial.addMaterialToPart partId": {
    target: "part",
    send: async (caller) => caller.partMaterial.addMaterialToPart({ materialId: 1, partId: 1 }),
  },
  "blueprint.create partId": {
    target: "part",
    send: async (caller) =>
      caller.blueprint.create(
        form({ blueprint: new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" }), fileName: "a", partId: "1" }),
      ),
  },
  "partReference.create partId": {
    target: "part",
    send: async (caller) =>
      caller.partReference.create({ clientDescription: "d", clientId: null, partId: 1, reference: "new" }),
  },
  "partReference.create clientId": {
    target: "client",
    send: async (caller) =>
      caller.partReference.create({ clientDescription: "d", clientId: 1, partId: 1, reference: "new" }),
  },
  "partReference.update clientId": {
    target: "client",
    send: async (caller) =>
      caller.partReference.update({ id: 2, clientDescription: "d", clientId: 1, reference: "new" }),
    keep: async () => db.update(schema.dbTablePartReference).set({ clientId: 1 }),
  },
  "part.createWithPartReference clientId": {
    target: "client",
    send: async (caller) => caller.part.createWithPartReference(newPart(1, null)),
  },
  "part.createWithPartReference price clientId": {
    target: "client",
    send: async (caller) => caller.part.createWithPartReference(newPart(2, 1)),
  },
  "partPrice.create clientId": {
    target: "client",
    send: async (caller) => caller.partPrice.create({ ...price, clientId: 1, partId: 1 }),
  },
  "partPrice.update clientId": {
    target: "client",
    send: async (caller) => caller.partPrice.update({ ...price, price: "3", clientId: 1, id: 1 }),
    keep: async () => db.update(schema.dbTablePartPrice).set({ clientId: 1 }),
  },
  "invoice.create clientId": {
    target: "client",
    send: async (caller) => caller.invoice.create({ clientId: 1, endDate: null, startDate: null }),
    prepare: async () => {
      const [{ id }] = await db
        .insert(schema.dbTableDeliveryNote)
        .values({ clientId: 1, createdAt: new Date(DAY), deliveryDate: new Date(DAY) })
        .returning();
      await db
        .insert(schema.dbTableDeliveryNoteLine)
        .values({ deliveryNoteId: id, description: "x", quantity: 1, unitPrice: "1", vatPercentage: 21 });
    },
  },
  "sellOrder.create clientId": {
    target: "client",
    send: async (caller) => caller.sellOrder.create(createSellOrder({})),
  },
  "sellOrder.create paymentMethodId": {
    target: "paymentMethod",
    send: async (caller) => caller.sellOrder.create(createSellOrder({ clientId: "2", paymentMethodId: "1" })),
  },
  "sellOrder.update paymentMethodId": {
    target: "paymentMethod",
    // With notes for the save to clear, so it changes something though the Forma de pago is the same
    prepare: async () =>
      db.insert(schema.dbTableSellOrder).values({ clientId: 1, notes: "old", receptionDate: new Date(DAY) }),
    send: async (caller) => caller.sellOrder.update(editSellOrder(2)),
    keep: async () =>
      db.update(schema.dbTableSellOrder).set({ paymentMethodId: 1 }).where(eq(schema.dbTableSellOrder.id, 2)),
  },
  "sellOrderLine.create sellOrderId": {
    target: "sellOrder",
    send: async (caller) =>
      caller.sellOrderLine.create({ ...sellOrderLine, description: "new", partReferenceId: null }),
  },
  "sellOrderLine.create partReferenceId": {
    target: "partReference",
    send: async (caller) => caller.sellOrderLine.create({ ...sellOrderLine, description: null, partReferenceId: 1 }),
  },
  "deliveryNote.create clientId": {
    target: "client",
    send: async (caller) =>
      caller.deliveryNote.create({
        clientId: 1,
        deliveryDate: new Date(DAY),
        deliveryMethodId: null,
      }),
  },
  "deliveryNote.create deliveryMethodId": {
    target: "deliveryMethod",
    send: async (caller) =>
      caller.deliveryNote.create({
        clientId: 2,
        deliveryDate: new Date(DAY),
        deliveryMethodId: 1,
      }),
  },
  "deliveryNote.update deliveryMethodId": {
    target: "deliveryMethod",
    send: async (caller) =>
      caller.deliveryNote.update({ id: 1, deliveryDate: new Date("2026-01-03"), deliveryMethodId: 1 }),
    keep: async () => db.update(schema.dbTableDeliveryNote).set({ deliveryMethodId: 1 }),
  },
  "deliveryNoteLine.create partReferenceId": {
    target: "partReference",
    send: async (caller) =>
      caller.deliveryNoteLine.create({
        deliveryNoteId: 1,
        description: "new",
        partReferenceId: 1,
        quantity: 1,
        unitPrice: null,
      }),
  },
};

interface TLinkHistory {
  link: string;
  deleted: boolean;
  kept: boolean;
}

const LINK_HISTORIES: Array<TLinkHistory> = Object.entries(LINKS).flatMap(([link, { keep }]) =>
  (keep ? [true, false] : [false]).flatMap((kept) => [true, false].map((deleted) => ({ link, deleted, kept }))),
);

const getLinkName = ({ link, deleted, kept }: TLinkHistory) =>
  `${link}, ${kept ? "kept" : "new"}, ${deleted ? "deleted" : "not deleted"}`;

const SETUP = ["accepted", "accepted", "accepted"];

// Another record of the linked model, deleted, so a link is judged by its own record and not by any deleted one
const insertDeleted: Record<keyof typeof MESSAGES, () => Promise<unknown>> = {
  client: async () => db.insert(schema.dbTableClient).values({ ...clientData, deletedAt: DELETED_AT, name: "gone" }),
  deliveryMethod: async () => db.insert(schema.dbTableDeliveryMethod).values({ deletedAt: DELETED_AT, name: "gone" }),
  part: async () => db.insert(schema.dbTablePart).values({ deletedAt: DELETED_AT, description: "gone" }),
  partReference: async () =>
    db
      .insert(schema.dbTablePartReference)
      .values({ clientDescription: "d", clientId: null, deletedAt: DELETED_AT, partId: 1, reference: "gone" }),
  paymentMethod: async () => db.insert(schema.dbTablePaymentMethod).values({ deletedAt: DELETED_AT, name: "gone" }),
  sellOrder: async () =>
    db.insert(schema.dbTableSellOrder).values({ clientId: 1, deletedAt: DELETED_AT, receptionDate: new Date(DAY) }),
};

// The world of the other law, with a second Cliente and what the edits below need
async function linkDriver(
  { link, deleted, kept }: TLinkHistory,
  observe: (checkpoint: string, value: unknown) => void,
) {
  const caller = getCaller(true);
  const setup = await createWorld(caller);
  if (isBuilt(setup)) setup.push(await answer(caller.client.create({ ...clientData, name: "second" })));
  if (!isBuilt(setup)) return observe("after the request", { setup, own: "", changed: false });
  await db
    .insert(schema.dbTablePartReference)
    .values({ clientDescription: "d", clientId: null, partId: 1, reference: "unassigned" });
  await db.insert(schema.dbTablePartPrice).values({ ...price, clientId: null, partId: 1 });
  await db
    .insert(schema.dbTableDeliveryNote)
    .values({ clientId: 2, createdAt: new Date(DAY), deliveryDate: new Date(DAY) });
  await db.insert(schema.dbTableConfiguration).values(configuration);
  fs.rmSync(process.env.BLUEPRINT_ROOT_PATH!, { force: true, recursive: true });
  fs.mkdirSync(process.env.BLUEPRINT_ROOT_PATH!, { recursive: true });
  const { target, send, prepare, keep } = LINKS[link];
  await insertDeleted[target]();
  await prepare?.();
  if (kept) await keep!();
  const table = TABLES[target];
  if (deleted) await db.update(table).set({ deletedAt: DELETED_AT }).where(eq(table.id, 1));
  const before = JSON.stringify(await readTables());
  const own = await answer(send(caller));
  observe("after the request", { setup, own, changed: JSON.stringify(await readTables()) !== before });
}

oracleProperty({
  id: "deleted-record-not-linked",
  owns: [
    "src/db/functions/deleted.ts",
    "src/trpc/blueprint.ts",
    "src/trpc/client.ts",
    "src/trpc/delivery-note.ts",
    "src/trpc/delivery-note-line.ts",
    "src/trpc/invoice.ts",
    "src/trpc/part.ts",
    "src/trpc/part-feature.ts",
    "src/trpc/part-material.ts",
    "src/trpc/part-price.ts",
    "src/trpc/part-reference.ts",
    "src/trpc/part-stock.ts",
    "src/trpc/sell-order.ts",
    "src/trpc/sell-order-line.ts",
  ],
  law: {
    statement:
      "For every request that newly links a record to a deleted one, it is refused as a bad request that names the " +
      "reason, and no row changes; a record that already had the link can still be saved, and a link to a record that " +
      "is not deleted is taken.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-24: a deleted record cannot be newly linked, a Factura of a " +
      "deleted Cliente included.",
    limits:
      "Only the record's own deletion date counts, not its parent's. A price estimate of a deleted Artículo is taken. " +
      "One request at a time.",
  },
  histories: LINK_HISTORIES,
  label: getLinkName,
  model: ({ link, deleted, kept }: TLinkHistory) =>
    deleted && !kept
      ? { setup: SETUP, own: `BAD_REQUEST ${MESSAGES[LINKS[link].target]}`, changed: false }
      : { setup: SETUP, own: "accepted", changed: true },
  driver: linkDriver,
  check: (_history: TLinkHistory, observations: ReadonlyArray<Observation>, expected: unknown) =>
    differs(observations[0].checkpoint, "deleted-record-not-linked", observations[0].value, expected) ?? pass,
  calibrations: [
    {
      name: "a deleted record linked",
      law: "deleted-record-not-linked",
      history: { enumerated: getLinkName({ link: "sellOrder.create clientId", deleted: true, kept: false }) },
      corrupt: (trace: ReadonlyArray<Observation>) => {
        const copy = structuredClone(trace) as Array<Observation>;
        (copy[0].value as { own: string }).own = "accepted";
        return copy;
      },
    },
  ],
});

// ---- A Cliente saved while its default is deleted ----

const DEFAULTS = {
  deliveryMethod: { field: "defaultDeliveryMethodId", table: schema.dbTableDeliveryMethod },
  paymentMethod: { field: "defaultPaymentMethodId", table: schema.dbTablePaymentMethod },
} as const;

interface TOverlapHistory {
  target: keyof typeof DEFAULTS;
  kept: boolean;
}

const OVERLAP_HISTORIES: Array<TOverlapHistory> = (Object.keys(DEFAULTS) as Array<keyof typeof DEFAULTS>).flatMap(
  (target) => [true, false].map((kept) => ({ target, kept })),
);

const getOverlapName = ({ target, kept }: TOverlapHistory) => `${target}, ${kept ? "kept" : "new"}`;

// Both orders, the first paused before each of its statements in turn
async function overlapDriver({ target, kept }: TOverlapHistory, observe: (checkpoint: string, value: unknown) => void) {
  const { field, table } = DEFAULTS[target];
  const caller = getCaller(true);
  const save = async () => answer(caller.client.update({ ...clientData, id: 1, [field]: 1 }));
  const remove = async () => answer(caller[target].delete({ id: 1 }));
  for (const [order, first, second] of [
    ["the save", save, remove],
    ["the deletion", remove, save],
  ] as const) {
    for (let pause = 1; ; pause++) {
      await resetDatabase();
      await db.insert(schema.dbTableDeliveryMethod).values({ name: "truck" });
      await db.insert(schema.dbTablePaymentMethod).values({ name: "cash" });
      await db.insert(schema.dbTableClient).values({ ...clientData, [field]: kept ? 1 : null });
      const { statements } = await interleave(first, second, pause);
      const [client] = await db.select().from(schema.dbTableClient);
      const [{ deletedAt }] = await db.select({ deletedAt: table.deletedAt }).from(table);
      observe(`${order} paused before its statement ${pause}`, { deleted: deletedAt !== null, held: client[field] });
      if (statements <= pause) break;
    }
  }
}

oracleProperty({
  id: "deleted-record-not-held-at-once",
  owns: ["src/trpc/client.ts"],
  law: {
    statement:
      "For every Cliente saved while its default Transporte or Forma de pago is deleted, it never ends up holding " +
      "the deleted one.",
    authority:
      "Decision by Jaime Resano (GitHub Jaime02), 2026-12-29: the law of the links, over a save and a deletion at once.",
    limits: "Two requests, the first interrupted once.",
  },
  histories: OVERLAP_HISTORIES,
  label: getOverlapName,
  model: () => ({ deleted: true, held: null }),
  driver: overlapDriver,
  check: (_history: TOverlapHistory, observations: ReadonlyArray<Observation>, expected: unknown) =>
    observations
      .map(({ checkpoint, value }) => differs(checkpoint, "deleted-record-not-held-at-once", value, expected))
      .find((violated) => violated !== undefined) ?? pass,
  calibrations: [
    {
      name: "a deleted default held",
      law: "deleted-record-not-held-at-once",
      history: { enumerated: getOverlapName({ target: "deliveryMethod", kept: true }) },
      corrupt: (trace: ReadonlyArray<Observation>) => {
        const copy = structuredClone(trace) as Array<Observation>;
        (copy[0].value as { held: number | null }).held = 1;
        return copy;
      },
    },
  ],
});
