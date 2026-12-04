import type { TSalesDocumentClient, TSalesDocumentCompany, TSalesDocumentLine } from "@/files/sales-document";

export const PREVIEW_COMPANY: TSalesDocumentCompany = {
  address: "POL. IND. DE EJEMPLO, PARCELA 00, NAVE A",
  city: "CIUDAD",
  email: "contacto@example.com",
  legalName: "EMPRESA DE EJEMPLO S.A.",
  phone: "900-000000",
  postalCode: "00000",
  province: "PROVINCIA",
  taxId: "A00000000",
  website: "www.example.com",
};

export const PREVIEW_CLIENT: TSalesDocumentClient = {
  address: "POL. IND. LA MUESTRA, S/N",
  city: "VILLAEJEMPLO",
  country: null,
  id: 100001,
  legalName: "CLIENTE DE EJEMPLO, S.L.",
  postalCode: "00000",
  province: "PROVINCIA",
  taxId: "B00000000",
};

// Every field at the length that breaks the layout first: names that outgrow their box, descriptions
// that wrap onto several lines and amounts wide enough to collide with the column to their left.
export const PREVIEW_LONG_CLIENT: TSalesDocumentClient = {
  address: "POLIGONO INDUSTRIAL LA MUESTRA PARCELA 00, NAVE 0, CARRETERA DE EJEMPLO KM 00,0, S/N",
  city: "VILLAEJEMPLO DE LA SOLANA DE ABAJO",
  country: "ESPAÑA (UNION EUROPEA)",
  id: 100001123,
  legalName: "CLIENTE DE EJEMPLO DE COMPONENTES INDUSTRIALES Y DERIVADOS SOCIEDAD LIMITADA UNIPERSONAL",
  postalCode: "00000",
  province: "COMUNIDAD AUTONOMA DE EJEMPLO",
  taxId: "B00000000-ESB00000000",
};

export const PREVIEW_LINES: Array<TSalesDocumentLine> = [
  {
    description: "CASQUILLO EJ12 S/P00000 INOX.Ø30",
    id: 1,
    quantity: 300,
    reference: "1111",
    sellOrderReference: "PED260001",
    unitPrice: "0.42",
  },
  {
    description: "CASQUILLO EJ12 S/P00000 INOX.Ø30",
    id: 2,
    quantity: 300,
    reference: "22222",
    sellOrderReference: "PED260002",
    unitPrice: "0.42",
  },
  {
    description: "CILINDRO INOX Ø12x15",
    id: 3,
    quantity: 316,
    reference: "3333333",
    sellOrderReference: "PED260003",
    unitPrice: "1.15",
  },
  {
    description: "CASQ. Ø9 x Ø5 x 15 mm",
    id: 4,
    quantity: 10,
    reference: "4444444",
    sellOrderReference: "PED260004",
    unitPrice: null,
  },
  {
    description: "APOYO TOR. EJEMPLO0001 Red. Ø70 x Ø26 x 15 Zn",
    id: 5,
    quantity: 48,
    reference: "55555555",
    sellOrderReference: "PED260001",
    unitPrice: "3.5",
  },
  {
    description: "CASQUILLO BASE DE EJEMPLO INOX.",
    id: 6,
    quantity: 47,
    reference: "6666666",
    sellOrderReference: "PED260005",
    unitPrice: "2.05",
  },
];

export const PREVIEW_LONG_LINES: Array<TSalesDocumentLine> = [
  {
    description:
      "CASQUILLO TORNEADO DE PRECISION EJ12 SEGUN PLANO P00000 REVISION C EN ACERO INOXIDABLE AISI 303 Ø30 x 45 mm CON CHAFLAN 1x45º Y ROSCA INTERIOR M12x1,75 PASANTE",
    id: 1,
    quantity: 1234567,
    reference: "A00001-REV-C-INOX-303",
    sellOrderReference: "PED260001-2026-REV-C",
    unitPrice: "1234.5678",
  },
  {
    description: "SIN REFERENCIA NI PEDIDO ASOCIADO",
    id: 2,
    quantity: 1,
    reference: null,
    sellOrderReference: null,
    unitPrice: null,
  },
  {
    description:
      "ESPARRAGO ROSCADO M8x120 ZINCADO BLANCO CON SELLADO 720 HORAS EN CAMARA DE NIEBLA SALINA SEGUN NORMA ISO 9227 NSS",
    id: 3,
    quantity: 98765,
    reference: "A000002",
    sellOrderReference: "PED260003",
    unitPrice: "0.0001",
  },
];
