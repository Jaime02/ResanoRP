import type { TDatabase } from "@/db";
import db from "@/db";
import type { BaseSellOrder } from "@/types/sell-order";

export async function getSellOrderById(
  sellOrderId: number,
  dbConnection: TDatabase = db,
): Promise<BaseSellOrder | undefined> {
  return dbConnection.query.dbTableSellOrder.findFirst({ where: { id: sellOrderId } });
}
