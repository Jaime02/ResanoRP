// Every module of this folder runs in the mock printer container of the e2e tests too, which only mounts src/, so none
// of them may import anything that needs node_modules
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
}

export async function runProcess(
  command: string,
  args: Array<string>,
  { input, cwd, env, timeoutMs = PRINT_TIMEOUT_MS }: TRunProcessOptions = {},
) {
  return new Promise<Buffer<ArrayBuffer>>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const output: Array<Buffer> = [];
    let errorOutput = "";
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (errorOutput += chunk.toString()));
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(output));
        return;
      }
      // smbclient writes its errors, like a wrong password, to its output instead
      const message = errorOutput.trim() || Buffer.concat(output).toString().trim();
      reject(new Error(`${command} exited with code ${code}: ${message}`));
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
