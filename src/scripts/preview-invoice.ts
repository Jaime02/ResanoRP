import { execSync } from "node:child_process";
import path from "node:path";

import { closePdfBrowser } from "@/files";
import { printInvoice } from "@/files/invoice";
import type { TInvoiceDocumentDeliveryNote } from "@/files/invoice";
import type { TSalesDocumentLine } from "@/files/sales-document";
import {
  PREVIEW_CLIENT,
  PREVIEW_COMPANY,
  PREVIEW_LINES,
  PREVIEW_LONG_CLIENT,
  PREVIEW_LONG_LINES,
} from "@/scripts/preview-sales-document-data";

execSync("bun run build:css", { stdio: "ignore" });

const withVat = (lines: Array<TSalesDocumentLine>, vatPercentages: Array<number>) =>
  lines.map((line, index) => ({ ...line, vatPercentage: vatPercentages[index] }));

const lines = withVat(PREVIEW_LINES, [21, 21, 21, 21, 10, 0]);

const deliveryNotes: Array<TInvoiceDocumentDeliveryNote> = [
  { deliveryDate: "11/09/2026", id: 8064, lines: lines.slice(0, 3) },
  { deliveryDate: "14/09/2026", id: 8071, lines: lines.slice(3) },
];

await printInvoice({
  bankAccount: "ES0000000000000000000000",
  client: PREVIEW_CLIENT,
  company: PREVIEW_COMPANY,
  date: "30/09/2026",
  deliveryNotes,
  dueDate: "14/11/2026",
  footnote: null,
  invoiceId: 1001,
  paymentMethodName: "Transferencia 45 días",
  saveHtml: true,
});

await printInvoice({
  bankAccount: "ES0000000000000000000000",
  client: PREVIEW_LONG_CLIENT,
  company: PREVIEW_COMPANY,
  date: null,
  deliveryNotes: [{ deliveryDate: null, id: 999999, lines: withVat(PREVIEW_LONG_LINES.slice(0, 2), [21, 4]) }],
  dueDate: null,
  footnote:
    "Operación sujeta a la cláusula de pago aplazado acordada con el cliente.\nRecargo de equivalencia no aplicable. Inscrita en el Registro Mercantil de Ejemplo, tomo 0000, folio 00, hoja XX-00000.",
  invoiceId: 999999,
  paymentMethodName: "Confirming a 90 días fecha factura con vencimientos los días 5 y 20 de cada mes",
  saveHtml: true,
});

// 6 delivery notes of 8 lines: headers repeat per page and the footer must stay in one piece.
await printInvoice({
  bankAccount: null,
  client: PREVIEW_CLIENT,
  company: PREVIEW_COMPANY,
  date: "30/09/2026",
  deliveryNotes: Array.from({ length: 6 }, (_, noteIndex) => ({
    deliveryDate: "11/09/2026",
    id: 9000 + noteIndex,
    lines: Array.from({ length: 8 }, (_, lineIndex) => ({
      ...lines[lineIndex % lines.length],
      id: noteIndex * 8 + lineIndex + 1,
    })),
  })),
  dueDate: "14/11/2026",
  footnote: null,
  invoiceId: 1003,
  paymentMethodName: null,
  saveHtml: true,
});

await closePdfBrowser();

console.log(`✅ Invoices written to ${path.resolve(process.env.INVOICE_ROOT_PATH!)}`);
