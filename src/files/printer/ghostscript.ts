import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  IS_WINDOWS,
  LOGGED_OUTPUT_MAX_CHARS,
  PRINT_TIMEOUT_MS,
  runProcess,
  traceStepSince,
  withTemporaryDirectory,
} from "@/files/printer/common";

export const GHOSTSCRIPT_COMMAND = IS_WINDOWS ? "gswin64c" : "gs";
export const GHOSTSCRIPT_ARGUMENTS = ["-q", "-dBATCH", "-dNOPAUSE", "-dSAFER"];
// The paper is A4 portrait, so a page that is wider than tall (a landscape one, or a portrait one with /Rotate 90) is
// turned to fit it instead of being rasterized at its own size
export const GHOSTSCRIPT_A4_ARGUMENTS = ["-sPAPERSIZE=a4", "-dFIXEDMEDIA", "-dPDFFitPage"];

export const POINTS_PER_INCH = 72;
export const POINTS_PER_MM = POINTS_PER_INCH / 25.4;
const PBM_HEADER_MAX_BYTES = 256;

export const GHOSTSCRIPT_KEPT_RUNNING_STEP = "ghostscript kept running";
const PAGE_FILE_PREFIX = "page-";
const JOB_DONE = "RESANORP-JOB-DONE";
const JOB_FAILED = "RESANORP-JOB-FAILED";
const JOB_RESULT_PATTERN = new RegExp(`${JOB_DONE}|${JOB_FAILED}`);

async function readPageImages(directory: string) {
  const pageFileNames = (await fs.readdir(directory)).filter((fileName) => fileName.startsWith(PAGE_FILE_PREFIX));
  // A running Ghostscript numbers the pages on from its earlier jobs, so page-10000 must come after page-9999
  const inPageOrder = pageFileNames.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return Promise.all(inPageOrder.map(async (fileName) => fs.readFile(path.join(directory, fileName))));
}

async function pdfToPageImagesOnce(pdf: Buffer, deviceArguments: Array<string>) {
  return withTemporaryDirectory(async (directory) => {
    await runProcess(
      GHOSTSCRIPT_COMMAND,
      [
        ...GHOSTSCRIPT_ARGUMENTS,
        ...deviceArguments,
        `-sOutputFile=${path.join(directory, `${PAGE_FILE_PREFIX}%04d`)}`,
        "-",
      ],
      { input: pdf },
    );
    return readPageImages(directory);
  });
}

// PostScript strings take forward slashes on Windows too, and a parenthesis would end the string
const toPostScriptPath = (filePath: string) => filePath.replaceAll("\\", "/").replaceAll(/([()])/g, "\\$1");

interface TGhostscriptServer {
  child: ChildProcessWithoutNullStreams;
  directory: string;
  output: string;
  errorOutput: string;
  queue: Promise<unknown>;
  isStopped: boolean;
  onResult?: (result: string) => void;
}

const ghostscriptServers = new Map<string, Promise<TGhostscriptServer>>();

// SAFER only lets it read and write its own folder. Windows' Ghostscript needs the * to match the files in it, and the
// long name of the folder, as it does not match a short one like ADMINI~1
async function startGhostscriptServer(deviceArguments: Array<string>): Promise<TGhostscriptServer> {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "resanorp-ghostscript-")));
  const permitted = `${toPostScriptPath(directory)}/*`;
  const child = spawn(GHOSTSCRIPT_COMMAND, [
    "-q",
    "-dNOPAUSE",
    "-dSAFER",
    `--permit-file-read=${permitted}`,
    `--permit-file-write=${permitted}`,
    ...deviceArguments,
    `-sOutputFile=${toPostScriptPath(directory)}/start-%04d`,
  ]);
  const server: TGhostscriptServer = {
    child,
    directory,
    errorOutput: "",
    isStopped: false,
    output: "",
    queue: Promise.resolve(),
  };
  child.stdout.on("data", (chunk: Buffer) => {
    server.output += chunk.toString();
    const result = JOB_RESULT_PATTERN.exec(server.output);
    if (result === null) return;
    server.output = "";
    server.onResult?.(result[0]);
  });
  // Kept for the error of a failed job, like a folder SAFER does not let it write to
  child.stderr.on("data", (chunk: Buffer) => {
    server.errorOutput = (server.errorOutput + chunk.toString()).slice(-LOGGED_OUTPUT_MAX_CHARS);
  });
  // A Ghostscript that is missing or exited fails the job it had, and the next job starts a new one
  child.stdin.on("error", () => undefined);
  const stop = () => {
    server.isStopped = true;
    server.onResult?.(GHOSTSCRIPT_EXITED);
    void fs.rm(directory, { force: true, recursive: true });
  };
  child.on("error", stop);
  child.on("close", stop);
  return server;
}

