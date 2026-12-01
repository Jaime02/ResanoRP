import { PING_TIMEOUT_MS, PRINT_JOB_OWNER, PRINT_TIMEOUT_MS, runProcess } from "@/files/printer/common";
import { GHOSTSCRIPT_A4_ARGUMENTS, GHOSTSCRIPT_ARGUMENTS, GHOSTSCRIPT_COMMAND } from "@/files/printer/ghostscript";

// The network printers only accept raster, and only 8-bit gray ("sgray_8" is CUPS_CSPACE_SW, 18) at 600 dpi
export const RASTER_DPI = 600;
export const CUPS_GRAY_COLOR_SPACE = 18;
export const RASTER_BITS_PER_COLOR = 8;

export const IPP_PORT = 631;
export const IPP_PATH = "/ipp/print";
export const IPP_VERSION_1_1 = [0x01, 0x01];
export const IPP_PRINT_JOB = [0x00, 0x02];
export const IPP_GET_PRINTER_ATTRIBUTES = [0x00, 0x0b];
const IPP_REQUEST_ID = [0, 0, 0, 1];
const IPP_OPERATION_ATTRIBUTES_TAG = 0x01;
export const IPP_END_OF_ATTRIBUTES_TAG = 0x03;
const IPP_NAME_TAG = 0x42;
const IPP_CHARSET_TAG = 0x47;
const IPP_NATURAL_LANGUAGE_TAG = 0x48;
const IPP_URI_TAG = 0x45;
const IPP_MIME_MEDIA_TYPE_TAG = 0x49;
export const IPP_FIRST_ERROR_STATUS = 0x0100;
export const PWG_RASTER_MIME_TYPE = "image/pwg-raster";

async function pdfToPwgRaster(pdf: Buffer) {
  return runProcess(
    GHOSTSCRIPT_COMMAND,
    [
      ...GHOSTSCRIPT_ARGUMENTS,
      ...GHOSTSCRIPT_A4_ARGUMENTS,
      "-sDEVICE=pwgraster",
      `-r${RASTER_DPI}`,
      `-dcupsColorSpace=${CUPS_GRAY_COLOR_SPACE}`,
      `-dcupsBitsPerColor=${RASTER_BITS_PER_COLOR}`,
      "-sOutputFile=-",
      "-",
    ],
    { input: pdf },
  );
}

function ippLengthPrefixed(value: string) {
  const valueBuffer = Buffer.from(value);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(valueBuffer.length);
  return Buffer.concat([length, valueBuffer]);
}

function ippAttribute(tag: number, name: string, value: string) {
  return Buffer.concat([Buffer.from([tag]), ippLengthPrefixed(name), ippLengthPrefixed(value)]);
}

function buildIppRequest(
  operation: Array<number>,
  address: string,
  operationAttributes: Array<Buffer<ArrayBuffer>>,
  body: Buffer<ArrayBuffer> = Buffer.alloc(0),
) {
  return Buffer.concat([
    Buffer.from([...IPP_VERSION_1_1, ...operation, ...IPP_REQUEST_ID, IPP_OPERATION_ATTRIBUTES_TAG]),
    ippAttribute(IPP_CHARSET_TAG, "attributes-charset", "utf-8"),
    ippAttribute(IPP_NATURAL_LANGUAGE_TAG, "attributes-natural-language", "en"),
    ippAttribute(IPP_URI_TAG, "printer-uri", `ipp://${address}:${IPP_PORT}${IPP_PATH}`),
    ippAttribute(IPP_NAME_TAG, "requesting-user-name", PRINT_JOB_OWNER),
    ...operationAttributes,
    Buffer.from([IPP_END_OF_ATTRIBUTES_TAG]),
    body,
  ]);
}

async function sendIppRequest(address: string, request: Buffer<ArrayBuffer>, timeoutMs: number) {
  const response = await fetch(`http://${address}:${IPP_PORT}${IPP_PATH}`, {
    body: new Uint8Array(request),
    headers: { "Content-Type": "application/ipp" },
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`The printer answered with HTTP ${response.status}`);
  }
  const ippStatus = Buffer.from(await response.arrayBuffer()).readUInt16BE(2);
  if (ippStatus >= IPP_FIRST_ERROR_STATUS) {
    throw new Error(`The printer answered with IPP status 0x${ippStatus.toString(16)}`);
  }
}

export async function printOnIpp(address: string, pdf: Buffer) {
  const request = buildIppRequest(
    IPP_PRINT_JOB,
    address,
    [ippAttribute(IPP_MIME_MEDIA_TYPE_TAG, "document-format", PWG_RASTER_MIME_TYPE)],
    await pdfToPwgRaster(pdf),
  );
  await sendIppRequest(address, request, PRINT_TIMEOUT_MS);
}

export async function pingIpp(address: string) {
  await sendIppRequest(address, buildIppRequest(IPP_GET_PRINTER_ATTRIBUTES, address, []), PING_TIMEOUT_MS);
}
