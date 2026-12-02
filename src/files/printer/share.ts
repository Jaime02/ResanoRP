import fs from "node:fs/promises";
import path from "node:path";

import {
  IS_WINDOWS,
  PING_TIMEOUT_MS,
  PRINT_TIMEOUT_MS,
  runProcess,
  traceStepSince,
  withTemporaryDirectory,
} from "@/files/printer/common";
import type { TPrinterConnection } from "@/files/printer/common";
import { PRINTER_HOST_PATTERN, PRINTER_SHARE_NAME_PATTERN } from "@/types/printer";

const MS_PER_SECOND = 1000;

export const SHARE_JOB_FILE_NAME = "resanorp.prn";

// smbclient reads the password from PASSWD, so it never shows up in the arguments of the process. Without one, -N
// keeps it from waiting for it on its input
async function runSmbClient(printer: TPrinterConnection, command: string, timeoutMs: number, cwd?: string) {
  if (printer.shareName === null) throw new Error("The printer has no share name");
  return runProcess(
    "smbclient",
    [
      `//${printer.address}/${printer.shareName}`,
      "-m",
      "SMB3",
      "-t",
      String(Math.ceil(timeoutMs / MS_PER_SECOND)),
      ...(printer.username === null ? [] : ["-U", printer.username]),
      ...(printer.password === null ? ["-N"] : []),
      "-c",
      command,
    ],
    { cwd, env: printer.password === null ? {} : { PASSWD: printer.password }, timeoutMs },
  );
}

// Checked again here, as a printer saved before the patterns were tightened may hold an operator of cmd.exe
function getWindowsSharePath(printer: TPrinterConnection) {
  if (printer.shareName === null) throw new Error("The printer has no share name");
  if (!PRINTER_HOST_PATTERN.test(printer.address) || !PRINTER_SHARE_NAME_PATTERN.test(printer.shareName)) {
    throw new Error(`The share path of the printer is not valid: \\\\${printer.address}\\${printer.shareName}`);
  }
  return `\\\\${printer.address}\\${printer.shareName}`;
}

// Windows allows one user per server name in a logon session, and every job shares the session of the service, so
// the jobs of a server go one at a time and none drops the connection another one is printing through
const windowsServerQueues = new Map<string, Promise<unknown>>();

async function queueOnWindowsServer<T>(printer: TPrinterConnection, run: (sharePath: string) => Promise<T>) {
  const key = printer.address.toLowerCase();
  const queuedAt = Date.now();
  const job = (windowsServerQueues.get(key) ?? Promise.resolve()).then(async () => {
    traceStepSince("wait for the jobs before it on the server", queuedAt);
    return run(getWindowsSharePath(printer));
  });
  windowsServerQueues.set(
    key,
    job.catch(() => undefined),
  );
  return job;
}

// The password goes in the arguments because net use with * reads it from the console, never from a piped input
async function runNetUse(printer: TPrinterConnection, sharePath: string) {
  return runProcess(
    "net",
    [
      "use",
      sharePath,
      ...(printer.password === null ? [] : [printer.password]),
      ...(printer.username === null ? [] : [`/user:${printer.username}`]),
    ],
    { hiddenArgs: printer.password === null ? [] : [printer.password], timeoutMs: PING_TIMEOUT_MS },
  );
}

// Win32_NetworkConnection lists the connections without a drive letter too, and unlike Get-SmbConnection it needs no
// administrator. The output of net use is translated and cuts the share names with spaces
async function disconnectWindowsServer(address: string) {
  const output = await runProcess(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-CimInstance Win32_NetworkConnection).RemoteName",
    ],
    { timeoutMs: PING_TIMEOUT_MS },
  );
  const serverPrefix = `\\\\${address}\\`.toLowerCase();
  const connections = output
    .toString()
    .split(/\r?\n/)
    .map((connection) => connection.trim())
    .filter((connection) => connection.toLowerCase().startsWith(serverPrefix));
  for (const connection of connections) {
    await runProcess("net", ["use", connection, "/delete", "/y"], { timeoutMs: PING_TIMEOUT_MS });
  }
  return connections.length;
}

// net use succeeds on a share already connected with the same user, and fails with error 1219 if the server has a
// connection with another one, like one left by an earlier run with the old credentials of the printer
async function connectToWindowsShare(printer: TPrinterConnection, sharePath: string) {
  try {
    await runNetUse(printer, sharePath);
  } catch (error) {
    if ((await disconnectWindowsServer(printer.address)) === 0) throw error;
    await runNetUse(printer, sharePath);
  }
}

async function printOnWindowsShare(printer: TPrinterConnection, job: Buffer) {
  await withTemporaryDirectory(async (directory) => {
    const jobPath = path.join(directory, SHARE_JOB_FILE_NAME);
    await fs.writeFile(jobPath, job);
    await queueOnWindowsServer(printer, async (sharePath) => {
      await connectToWindowsShare(printer, sharePath);
      await runProcess("cmd", ["/c", "copy", "/b", jobPath, sharePath]);
    });
  });
}

export async function printOnShare(printer: TPrinterConnection, job: Buffer) {
  if (IS_WINDOWS) {
    await printOnWindowsShare(printer, job);
    return;
  }
  await withTemporaryDirectory(async (directory) => {
    await fs.writeFile(path.join(directory, SHARE_JOB_FILE_NAME), job);
    await runSmbClient(printer, `print ${SHARE_JOB_FILE_NAME}`, PRINT_TIMEOUT_MS, directory);
  });
}

// The queue of the share is asked for, which also checks the user and the password
export async function pingShare(printer: TPrinterConnection) {
  if (IS_WINDOWS) {
    await queueOnWindowsServer(printer, async (sharePath) => connectToWindowsShare(printer, sharePath));
    return;
  }
  await runSmbClient(printer, "queue", PING_TIMEOUT_MS);
}