const GHOSTSCRIPT_EXITED = "Ghostscript exited";

async function runOnGhostscriptServer(server: TGhostscriptServer, pdf: Buffer) {
  // A job that waited behind one that stopped it, or a Ghostscript that never started, fails at once instead of waiting
  // for the timeout
  if (server.isStopped) throw new Error(GHOSTSCRIPT_EXITED);
  const job = await fs.mkdtemp(path.join(server.directory, "job-"));
  try {
    const input = path.join(job, "input.pdf");
    await fs.writeFile(input, pdf);
    server.errorOutput = "";
    const result = await new Promise<string>((resolve) => {
      const timeout = setTimeout(() => resolve("Ghostscript did not answer in time"), PRINT_TIMEOUT_MS);
      server.onResult = (jobResult) => {
        clearTimeout(timeout);
        server.onResult = undefined;
        resolve(jobResult);
      };
      if (server.isStopped) {
        server.onResult(GHOSTSCRIPT_EXITED);
        return;
      }
      server.child.stdin.write(
        `<< /OutputFile (${toPostScriptPath(job)}/${PAGE_FILE_PREFIX}%04d) >> setpagedevice ` +
          `{ (${toPostScriptPath(input)}) run } stopped { (${JOB_FAILED}) } { (${JOB_DONE}) } ifelse print flush\n`,
      );
    });
    const pages = result === JOB_DONE ? await readPageImages(job) : [];
    if (pages.length === 0) {
      const reason = result === JOB_DONE ? "Ghostscript wrote no page" : result;
      throw new Error(server.errorOutput.trim() === "" ? reason : `${reason}: ${server.errorOutput.trim()}`);
    }
    return pages;
  } finally {
    // After a timeout Windows refuses to remove the PDF Ghostscript still holds open, and that error would replace the
    // real one. The folder goes with the rest of its own once it exits
    await fs.rm(job, { force: true, recursive: true }).catch(() => undefined);
  }
}

// Starting Ghostscript took about 190 ms of a label on the Windows server and the page about 10, so a Ghostscript for
// each set of device arguments stays running and takes their jobs one at a time
async function getGhostscriptServer(deviceArguments: Array<string>) {
  const key = deviceArguments.join(" ");
  const current = ghostscriptServers.get(key);
  const server = await current?.catch(() => undefined);
  if (server !== undefined && !server.isStopped) return server;
  // Jobs that found the same stopped one share the new one
  if (ghostscriptServers.get(key) === current) ghostscriptServers.set(key, startGhostscriptServer(deviceArguments));
  return ghostscriptServers.get(key)!;
}

async function pdfToPageImagesOnServer(pdf: Buffer, deviceArguments: Array<string>) {
  const server = await getGhostscriptServer(deviceArguments);
  const job = server.queue.then(async () => runOnGhostscriptServer(server, pdf));
  server.queue = job.catch(() => undefined);
  try {
    return await job;
  } catch (error) {
    // Its state is unknown after a failed job, so the next job gets a new one
    server.isStopped = true;
    server.child.kill();
    throw error;
  }
}

// A job the running Ghostscript fails is converted again by a Ghostscript of its own, so a print never depends on it
export async function pdfToPageImages(pdf: Buffer, deviceArguments: Array<string>) {
  const startedAt = Date.now();
  try {
    const pages = await pdfToPageImagesOnServer(pdf, deviceArguments);
    traceStepSince(GHOSTSCRIPT_KEPT_RUNNING_STEP, startedAt, { pages: pages.length });
    return pages;
  } catch (error) {
    traceStepSince(GHOSTSCRIPT_KEPT_RUNNING_STEP, startedAt, { error: String(error), failed: true });
    return pdfToPageImagesOnce(pdf, deviceArguments);
  }
}

// A raw PBM (P4) is a text header with the size in dots, then the rows, each padded to whole bytes
export function parsePbm(pbm: Buffer) {
  const header = /^P4\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s/.exec(pbm.toString("latin1", 0, PBM_HEADER_MAX_BYTES));
  if (header === null) throw new Error("Ghostscript did not write a raw PBM");
  const [{ length }, width, height] = header;
  return { bits: pbm.subarray(length), bytesPerRow: Math.ceil(Number(width) / 8), height: Number(height) };
}
