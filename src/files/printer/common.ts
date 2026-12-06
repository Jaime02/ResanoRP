// Every module of this folder runs in the mock printer container of the e2e tests too, which only mounts src/, so none
// of them may import anything that needs node_modules
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { PrinterKind } from "@/types/printer";

export const PRINT_TIMEOUT_MS = 60_000;
export const PING_TIMEOUT_MS = 10_000;

export const IS_WINDOWS = process.platform === "win32";

// How the app names itself to a printer: the user of an IPP request and the title of a PJL job
export const PRINT_JOB_OWNER = "ResanoRP";

export interface TPrinterConnection {
  kind: PrinterKind;
  address: string;
  shareName: string | null;
  username: string | null;
  password: string | null;
  labelWidthMm: number | null;
  labelLengthMm: number | null;
}

interface TRunProcessOptions {
  input?: Buffer;
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  hiddenArgs?: Array<string>;
}

export const LOGGED_OUTPUT_MAX_CHARS = 2000;

// The steps of the print running in this async context, in the order they end, so the app can log where a print spends
// its time without this folder importing the logger
export const printTrace = new AsyncLocalStorage<Array<Record<string, unknown>>>();

export function traceStepSince(step: string, startedAt: number, details: Record<string, unknown> = {}) {
  printTrace.getStore()?.push({ elapsedMs: Date.now() - startedAt, step, ...details });
}

export async function traceStep<T>(step: string, run: () => Promise<T>) {
  const startedAt = Date.now();
  try {
    const result = await run();
    traceStepSince(step, startedAt, Buffer.isBuffer(result) ? { bytes: result.length } : {});
    return result;
  } catch (error) {
    traceStepSince(step, startedAt, { failed: true });
    throw error;
  }
}

export async function runProcess(
  command: string,
  args: Array<string>,
  { input, cwd, env, timeoutMs = PRINT_TIMEOUT_MS, hiddenArgs = [] }: TRunProcessOptions = {},
) {
  return new Promise<Buffer<ArrayBuffer>>((resolve, reject) => {
    const startedAt = Date.now();
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const output: Array<Buffer> = [];
    let errorOutput = "";
    let traced = false;
    const describe = () => {
      const details = {
        args: args.map((arg) => (hiddenArgs.includes(arg) ? "***" : arg)),
        command,
        elapsedMs: Date.now() - startedAt,
        inputBytes: input?.length ?? 0,
        outputBytes: output.reduce((total, chunk) => total + chunk.length, 0),
      };
      // A killed process also closes after its error
      if (!traced) printTrace.getStore()?.push({ step: "process", ...details });
      traced = true;
      return details;
    };
    // The error says which step of a print failed and how far it got, as a timeout alone names no command
    const fail = (message: string, cause?: unknown) => {
      reject(
        Object.assign(new Error(message, { cause }), {
          ...describe(),
          errorOutput: errorOutput.trim().slice(0, LOGGED_OUTPUT_MAX_CHARS),
          output: Buffer.concat(output).toString().trim().slice(0, LOGGED_OUTPUT_MAX_CHARS),
          timeoutMs,
        }),
      );
    };
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (errorOutput += chunk.toString()));
    child.on("error", (error) => fail(`${command} failed`, error));
    child.stdin.on("error", (error) => fail(`${command} did not take its input`, error));
    child.on("close", (code) => {
      if (code === 0) {
        describe();
        resolve(Buffer.concat(output));
        return;
      }
      // smbclient writes its errors, like a wrong password, to its output instead
      const message = errorOutput.trim() || Buffer.concat(output).toString().trim();
      fail(`${command} exited with code ${code}: ${message}`);
    });
    child.stdin.end(input);
  });
}

export async function withTemporaryDirectory<T>(run: (directory: string) => Promise<T>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "resanorp-print-"));
  try {
    return await run(directory);
  } finally {
    await fs.rm(directory, { force: true, recursive: true });
  }
}
