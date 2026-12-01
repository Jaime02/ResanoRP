import fs from "node:fs/promises";
import path from "node:path";

import { IS_WINDOWS, runProcess, withTemporaryDirectory } from "@/files/printer/common";

export const GHOSTSCRIPT_COMMAND = IS_WINDOWS ? "gswin64c" : "gs";
export const GHOSTSCRIPT_ARGUMENTS = ["-q", "-dBATCH", "-dNOPAUSE", "-dSAFER"];
// The paper is A4 portrait, so a page that is wider than tall (a landscape one, or a portrait one with /Rotate 90) is
// turned to fit it instead of being rasterized at its own size
export const GHOSTSCRIPT_A4_ARGUMENTS = ["-sPAPERSIZE=a4", "-dFIXEDMEDIA", "-dPDFFitPage"];

export const POINTS_PER_INCH = 72;
export const POINTS_PER_MM = POINTS_PER_INCH / 25.4;
const PBM_HEADER_MAX_BYTES = 256;

export async function pdfToPageImages(pdf: Buffer, deviceArguments: Array<string>) {
  return withTemporaryDirectory(async (directory) => {
    await runProcess(
      GHOSTSCRIPT_COMMAND,
      [...GHOSTSCRIPT_ARGUMENTS, ...deviceArguments, `-sOutputFile=${path.join(directory, "page-%04d")}`, "-"],
      { input: pdf },
    );
    const pageFileNames = (await fs.readdir(directory)).sort();
    return Promise.all(pageFileNames.map(async (fileName) => fs.readFile(path.join(directory, fileName))));
  });
}

// A raw PBM (P4) is a text header with the size in dots, then the rows, each padded to whole bytes
export function parsePbm(pbm: Buffer) {
  const header = /^P4\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s/.exec(pbm.toString("latin1", 0, PBM_HEADER_MAX_BYTES));
  if (header === null) throw new Error("Ghostscript did not write a raw PBM");
  const [{ length }, width, height] = header;
  return { bits: pbm.subarray(length), bytesPerRow: Math.ceil(Number(width) / 8), height: Number(height) };
}
