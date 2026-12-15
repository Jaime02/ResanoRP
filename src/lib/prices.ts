import { formatPrice } from "@/lib/formatters";

interface TPricedLine {
  quantity: number;
  unitPrice: string | null;
}

// A Línea from a Pedido de venta takes its price, so changing it also changes its Albaranes and Facturas. Unless the
// Línea has a price of its own: the one agreed when it was delivered, like in the Albaranes migrated from Prisma.
export function getDeliveryNoteLineUnitPrice(deliveryNoteLine: {
  unitPrice: string | null;
  sellOrderLine?: { partPrice: string | null } | null;
}): string | null {
  return deliveryNoteLine.unitPrice ?? deliveryNoteLine.sellOrderLine?.partPrice ?? null;
}

// Compared as numbers, as the same price can be typed with more trailing zeros
export function isSamePrice(price: string | null, otherPrice: string | null): boolean {
  return price === null || otherPrice === null ? price === otherPrice : Number(price) === Number(otherPrice);
}

export function getUnpricedDeliveryNoteIds(
  deliveryNotes: Array<{
    id: number;
    deliveryNoteLines: Array<Parameters<typeof getDeliveryNoteLineUnitPrice>[0]>;
  }>,
): Array<number> {
  return deliveryNotes
    .filter((deliveryNote) =>
      deliveryNote.deliveryNoteLines.some(
        (deliveryNoteLine) => getDeliveryNoteLineUnitPrice(deliveryNoteLine) === null,
      ),
    )
    .map((deliveryNote) => deliveryNote.id)
    .sort((a, b) => a - b);
}

// BigInt division truncates toward zero, so an odd number of halves is taken one further from zero
function divideRoundingHalvesAway(dividend: bigint, divisor: bigint): bigint {
  const halves = (dividend * 2n) / divisor;
  return (halves + (halves % 2n)) / 2n;
}

// Amounts are added up as whole cents. Prices are stored with any number of decimals, and multiplying them as
// floating point numbers lands just below the halves (1.005 becomes 1.00), so the displayed totals would not match
// the sum of the displayed amounts. They are BigInt so that no size of amount loses cents
export function getLineTotalInCents({ unitPrice, quantity }: TPricedLine): bigint | null {
  // A form passes a number still being typed, like "-" or ",", and a lone "-" as the quantity is NaN
  if (unitPrice === null || !/\d/.test(unitPrice) || !Number.isInteger(quantity)) return null;
  const [integerDigits, fractionDigits = ""] = unitPrice.split(".");
  const scale = 10n ** BigInt(fractionDigits.length);
  return divideRoundingHalvesAway(BigInt(integerDigits + fractionDigits) * BigInt(quantity) * 100n, scale);
}

export function getLinesTotalInCents(lines: Array<TPricedLine>): bigint {
  return lines.reduce((accumulated, line) => accumulated + (getLineTotalInCents(line) ?? 0n), 0n);
}

interface TVatLine extends TPricedLine {
  vatPercentage: number;
}

export interface TVatBreakdownItem {
  vatPercentage: number;
  taxableBaseInCents: bigint;
  vatInCents: bigint;
}

// The VAT is rounded once for each rate, which is how the invoices state it, instead of once for each line
export function getVatBreakdown(lines: Array<TVatLine>): Array<TVatBreakdownItem> {
  const taxableBaseByVatPercentage = new Map<number, bigint>();
  for (const line of lines) {
    const taxableBaseInCents = taxableBaseByVatPercentage.get(line.vatPercentage) ?? 0n;
    taxableBaseByVatPercentage.set(line.vatPercentage, taxableBaseInCents + (getLineTotalInCents(line) ?? 0n));
  }
  return [...taxableBaseByVatPercentage]
    .map(([vatPercentage, taxableBaseInCents]) => ({
      taxableBaseInCents,
      vatInCents: divideRoundingHalvesAway(taxableBaseInCents * BigInt(vatPercentage), 100n),
      vatPercentage,
    }))
    .sort((a, b) => b.vatPercentage - a.vatPercentage);
}

export function getTotalWithVatInCents(lines: Array<TVatLine>): bigint {
  return getVatBreakdown(lines).reduce(
    (accumulated, item) => accumulated + item.taxableBaseInCents + item.vatInCents,
    0n,
  );
}

export function centsToDecimal(cents: bigint): string {
  const digits = String(cents).replace("-", "").padStart(3, "0");
  return `${cents < 0n ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

export function formatCents(cents: bigint | null): string {
  return formatPrice(cents === null ? null : centsToDecimal(cents), { decimals: 2 });
}
