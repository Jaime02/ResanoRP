import * as fs from "node:fs";
import promises from "node:fs/promises";
import path from "node:path";

import { eq } from "drizzle-orm";

import type { TDatabase } from "@/db";
import db from "@/db";
import { dbTableClient } from "@/db/schema";
import { findFolderById } from "@/files/functions";
import logger from "@/logging/logger";
import { LogMessages } from "@/logging/types";
import { sanitizePath } from "@/schemas/utils";

export function getSellOrderRootPath() {
  if (process.env.SELL_ORDER_ROOT_PATH === undefined) {
    throw new Error("Environment variable SELL_ORDER_ROOT_PATH is not set");
  }
  const sellOrderDir = path.resolve(process.env.SELL_ORDER_ROOT_PATH);
  if (!fs.existsSync(sellOrderDir)) {
    fs.mkdirSync(sellOrderDir, { recursive: true });
  }
  return sellOrderDir;
}

export function createClientFolder(client: { id: number; name: string }) {
  const sanitizedName = sanitizePath(client.name);
  const clientFolder = path.join(
    getSellOrderRootPath(),
    sanitizedName !== null ? `${client.id} - ${sanitizedName}` : `${client.id}`,
  );
  fs.mkdirSync(clientFolder, { recursive: true });
  return clientFolder;
}

// Where an upload goes. Clients inserted outside the app, as the migrated ones, never got their folder from client.create
export async function createSellOrderPath(
  { clientId, sellOrderId }: { clientId: number; sellOrderId: number },
  dbConnection: TDatabase,
) {
  let clientFolder = await findFolderById(getSellOrderRootPath(), clientId);
  if (clientFolder === null) {
    const [client] = await dbConnection.select().from(dbTableClient).where(eq(dbTableClient.id, clientId));
    clientFolder = createClientFolder(client);
  }
  return path.join(clientFolder, `${sellOrderId}.pdf`);
}

export async function getSellOrderPath(
  {
    clientId,
    sellOrderId,
    checkIfFileExists = false,
    logErrors = true,
  }: {
    clientId?: number;
    sellOrderId: number;
    checkIfFileExists?: boolean;
    logErrors?: boolean;
  },
  dbConnection: TDatabase = db,
): Promise<string | null> {
  const sellOrderDir = getSellOrderRootPath();

  clientId ??= (
    await dbConnection.query.dbTableSellOrder.findFirst({
      columns: { clientId: true },
      where: { id: sellOrderId },
    })
  )?.clientId;

  if (clientId === undefined) {
    if (logErrors) {
      logger.error(LogMessages.sellOrderClientIdNotFound, { sellOrderId });
    }
    return null;
  }

  const clientFolder = await findFolderById(sellOrderDir, clientId);
  if (clientFolder === null) {
    if (logErrors) {
      logger.error(LogMessages.clientFolderNotFound, { clientId, sellOrderId });
    }
    return null;
  }

  const sellOrderPath = path.join(clientFolder, `${sellOrderId}.pdf`);

  if (checkIfFileExists) {
    try {
      await promises.access(sellOrderPath);
    } catch {
      if (logErrors) {
        logger.error(LogMessages.sellOrderFileNotFound, { clientId, sellOrderId, sellOrderPath });
      }
      return null;
    }
  }

  return sellOrderPath;
}
