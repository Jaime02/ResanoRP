import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { closePdfBrowser } from "@/files";
import { renderPendingSellOrders } from "@/files/pending-sell-orders";
import { SellOrderLineStatus } from "@/schemas/sell-order-line";

execSync("bun run build:css", { stdio: "ignore" });

const outputPath = (name: string) => path.resolve("ignore", `${name}.pdf`);

fs.mkdirSync(path.resolve("ignore"), { recursive: true });

const lines = [
  {
    description: "CASQUILLO EJ12 S/P00000 INOX.Ø30",
    id: 1,
    notes: null,
    pendingQuantity: 300,
    quantity: 300,
    reference: "1111",
    partId: 1,
    partNotes: "Revisar el chaflán antes de embalar",
    requestedDeliveryDate: "02/11/2026",
    sellOrderReference: "PED260001",
    status: SellOrderLineStatus.InProduction,
  },
  {
    description: "CASQUILLO EJ12 S/P00000 INOX.Ø30",
    id: 2,
    notes: "Entregar junto al pedido PED260001",
    pendingQuantity: 120,
    quantity: 300,
    reference: "1111",
    partId: 1,
    partNotes: "Revisar el chaflán antes de embalar",
    requestedDeliveryDate: "09/11/2026",
    sellOrderReference: "PED260002",
    status: SellOrderLineStatus.ProductionPending,
  },
  {
    description: "CILINDRO INOX Ø12x15",
    id: 3,
    notes: null,
    pendingQuantity: 16,
    quantity: 316,
    reference: "3333333",
    partId: 2,
    partNotes: null,
    requestedDeliveryDate: null,
    sellOrderReference: "PED260003",
    status: SellOrderLineStatus.Pending,
  },
  {
    description: "APOYO TOR. EJEMPLO0001 Red. Ø70 x Ø26 x 15 Zn",
    id: 4,
    notes: null,
    pendingQuantity: 48,
    quantity: 48,
    reference: "55555555",
    partId: 3,
    partNotes: null,
    requestedDeliveryDate: "16/11/2026",
    sellOrderReference: "PED260001",
    status: SellOrderLineStatus.ProductionFinished,
  },
];

await renderPendingSellOrders({
  clientName: "CLIENTE DE EJEMPLO",
  date: "26/10/2026",
  lines,
  path: outputPath("preview-pending-sell-orders"),
  saveHtml: true,
  withCheckboxes: true,
});

// Every field at the length that breaks the layout first: long descriptions and multi-line notes that
// wrap, lines without part reference and quantities wide enough to collide with the next column.
await renderPendingSellOrders({
  clientName: "CLIENTE DE EJEMPLO DE COMPONENTES INDUSTRIALES Y DERIVADOS SOCIEDAD LIMITADA UNIPERSONAL",
  date: "26/10/2026",
  lines: [
    {
      description:
        "CASQUILLO TORNEADO DE PRECISION EJ12 SEGUN PLANO P00000 REVISION C EN ACERO INOXIDABLE AISI 303 Ø30 x 45 mm CON CHAFLAN 1x45º Y ROSCA INTERIOR M12x1,75 PASANTE",
      id: 1,
      notes:
        "Embalar en cajas de 50 uds.\nEtiquetar cada caja con el nº de lote\nCertificado de material 3.1 obligatorio",
      pendingQuantity: 1234567,
      quantity: 1234567,
      reference: "A00001-REV-C-INOX-303",
      partId: 4,
      partNotes: null,
      requestedDeliveryDate: "02/11/2026",
      sellOrderReference: "PED260001-2026-REV-C",
      status: SellOrderLineStatus.InProduction,
    },
    {
      description: "SIN REFERENCIA DE ARTÍCULO",
      id: 2,
      notes: null,
      pendingQuantity: 1,
      quantity: 1,
      reference: null,
      partId: null,
      partNotes: null,
      requestedDeliveryDate: null,
      sellOrderReference: "123",
      status: SellOrderLineStatus.Pending,
    },
  ],
  path: outputPath("preview-pending-sell-orders-long"),
  saveHtml: true,
  withCheckboxes: true,
});

// 60 lines: the table header has to repeat on every page and no row can be split between pages.
await renderPendingSellOrders({
  clientName: "CLIENTE DE EJEMPLO",
  date: "26/10/2026",
  lines: Array.from({ length: 60 }, (_, index) => ({ ...lines[index % lines.length], id: index + 1 })),
  path: outputPath("preview-pending-sell-orders-pages"),
  saveHtml: true,
  withCheckboxes: false,
});

console.log(`✅ Pending Sell Orders written to ${path.resolve("ignore")}`);

await closePdfBrowser();
