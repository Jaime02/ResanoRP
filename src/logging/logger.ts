import fs from "node:fs";
import path from "node:path";

import winston from "winston";

import { LogFile, LoggerLevels } from "@/logging/types";

if (process.env.LOGS_PATH === undefined) {
  throw new Error("Environment variable LOGS_PATH is not set");
}

// The production bundle inlines NODE_ENV as "production", so it cannot tell the test build apart
const env = process.env.VITE_ENV_NAME;
if (env === undefined) {
  throw new Error("process.env.VITE_ENV_NAME is not defined");
}

const isProd = env === "production";
const isTest = env === "test";
export const errorsLogFilePath = path.join(process.env.LOGS_PATH, "errors.log");
export const debugLogFilePath = path.join(process.env.LOGS_PATH, "debug.log");
export const logFilePaths: Record<LogFile, string> = {
  [LogFile.Debug]: debugLogFilePath,
  [LogFile.Errors]: errorsLogFilePath,
};
if (!fs.existsSync(process.env.LOGS_PATH)) {
  fs.mkdirSync(process.env.LOGS_PATH, { recursive: true });
}

// One JSON object per line, so the tests can parse every event. The fields of an Error are not enumerable, so
// JSON.stringify would write the errors nested in the metadata as {}
const fileFormat = winston.format.combine(
  winston.format.timestamp({
    format: "YYYY-MM-DD HH:mm:ss",
  }),
  winston.format.errors({ stack: true }),
  winston.format.json({
    replacer: (_key, value: unknown) =>
      value instanceof Error
        ? Object.assign({}, value, { cause: value.cause, message: value.message, name: value.name, stack: value.stack })
        : value,
  }),
);

const consoleFormat = winston.format.combine(
  winston.format.timestamp({
    format: "HH:mm:ss",
  }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : "";
    return `${String(timestamp)} [${String(level)}]: ${String(message)}${metaStr}`;
  }),
);

const LOG_MAX_BYTES = 1024 * 1024 * 1; // 1 MB
const LOG_SIZE_CHECK_INTERVAL_MS = 10_000;

// The newest whole lines of a log that fit in maxBytes, so a trimmed log still has one entry per line
export function keepNewestLogLines(content: Buffer, maxBytes: number) {
  if (content.length <= maxBytes) return content;
  return content.subarray(content.indexOf("\n", content.length - maxBytes - 1) + 1);
}

// Any browser can write to the logs through logFromClientFn, so without a limit a stuck page fills the disk. Winston
// can only start a new file when one is full, and there must be a single file per log, so a file over its limit keeps
// its newest half instead. Its stream appends, so it keeps writing at the new end. An entry written during the trim
// can be lost
function limitLogFileSize(filePath: string) {
  setInterval(() => {
    try {
      if (fs.statSync(filePath).size > LOG_MAX_BYTES) {
        fs.writeFileSync(filePath, keepNewestLogLines(fs.readFileSync(filePath), LOG_MAX_BYTES / 2));
      }
    } catch {
      // The file does not exist yet
    }
  }, LOG_SIZE_CHECK_INTERVAL_MS).unref();
}

limitLogFileSize(errorsLogFilePath);
limitLogFileSize(debugLogFilePath);

const errorFileTransport = new winston.transports.File({
  filename: errorsLogFilePath,
  format: fileFormat,
  level: LoggerLevels.warning,
});

const onlyDebug = winston.format((info) => (info.level === LoggerLevels.debug ? info : false));

const transports: Array<winston.transport> = [
  errorFileTransport,
  // Written in production too, for instance to profile where the prints spend their time
  new winston.transports.File({
    filename: debugLogFilePath,
    format: winston.format.combine(onlyDebug(), fileFormat),
    level: LoggerLevels.debug,
  }),
  new winston.transports.Console({
    format: consoleFormat,
    level: isTest ? LoggerLevels.crit : isProd ? LoggerLevels.warning : LoggerLevels.debug,
    stderrLevels: [LoggerLevels.error, LoggerLevels.warning],
  }),
];

const logger = winston.createLogger({
  exitOnError: false,
  levels: winston.config.syslog.levels,
  transports,
});

// Not winston's exceptionHandlers and rejectionHandlers, which end their transport after the first error, so the second
// one kills the process with "write after end"
process.on("uncaughtException", (error) => logger.error("uncaughtException", { error }));
process.on("unhandledRejection", (error) => logger.error("unhandledRejection", { error }));

export default logger;
