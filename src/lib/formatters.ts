/// <reference lib="es2023.intl" />
import { APP_TIME_ZONE } from "@/lib/dates";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";
import { INACTIVE_MATERIAL_DELETED_MESSAGE, INACTIVE_RAW_MATERIAL_DELETED_MESSAGE } from "@/messages/material";
import { MATERIAL_LOT_QUANTITY_MESSAGE } from "@/messages/material-lot";
import { MILLIMETERS_SUFFIX } from "@/messages/printer";
import type { MaterialLotUnit } from "@/types/material-lot";
import { isSharePrinterKind } from "@/types/printer";
import type { PrinterKind } from "@/types/printer";

const priceFormatters = new Map<number, Intl.NumberFormat>();

function getPriceFormatter(decimals: number): Intl.NumberFormat {
  let formatter = priceFormatters.get(decimals);
  if (!formatter) {
    formatter = new Intl.NumberFormat("es-ES", {
      currency: "EUR",
      maximumFractionDigits: decimals,
      minimumFractionDigits: Math.min(2, decimals),
      style: "currency",
    });
    priceFormatters.set(decimals, formatter);
  }
  return formatter;
}

export enum DateFormat {
  Date = "date",
  Datetime = "datetime",
  DatetimeSeconds = "datetime-seconds",
}

// Built once: toLocaleString with options builds a formatter per call, ~25 times slower over a long table
const dateFormatters = new Map(
  Object.values(DateFormat).map((format) => [
    format,
    new Intl.DateTimeFormat("es-ES", {
      day: "2-digit",
      month: "2-digit",
      timeZone: APP_TIME_ZONE,
      year: "numeric",
      ...(format !== DateFormat.Date && { hour: "2-digit", hour12: false, minute: "2-digit" }),
      ...(format === DateFormat.DatetimeSeconds && { second: "2-digit" }),
    }),
  ]),
);

export function formatPartDimension(part?: { width?: string | null; length?: string | null }): string {
  if (!part) {
    return "";
  }
  return `${part.width ?? ""}${part.length != null ? ` x ${part.length}` : ""}`;
}

export function formatPrice(
  price: number | string | null,
  { replaceNBSP = false, decimals = 3 }: { replaceNBSP?: boolean; decimals?: number } = {},
): string {
  if (price === null) {
    return "";
  }
  // Intl formats a numeric string in full, while a number loses the cents of a large amount
  const formatted = getPriceFormatter(decimals).format(price as Intl.StringNumericLiteral);
  return replaceNBSP ? formatted.replace(/\s/g, " ") : formatted;
}

export function maskBankAccount(bankAccount: string): string {
  const characters = bankAccount.replace(/\s/g, "");
  const maskedCharacters = "*".repeat(Math.max(characters.length - 4, 0)) + characters.slice(-4);
  return maskedCharacters.match(/.{1,4}/g)?.join(" ") ?? maskedCharacters;
}

export function formatPricePerKilo(price: number | string | null): string {
  if (price === null) {
    return "";
  }
  return `${formatPrice(price)} / kg`;
}

export function formatDate(dateInput: string | Date | null, format: DateFormat = DateFormat.Date): string | null {
  if (dateInput === null || dateInput === "") {
    return null;
  }

  const date = new Date(dateInput);
  if (isNaN(date.getTime())) {
    void log(LoggerLevels.error, LogMessages.invalidDate, { dateInput: dateInput.toString() });
    return null;
  }

  return dateFormatters.get(format)!.format(date);
}

export function formatPartUnits(quantity: number): string {
  return `${quantity} ${quantity === 1 ? "unidad" : "unidades"}`;
}

export function formatPendingQuantity({ pendingQuantity, quantity }: { pendingQuantity: number; quantity: number }) {
  return pendingQuantity === quantity ? String(quantity) : `${pendingQuantity}/${quantity}`;
}

export function formatMillimeters(value: string): string {
  return `${value}${MILLIMETERS_SUFFIX}`;
}

export function formatMaterial({ width, rawMaterialName }: { width: string; rawMaterialName?: string | null }): string {
  return rawMaterialName != null ? `${width} | ${rawMaterialName}` : width;
}

// An inactive Material is still shown where it is already used, but it can no longer be picked
export function formatInactiveMaterialMessage(material: {
  deletedAt: Date | null;
  rawMaterial?: { deletedAt: Date | null } | null;
}): string | null {
  // The Materia prima first, as a Material of a deleted one stays inactive even once the Material is restored
  if (material.rawMaterial?.deletedAt != null) {
    return INACTIVE_RAW_MATERIAL_DELETED_MESSAGE;
  }
  if (material.deletedAt !== null) {
    return INACTIVE_MATERIAL_DELETED_MESSAGE;
  }
  return null;
}

export function formatClientError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      message: error.message,
      name: error.name,
      stack: error.stack,
    };
  }

  if (typeof error === "object" && error !== null) {
    return error as Record<string, unknown>;
  }

  return { message: String(error) };
}

// A share is written as Windows writes it, \\address\share
export function formatPrinterAddress(printer: { kind: PrinterKind; address: string; shareName: string | null }) {
  return isSharePrinterKind(printer.kind) ? `\\\\${printer.address}\\${printer.shareName ?? ""}` : printer.address;
}

export const MATERIAL_LOT_LABEL_SEPARATOR = " · ";

// A Colada used without taking stock shows only the Colada, unless it has none and the quantity is all there is to show
export function formatUsedMaterialLot(materialLot: { heat: string | null; unit: MaterialLotUnit }, taken: number) {
  return [
    materialLot.heat,
    taken === 0 && materialLot.heat !== null ? null : MATERIAL_LOT_QUANTITY_MESSAGE(taken, materialLot.unit),
  ]
    .filter((part) => part !== null)
    .join(MATERIAL_LOT_LABEL_SEPARATOR);
}

export function formatMaterialLot(materialLot: {
  heat: string | null;
  materialName: string;
  remaining: number;
  unit: MaterialLotUnit;
}): string {
  return [
    materialLot.heat,
    materialLot.materialName,
    MATERIAL_LOT_QUANTITY_MESSAGE(materialLot.remaining, materialLot.unit),
  ]
    .filter((part) => part !== null)
    .join(MATERIAL_LOT_LABEL_SEPARATOR);
}

export function formatMaterialLotStock(materialLot: {
  heat: string | null;
  receivedAt: Date;
  receivedQuantity: number;
  remaining: number;
  unit: MaterialLotUnit;
}): string {
  return [
    materialLot.heat,
    `${materialLot.remaining}/${MATERIAL_LOT_QUANTITY_MESSAGE(materialLot.receivedQuantity, materialLot.unit)}`,
    formatDate(materialLot.receivedAt),
  ]
    .filter((part) => part !== null)
    .join(MATERIAL_LOT_LABEL_SEPARATOR);
}
