import { pdfToBrotherLaser } from "@/files/printer/brother";
import { PING_TIMEOUT_MS, PRINT_TIMEOUT_MS, traceStep } from "@/files/printer/common";
import type { TPrinterConnection } from "@/files/printer/common";
import { pingIpp, printOnIpp } from "@/files/printer/ipp";
import { pdfToIntermecDirectProtocol, pdfToTspl, sendToRawPort } from "@/files/printer/label";
import { pingShare, printOnShare } from "@/files/printer/share";
import { PrinterKind } from "@/types/printer";

export async function printPdfOnPrinter(printer: TPrinterConnection, pdf: Buffer) {
  switch (printer.kind) {
    case PrinterKind.Ipp:
      await traceStep("convert and send", async () => printOnIpp(printer.address, pdf));
      return;
    case PrinterKind.IntermecShare: {
      const job = await traceStep("convert", async () => pdfToIntermecDirectProtocol(printer, pdf));
      await traceStep("send", async () => printOnShare(printer, job));
      return;
    }
    case PrinterKind.BrotherShare: {
      const job = await traceStep("convert", async () => pdfToBrotherLaser(pdf));
      await traceStep("send", async () => printOnShare(printer, job));
      return;
    }
    case PrinterKind.TscRaw: {
      const job = await traceStep("convert", async () => pdfToTspl(printer, pdf));
      await traceStep("send", async () => sendToRawPort(printer.address, job, PRINT_TIMEOUT_MS));
      return;
    }
    // The column is plain text, so a seeded typo must fail instead of reporting a job that was never sent
    default:
      throw new Error(`Unknown printer kind ${String(printer.kind)}`);
  }
}

// An IPP printer is asked for its state, a share for its queue, which also checks the user and the password, and a raw
// port only has to take a connection
export async function pingPrinter(printer: TPrinterConnection) {
  if (printer.kind === PrinterKind.Ipp) {
    await pingIpp(printer.address);
    return;
  }
  if (printer.kind === PrinterKind.TscRaw) {
    await sendToRawPort(printer.address, Buffer.alloc(0), PING_TIMEOUT_MS);
    return;
  }
  await pingShare(printer);
}
