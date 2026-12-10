import fs from "node:fs/promises";

import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";

import { ADMIN_SESSION_COOKIE_NAME, isAdminSession } from "@/lib/admin-session";
import { BACKOFFICE_MAX_LINES } from "@/lib/backoffice";
import { logFilePaths } from "@/logging/logger";
import { LogFile } from "@/logging/types";
import { ADMIN_ONLY_MESSAGE } from "@/messages/common";

const logFileSchema = z.enum(LogFile);

export const getLogFn = createServerFn()
  .validator((data: unknown) => logFileSchema.parse(data))
  .handler(async ({ data }) => {
    if (!isAdminSession(getCookie(ADMIN_SESSION_COOKIE_NAME))) {
      throw new Error(ADMIN_ONLY_MESSAGE);
    }
    const content = await fs.readFile(logFilePaths[data], "utf-8").catch(() => "");
    return content.split("\n").filter(Boolean).slice(-BACKOFFICE_MAX_LINES).reverse();
  });

export const clearLogFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => logFileSchema.parse(data))
  .handler(async ({ data }) => {
    if (!isAdminSession(getCookie(ADMIN_SESSION_COOKIE_NAME))) {
      throw new Error(ADMIN_ONLY_MESSAGE);
    }
    // Truncated, not removed: the logger keeps appending to the same file
    await fs.truncate(logFilePaths[data], 0);
  });
