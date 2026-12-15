import { execSync } from "node:child_process";
import path from "node:path";

import { closePdfBrowser } from "@/files";
import { printTagPart } from "@/files/part-tag";
import type { TTagArticle } from "@/files/part-tag";
import type { TTagSellOrder } from "@/lib/part-tag";

execSync("bun run build:css", { stdio: "ignore" });

const date = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}`);
const CLIENT_NAME = "Talleres de Ejemplo S.L.";
const LONG_CLIENT_NAME = "Fabricaciones Metálicas y Componentes Industriales del Valle de Ejemplo S.A.";
const order = (reference: string | null, quantity: number, day: number | null = 16): TTagSellOrder => ({
  quantity,
  reference,
  requestedDeliveryDate: day === null ? null : date(day),
});

interface TStrings {
  coatingName: string;
  partDescription: string;
  reference: string;
}

const PART: TStrings = {
  coatingName: "Zincado bicromatado 15/20m",
  partDescription: "TOPE BANDEJA DE EJEMPLO Perfil 100 x 50",
  reference: "EJ-00000-XX",
};

const LONG: TStrings = {
  coatingName: "Zincado bicromatadoooooooo ooooooooooooooooo oookkkkkkkkkkkkkkk",
  partDescription: "Id 6, coating null, shape 5 descripcioooooooooooonnnnnnnnnnnnnnnnwwwwwwwwwwwwww",
  reference: "ID-8-P6-C1 123456789101112131 4151617181920 41516171819204151617181920",
};

const LABELS = [
  { name: "intermec", size: { labelLengthMm: 107, labelWidthMm: 52 } },
  { name: "tsc", size: { labelLengthMm: 100, labelWidthMm: 70 } },
];

interface TScenario {
  name: string;
  // The Cliente is the same for the whole tag, and null prints a tag without one
  clientName?: string | null;
  tagGroups: Array<{ partQuantity: number; tagQuantity: number }>;
  sellOrders: Array<TTagSellOrder>;
  part?: TTagArticle & { coatingName?: string };
}

const scenarios: Array<TScenario> = [
  { name: "one-order", sellOrders: [order("PED-26-90001", 72)], tagGroups: [{ partQuantity: 72, tagQuantity: 1 }] },
  {
    name: "two-orders-split",
    // Boxes of 30 hold A, then A and B, then B
    sellOrders: [order("PED-26-90001", 32, 11), order("PED-26-90002", 40, 20)],
    tagGroups: [
      { partQuantity: 30, tagQuantity: 2 },
      { partQuantity: 12, tagQuantity: 1 },
    ],
  },
  {
    name: "three-orders-one-box",
    sellOrders: [order("PED-26-00001", 10, 12), order("PED-26-00002", 20, 8), order("PED-26-00003", 5, 30)],
    tagGroups: [{ partQuantity: 35, tagQuantity: 1 }],
  },
  {
    name: "five-orders-one-box",
    sellOrders: [
      order("PED-26-00001", 10),
      order("PED-26-00002", 20),
      order("PED-26-00003", 5),
      order("PED-26-00004", 1),
      order("PED-26-00005", 100),
    ],
    tagGroups: [{ partQuantity: 136, tagQuantity: 1 }],
  },
  {
    name: "order-without-date",
    sellOrders: [order("CLIENT-REF", 20, null)],
    tagGroups: [{ partQuantity: 20, tagQuantity: 1 }],
  },
  {
    name: "mixed-dates-one-missing",
    sellOrders: [order("PED-26-1", 10, null), order("PED-26-2", 10, 25)],
    tagGroups: [{ partQuantity: 20, tagQuantity: 1 }],
  },
  {
    name: "medium-client-name",
    clientName: "Fabricaciones Metálicas y Componentes S.A.",
    sellOrders: [order("PED-26-1", 10)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  {
    name: "long-client-name",
    clientName: LONG_CLIENT_NAME,
    sellOrders: [order("PED-26-1", 10)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  {
    name: "no-client",
    clientName: null,
    sellOrders: [order("PED-26-1", 10)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  {
    name: "long-client-name-no-date",
    clientName: LONG_CLIENT_NAME,
    sellOrders: [order("PED-26-1", 10, null)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  { name: "order-without-reference", sellOrders: [order(null, 10)], tagGroups: [{ partQuantity: 10, tagQuantity: 1 }] },
  {
    name: "orders-with-and-without-reference",
    sellOrders: [order("PED-26-1", 4), order(null, 6)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  // A Línea del Albarán added by hand has a Cliente but no Pedido
  { name: "no-sell-order", sellOrders: [], tagGroups: [{ partQuantity: 50, tagQuantity: 1 }] },
  {
    name: "no-sell-order-no-client",
    clientName: null,
    sellOrders: [],
    tagGroups: [{ partQuantity: 50, tagQuantity: 1 }],
  },
  {
    name: "units-beyond-staged",
    // The last order takes what the staged quantities do not cover
    sellOrders: [order("PED-26-1", 5), order("PED-26-2", 5)],
    tagGroups: [{ partQuantity: 25, tagQuantity: 1 }],
  },
  {
    name: "no-coating",
    part: { partDescription: PART.partDescription, reference: PART.reference },
    sellOrders: [order("PED-26-1", 10)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  {
    name: "no-description",
    part: { coatingName: PART.coatingName, reference: PART.reference },
    sellOrders: [order("PED-26-1", 10)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  {
    name: "description-only-no-reference",
    part: { coatingName: PART.coatingName, partDescription: PART.partDescription },
    sellOrders: [order("PED-26-1", 10)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  {
    name: "long-description-short-coating",
    part: { ...PART, partDescription: LONG.partDescription },
    sellOrders: [order("PED-26-1", 10)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  {
    name: "short-description-long-coating",
    part: { ...PART, coatingName: LONG.coatingName },
    sellOrders: [order("PED-26-1", 10)],
    tagGroups: [{ partQuantity: 10, tagQuantity: 1 }],
  },
  {
    name: "everything-long",
    part: LONG,
    sellOrders: [
      order("ID-1-C1-PM1 NOMBRE APELLIDO APELLIDO APELLIDO XXXXXXXX", 10, 16),
      order("PED-2", 10, 20),
      order("PED-26-00003", 10, 22),
    ],
    tagGroups: [{ partQuantity: 30, tagQuantity: 1 }],
  },
  {
    name: "huge-quantity",
    sellOrders: [order("PED-26-1", 2000000000000000)],
    tagGroups: [{ partQuantity: 2000000000000000, tagQuantity: 1 }],
  },
  {
    name: "huge-quantities-mixed",
    sellOrders: [order("PED-26-1", 1000000), order("PED-26-2", 1000000)],
    tagGroups: [{ partQuantity: 2000000, tagQuantity: 1 }],
  },
];

for (const scenario of scenarios) {
  for (const label of LABELS) {
    await printTagPart({
      ...(scenario.part ?? PART),
      clientName: scenario.clientName === null ? undefined : (scenario.clientName ?? CLIENT_NAME),
      labelSize: label.size,
      saveHtml: true,
      sellOrders: scenario.sellOrders,
      tagGroups: scenario.tagGroups,
      tagName: `preview-tag-${scenario.name}-${label.name}`,
    });
  }
}

await closePdfBrowser();

console.log(`✅ ${scenarios.length * LABELS.length} tags written to ${path.resolve(process.env.TAGS_ROOT_PATH!)}`);
