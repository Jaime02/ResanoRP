import net from "node:net";

import type { TPrinterConnection } from "@/files/printer/common";
import { parsePbm, pdfToPageImages, POINTS_PER_MM } from "@/files/printer/ghostscript";

// The label printers have 203 dpi heads and take 1-bit images
export const LABEL_DPI = 203;
export const INTERMEC_IMAGE_NAME = "RESANORP.1";

// The TSC label printer reads TSPL on the raw port of its network card
export const RAW_PRINT_PORT = 9100;
export const TSPL_BITMAP_OVERWRITE = 0;

// Direct Protocol keeps the layout of a label for the next one, so each label starts and ends by clearing it. The
// bytes of the image follow the CR of the line that announces them: a LF after it would be read as their first byte
function intermecDirectProtocolLabel(pcx: Buffer) {
  return Buffer.concat([
    Buffer.from(`CLL\r\nIMAGE LOAD "${INTERMEC_IMAGE_NAME}",${pcx.length},""\r`),
    pcx,
    Buffer.from(`\r\nPP 0,0\r\nPM "${INTERMEC_IMAGE_NAME}"\r\nPF\r\nREMOVE IMAGE "${INTERMEC_IMAGE_NAME}"\r\nCLL\r\n`),
  ]);
}

function getLabelSize(printer: TPrinterConnection) {
  if (printer.labelWidthMm === null || printer.labelLengthMm === null) {
    throw new Error("The label printer has no label size");
  }
  return { labelLengthMm: printer.labelLengthMm, labelWidthMm: printer.labelWidthMm };
}

// Each page becomes the 1-bit image of one label, scaled to the labels the printer has loaded. The printer prints
// across their width, so Ghostscript turns a page that is wider than tall to fit them
async function pdfToLabelImages(printer: TPrinterConnection, pdf: Buffer, device: string) {
  const { labelWidthMm, labelLengthMm } = getLabelSize(printer);
  return pdfToPageImages(pdf, [
    `-sDEVICE=${device}`,
    `-r${LABEL_DPI}`,
    `-dDEVICEWIDTHPOINTS=${labelWidthMm * POINTS_PER_MM}`,
    `-dDEVICEHEIGHTPOINTS=${labelLengthMm * POINTS_PER_MM}`,
    "-dFIXEDMEDIA",
    "-dPDFFitPage",
  ]);
}

export async function pdfToIntermecDirectProtocol(printer: TPrinterConnection, pdf: Buffer) {
  const pcxPages = await pdfToLabelImages(printer, pdf, "pcxmono");
  return Buffer.concat(pcxPages.map(intermecDirectProtocolLabel));
}

// TSPL marks a dot to print with a 0 bit, the opposite of PBM. The gap between labels is not sent, so the printer keeps
// the one it was calibrated with
function labelImagesToTspl(printer: TPrinterConnection, pbmPages: Array<Buffer>) {
  const { labelWidthMm, labelLengthMm } = getLabelSize(printer);
  return Buffer.concat([
    Buffer.from(`SIZE ${labelWidthMm} mm,${labelLengthMm} mm\r\n`),
    ...pbmPages.flatMap((pbm) => {
      const { bits, bytesPerRow, height } = parsePbm(pbm);
      return [
        Buffer.from(`CLS\r\nBITMAP 0,0,${bytesPerRow},${height},${TSPL_BITMAP_OVERWRITE},`),
        bits.map((byte) => ~byte & 0xff),
        Buffer.from("\r\nPRINT 1,1\r\n"),
      ];
    }),
  ]);
}

export async function pdfToTspl(printer: TPrinterConnection, pdf: Buffer) {
  return labelImagesToTspl(printer, await pdfToLabelImages(printer, pdf, "pbmraw"));
}

// Resolves once the whole job is handed to the network, as a raw port answers nothing. A ping sends an empty job
export async function sendToRawPort(address: string, job: Buffer, timeoutMs: number) {
  return new Promise<void>((resolve, reject) => {
    const socket = net.connect({ host: address, port: RAW_PRINT_PORT, timeout: timeoutMs });
    socket.on("timeout", () => socket.destroy(new Error("The printer did not answer in time")));
    socket.on("error", reject);
    socket.on("connect", () => socket.end(job, resolve));
  });
}
