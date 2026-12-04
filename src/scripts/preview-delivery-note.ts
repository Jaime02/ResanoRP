import { execSync } from "node:child_process";
import path from "node:path";

import { closePdfBrowser } from "@/files";
import { printDeliveryNote } from "@/files/delivery-note";
import {
  PREVIEW_CLIENT,
  PREVIEW_COMPANY,
  PREVIEW_LINES,
  PREVIEW_LONG_CLIENT,
  PREVIEW_LONG_LINES,
} from "@/scripts/preview-sales-document-data";

execSync("bun run build:css", { stdio: "ignore" });

const company = { ...PREVIEW_COMPANY, taxId: null };

const sellOrderNotes = [{ id: 1, notes: "Entregar junto al pedido anterior", reference: "PED260001" }];

await printDeliveryNote({
  client: PREVIEW_CLIENT,
  company,
  deliveryDate: "11/09/2026",
  deliveryMethodName: "Nuestros medios",
  deliveryNoteId: 8064,
  lines: PREVIEW_LINES,
  saveHtml: true,
  sellOrderNotes,
  withPrices: true,
});

await printDeliveryNote({
  client: PREVIEW_LONG_CLIENT,
  company,
  deliveryDate: "11/09/2026",
  deliveryMethodName: "Transporte contratado por el cliente con recogida en fábrica antes de las 14:00",
  deliveryNoteId: 999999,
  lines: PREVIEW_LONG_LINES,
  saveHtml: true,
  sellOrderNotes,
  withPrices: true,
});

// 40 lines over two copies: the header has to repeat on every page and the footer close each copy.
await printDeliveryNote({
  client: PREVIEW_CLIENT,
  company,
  copies: 2,
  deliveryDate: "11/09/2026",
  deliveryMethodName: "Nuestros medios",
  deliveryNoteId: 8064,
  lines: Array.from({ length: 40 }, (_, index) => ({ ...PREVIEW_LINES[index % PREVIEW_LINES.length], id: index + 1 })),
  withPrices: false,
  saveHtml: true,
  sellOrderNotes,
});

await closePdfBrowser();

console.log(`✅ Delivery Notes written to ${path.resolve(process.env.DELIVERY_NOTE_ROOT_PATH!)}`);
