import {
  and,
  asc,
  desc,
  eq,
  exists,
  getColumns,
  gte,
  isNotNull,
  isNull,
  lte,
  ne,
  not,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

import type { TDatabase } from "@/db";
import db from "@/db";
import { getDeliveryNoteLinesByDeliveryNoteId } from "@/db/functions/delivery-note-line";
import { getSellOrderById } from "@/db/functions/sell-order";
import { getSellOrderLineStatuses } from "@/db/functions/sell-order-line";
import {
  dbTableClient,
  dbTableDeliveryNoteLine,
  dbTableDeliveryNote,
  dbTableMachineProductionOrderQueue,
  dbTableMaterial,
  dbTablePart,
  dbTablePartComponent,
  dbTablePartMaterial,
  dbTablePartProduction,
  dbTablePartReference,
  dbTablePartStock,
  dbTableProductionOrder,
  dbTableSellOrder,
  dbTableSellOrderLine,
  dbTableTreatmentReception,
  dbTableTreatmentShipment,
} from "@/db/schema";
import { endOfAppDay, startOfAppDay } from "@/lib/dates";
import { buildStockLedger } from "@/queries/part-stock";
import type { TProductionOrderFilters } from "@/schemas/production-order";
import type { TSellOrderFilters } from "@/schemas/sell-order";
import { SellOrderStatus } from "@/schemas/sell-order";
import type { SellOrderLineStatus } from "@/schemas/sell-order-line";
import { getFilterValue } from "@/schemas/utils";
import type { TBaseQueryProps } from "@/types";
import type { BaseBlueprint } from "@/types/blueprint";
import type { BaseDeliveryNote } from "@/types/delivery-note";
import type { BaseMachine } from "@/types/machine";
import type { BaseProductionOrder } from "@/types/production-order";
import type { BaseSellOrder } from "@/types/sell-order";
import type { BaseSellOrderLine } from "@/types/sell-order-line";

// What the tests read the database with, to check what the app wrote. The app reads its lists through PowerSync, so
// none of this is in its code

function isSortableColumn<T extends Record<string, AnyColumn>>(columns: T, id: string): id is Extract<keyof T, string> {
  return Object.hasOwn(columns, id);
}

function searchInStringColumnIgnoreDiacritics(column: PgColumn, value: string): SQL {
  return sql`unaccent(${column}) ILIKE unaccent(${`%${value}%`})`;
}

export async function getBlueprintsByPartId(
  partId: number,
  dbConnection: TDatabase = db,
): Promise<Array<BaseBlueprint>> {
  return dbConnection.query.dbTableBlueprint.findMany({
    where: { partId },
  });
}

export async function getSellOrderLinesByDeliveryNoteId(
  deliveryNoteId: number,
  dbConnection: TDatabase = db,
): Promise<Array<BaseSellOrderLine>> {
  const deliveryNoteLines = await getDeliveryNoteLinesByDeliveryNoteId(deliveryNoteId, dbConnection);
  if (deliveryNoteLines.length === 0) {
    return [];
  }
  return dbConnection.query.dbTableSellOrderLine.findMany({
    where: {
      id: { in: deliveryNoteLines.map((line) => line.sellOrderLineId).filter((id): id is number => id !== null) },
    },
  });
}

export async function getDeliveryNotes(dbConnection: TDatabase = db): Promise<Array<BaseDeliveryNote>> {
  return dbConnection.query.dbTableDeliveryNote.findMany({ orderBy: { id: "asc" } });
}

export function getInvoiceById(id: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableInvoice.findFirst({
    where: { id },
    with: { deliveryNotes: true },
  });
}

export function getInvoices(dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableInvoice.findMany({
    with: { deliveryNotes: true },
    orderBy: { id: "asc" },
  });
}

export async function getMachineProductionOrderQueue(machineId: number, dbConnection: TDatabase = db) {
  const productionOrders = await dbConnection.query.dbTableMachineProductionOrderQueue.findMany({
    orderBy: { timestamp: "desc" },
    where: { machineId },
    with: {
      productionOrder: true,
    },
  });
  return productionOrders.map((mpo) => mpo.productionOrder);
}

export function getPartPriceEstimatorByPartId(partId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTablePartPriceEstimator.findFirst({
    where: { partId },
  });
}

export function getPartPriceById(partPriceId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTablePartPrice.findFirst({ where: { id: partPriceId } });
}

export function getPartPricesByPartId(partId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTablePartPrice.findMany({ where: { partId } });
}

export function getPartProductionsOfMachineAndPart(
  { machineId, partId }: { machineId: number; partId: number },
  dbConnection: TDatabase = db,
) {
  return dbConnection.query.dbTablePartProduction.findMany({
    where: { machineId, productionOrder: { partId } },
    orderBy: { date: "desc" },
  });
}

export async function getLatestPartStockTransactionByPartId(partId: number, dbConnection: TDatabase = db) {
  return (await getPartStockTransactionsQuery(partId, dbConnection)).at(0);
}

export async function getLatestPartStockTransactionsByIds(partIds: Array<number>, dbConnection: TDatabase = db) {
  const promises = partIds.map(async (id) => {
    const transaction = await getLatestPartStockTransactionByPartId(id, dbConnection);
    return [id, transaction] as const;
  });
  return new Map(await Promise.all(promises));
}

async function getPartStockTransactionsQuery(partId: number, dbConnection: TDatabase = db) {
  const productions = await dbConnection
    .select({
      __typename: sql<"PartProduction">`'PartProduction'`.as("__typename"),
      ...getColumns(dbTablePartProduction),
    })
    .from(dbTablePartProduction)
    .innerJoin(dbTableProductionOrder, eq(dbTableProductionOrder.id, dbTablePartProduction.productionOrderId))
    .where(eq(dbTableProductionOrder.partId, partId));

  const deliveryNoteLines = await dbConnection
    .select({
      __typename: sql<"DeliveryNoteLine">`'DeliveryNoteLine'`.as("__typename"),
      ...getColumns(dbTableDeliveryNoteLine),
      date: dbTableDeliveryNote.createdAt,
    })
    .from(dbTableDeliveryNoteLine)
    .innerJoin(dbTableDeliveryNote, eq(dbTableDeliveryNote.id, dbTableDeliveryNoteLine.deliveryNoteId))
    .innerJoin(dbTablePartReference, eq(dbTablePartReference.id, dbTableDeliveryNoteLine.partReferenceId))
    .where(eq(dbTablePartReference.partId, partId));

  const stocks = await dbConnection
    .select({
      __typename: sql<"PartStock">`'PartStock'`.as("__typename"),
      ...getColumns(dbTablePartStock),
    })
    .from(dbTablePartStock)
    .where(eq(dbTablePartStock.partId, partId));

  return buildStockLedger(productions, deliveryNoteLines, stocks);
}

export function getPartFeaturesOfPart(partId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTablePartFeature.findMany({ where: { partId }, orderBy: { id: "asc" } });
}

export function getPartComponentsOfPart(parentPartId: number, dbConnection: TDatabase = db) {
  return dbConnection.select().from(dbTablePartComponent).where(eq(dbTablePartComponent.parentPartId, parentPartId));
}

export async function getProductionOrderAssignedMachines(
  productionOrderId: number,
  dbConnection: TDatabase = db,
): Promise<Array<BaseMachine>> {
  const machineProductionOrders = await dbConnection.query.dbTableMachineProductionOrderQueue.findMany({
    where: { productionOrderId },
    with: {
      machine: true,
    },
  });
  return machineProductionOrders.map((mpo) => mpo.machine);
}

const sumOfRows = (table: PgTable, quantity: PgColumn, foreignKey: PgColumn, id: PgColumn) =>
  sql`(SELECT coalesce(sum(${quantity}), 0) FROM ${table} WHERE ${foreignKey} = ${id})`;

/** The rows whose totals, kept by the triggers, no longer match the rows they add up */
export async function getRowsWithWrongTotals(dbConnection: TDatabase = db) {
  const productionOrders = await dbConnection
    .select({ id: dbTableProductionOrder.id })
    .from(dbTableProductionOrder)
    .where(
      or(
        ne(
          dbTableProductionOrder.totalProducedQuantity,
          sumOfRows(
            dbTablePartProduction,
            dbTablePartProduction.quantity,
            dbTablePartProduction.productionOrderId,
            dbTableProductionOrder.id,
          ),
        ),
        ne(
          dbTableProductionOrder.totalSentQuantity,
          sumOfRows(
            dbTableTreatmentShipment,
            dbTableTreatmentShipment.quantity,
            dbTableTreatmentShipment.productionOrderId,
            dbTableProductionOrder.id,
          ),
        ),
        ne(
          dbTableProductionOrder.needsTreatment,
          exists(
            dbConnection
              .select()
              .from(dbTablePart)
              .where(and(eq(dbTablePart.id, dbTableProductionOrder.partId), isNotNull(dbTablePart.coatingId))),
          ),
        ),
      ),
    );
  const treatmentShipments = await dbConnection
    .select({ id: dbTableTreatmentShipment.id })
    .from(dbTableTreatmentShipment)
    .where(
      ne(
        dbTableTreatmentShipment.totalReceivedQuantity,
        sumOfRows(
          dbTableTreatmentReception,
          dbTableTreatmentReception.quantity,
          dbTableTreatmentReception.treatmentShipmentId,
          dbTableTreatmentShipment.id,
        ),
      ),
    );
  return {
    productionOrderIds: productionOrders.map(({ id }) => id),
    treatmentShipmentIds: treatmentShipments.map(({ id }) => id),
  };
}

const PRODUCTION_ORDER_SORTABLE_COLUMNS = {
  id: dbTableProductionOrder.id,
  clientName: dbTableClient.name,
  requestedDeliveryDate: dbTableSellOrderLine.requestedDeliveryDate,
} satisfies Record<string, PgColumn>;

export async function getProductionOrders(
  { filters, sorts }: TBaseQueryProps<TProductionOrderFilters> = {},
  dbConnection: TDatabase = db,
): Promise<Array<BaseProductionOrder>> {
  const baseQuery = dbConnection.select(getColumns(dbTableProductionOrder)).from(dbTableProductionOrder);

  const assignedMachineId = getFilterValue(filters, "assignedMachineId");
  const clientName = getFilterValue(filters, "clientName");
  const deliveryNoteId = getFilterValue(filters, "deliveryNoteId");
  const materialRawMaterialId = getFilterValue(filters, "materialRawMaterialId");
  const partDescription = getFilterValue(filters, "partDescription");
  const partId = getFilterValue(filters, "partId");
  const partReference = getFilterValue(filters, "partReference");
  const partShapeId = getFilterValue(filters, "partShapeId");
  const partWidth = getFilterValue(filters, "partWidth");
  const quantity = getFilterValue(filters, "quantity");
  const sellOrderId = getFilterValue(filters, "sellOrderId");

  const needsClient = clientName != null || sorts?.some((sort) => sort.id === "clientName") === true;
  const needsSellOrderLine =
    needsClient ||
    partReference != null ||
    sellOrderId != null ||
    sorts?.some((sort) => sort.id === "requestedDeliveryDate") === true;
  // A function, so the subquery is only built when the filter is set
  const isShownReference = () =>
    or(
      eq(dbTablePartReference.id, dbTableSellOrderLine.partReferenceId),
      and(
        isNull(dbTableProductionOrder.sellOrderLineId),
        eq(dbTablePartReference.partId, dbTableProductionOrder.partId),
      ),
    );

  if (needsSellOrderLine) {
    baseQuery.leftJoin(dbTableSellOrderLine, eq(dbTableProductionOrder.sellOrderLineId, dbTableSellOrderLine.id));
  }
  if (needsClient) {
    baseQuery
      .leftJoin(dbTableSellOrder, eq(dbTableSellOrderLine.sellOrderId, dbTableSellOrder.id))
      .leftJoin(dbTableClient, eq(dbTableSellOrder.clientId, dbTableClient.id));
  }
  if (
    partDescription != null ||
    partShapeId != null ||
    partWidth != null ||
    sorts?.some((sort) => sort.id === "dimension") === true
  ) {
    baseQuery.leftJoin(dbTablePart, eq(dbTableProductionOrder.partId, dbTablePart.id));
  }

  const numericPartWidth = sql`case when pg_input_is_valid(${dbTablePart.width}, 'numeric') then ${dbTablePart.width}::numeric end`;

  const whereClauses: Array<SQL> = [];
  if (assignedMachineId != null) {
    whereClauses.push(
      exists(
        dbConnection
          .select()
          .from(dbTableMachineProductionOrderQueue)
          .where(
            and(
              eq(dbTableMachineProductionOrderQueue.productionOrderId, dbTableProductionOrder.id),
              eq(dbTableMachineProductionOrderQueue.machineId, assignedMachineId),
            ),
          ),
      ),
    );
  }
  if (clientName != null) {
    whereClauses.push(searchInStringColumnIgnoreDiacritics(dbTableClient.name, clientName));
  }
  if (deliveryNoteId != null) {
    whereClauses.push(
      exists(
        dbConnection
          .select()
          .from(dbTableDeliveryNoteLine)
          .where(
            and(
              eq(dbTableDeliveryNoteLine.sellOrderLineId, dbTableProductionOrder.sellOrderLineId),
              eq(dbTableDeliveryNoteLine.deliveryNoteId, deliveryNoteId),
            ),
          ),
      ),
    );
  }
  if (materialRawMaterialId != null) {
    whereClauses.push(
      exists(
        dbConnection
          .select()
          .from(dbTablePartMaterial)
          .innerJoin(dbTableMaterial, eq(dbTablePartMaterial.materialId, dbTableMaterial.id))
          .where(
            and(
              eq(dbTablePartMaterial.partId, dbTableProductionOrder.partId),
              eq(dbTableMaterial.rawMaterialId, materialRawMaterialId),
            ),
          ),
      ),
    );
  }
  if (partDescription != null) {
    whereClauses.push(searchInStringColumnIgnoreDiacritics(dbTablePart.description, partDescription));
  }
  if (partId != null) {
    whereClauses.push(eq(dbTableProductionOrder.partId, partId));
  }
  if (partReference != null) {
    whereClauses.push(
      exists(
        dbConnection
          .select()
          .from(dbTablePartReference)
          .where(
            and(
              searchInStringColumnIgnoreDiacritics(dbTablePartReference.reference, partReference),
              isShownReference(),
            ),
          ),
      ),
    );
  }
  if (partShapeId != null) {
    whereClauses.push(eq(dbTablePart.shapeId, partShapeId));
  }
  if (partWidth != null) {
    whereClauses.push(eq(numericPartWidth, Number(partWidth)));
  }
  if (quantity != null) {
    whereClauses.push(eq(dbTableProductionOrder.quantity, quantity));
  }
  if (sellOrderId != null) {
    whereClauses.push(eq(dbTableSellOrderLine.sellOrderId, sellOrderId));
  }

  if (whereClauses.length > 0) {
    baseQuery.where(and(...whereClauses));
  }

  const orderByClauses: Array<SQL> = [];
  for (const sort of sorts ?? []) {
    if (sort.id === "dimension") {
      // width is free text, so only valid numbers are cast; the rest sort as 0, like the client sort does
      const numericWidth = sql`coalesce(${numericPartWidth}, 0)`;
      orderByClauses.push(sort.desc ? desc(numericWidth) : asc(numericWidth), desc(dbTablePart.shapeId));
      continue;
    }
    if (!isSortableColumn(PRODUCTION_ORDER_SORTABLE_COLUMNS, sort.id)) continue;
    const sortFunction = sort.desc ? desc : asc;
    orderByClauses.push(sortFunction(PRODUCTION_ORDER_SORTABLE_COLUMNS[sort.id]));
  }
  if (orderByClauses.length > 0) {
    baseQuery.orderBy(...orderByClauses);
  } else {
    baseQuery.orderBy(asc(dbTableProductionOrder.id));
  }

  return baseQuery;
}

export function getQualityChecksOfProductionOrder(productionOrderId: number, dbConnection: TDatabase = db) {
  return dbConnection.query.dbTableQualityCheck.findMany({
    where: { productionOrderId },
    orderBy: { checkedAt: "asc", id: "asc" },
  });
}

export async function getSellOrderLinesBySellOrderId(
  sellOrderId: number,
  dbConnection: TDatabase = db,
): Promise<Array<BaseSellOrderLine>> {
  return dbConnection.query.dbTableSellOrderLine.findMany({
    where: { sellOrderId },
  });
}

export async function getSellOrderLineStatus(
  {
    sellOrderLine,
    sellOrder,
  }: {
    sellOrderLine: BaseSellOrderLine;
    sellOrder?: BaseSellOrder;
  },
  dbConnection: TDatabase = db,
): Promise<SellOrderLineStatus> {
  const statuses = await getSellOrderLineStatuses(
    [{ ...sellOrderLine, sellOrder: sellOrder ?? (await getSellOrderById(sellOrderLine.sellOrderId, dbConnection))! }],
    dbConnection,
  );
  return statuses.get(sellOrderLine.id)!;
}

const SELL_ORDER_SORTABLE_COLUMNS = {
  id: dbTableSellOrder.id,
  clientName: dbTableClient.name,
  receptionDate: dbTableSellOrder.receptionDate,
} satisfies Record<string, PgColumn>;

function sellOrderStatusesFilter(statuses: Array<SellOrderStatus>, dbConnection: TDatabase = db): SQL {
  const isDeleted = not(isNull(dbTableSellOrder.deletedAt));
  const isClientDeleted = exists(
    dbConnection
      .select()
      .from(dbTableClient)
      .where(and(eq(dbTableClient.id, dbTableSellOrder.clientId), isNotNull(dbTableClient.deletedAt))),
  );
  const selectLines = (...conditions: Array<SQL>) =>
    dbConnection
      .select()
      .from(dbTableSellOrderLine)
      .where(
        and(
          eq(dbTableSellOrderLine.sellOrderId, dbTableSellOrder.id),
          isNull(dbTableSellOrderLine.deletedAt),
          ...conditions,
        ),
      );
  const isCompleted = and(exists(selectLines()), notExists(selectLines(ne(dbTableSellOrderLine.pendingQuantity, 0))))!;

  const filters = statuses
    .map((status) => {
      switch (status) {
        case SellOrderStatus.Deleted:
          return isDeleted;
        case SellOrderStatus.ClientDeleted:
          return and(not(isDeleted), isClientDeleted);
        case SellOrderStatus.Completed:
          return and(not(isDeleted), not(isClientDeleted), isCompleted);
        case SellOrderStatus.Pending:
          return and(not(isCompleted), not(isDeleted), not(isClientDeleted));
      }
    })
    .filter((f): f is SQL => f !== undefined);
  return or(...filters)!;
}

export async function getSellOrders(
  { filters, sorts }: TBaseQueryProps<TSellOrderFilters> = {},
  dbConnection: TDatabase = db,
): Promise<Array<BaseSellOrder>> {
  const baseQuery = dbConnection.select(getColumns(dbTableSellOrder)).from(dbTableSellOrder);

  const clientId = getFilterValue(filters, "clientId");
  const clientName = getFilterValue(filters, "clientName");
  const clientReference = getFilterValue(filters, "clientReference");
  const id = getFilterValue(filters, "id");
  const partId = getFilterValue(filters, "partId");
  const receptionDate = getFilterValue(filters, "receptionDate");
  const statuses = getFilterValue(filters, "statuses");

  if (clientName != null || sorts?.some((sort) => sort.id === "clientName") === true) {
    baseQuery.leftJoin(dbTableClient, eq(dbTableSellOrder.clientId, dbTableClient.id));
  }

  const whereClauses: Array<SQL> = [];
  if (clientId != null) {
    whereClauses.push(eq(dbTableSellOrder.clientId, clientId));
  }
  if (clientName != null) {
    whereClauses.push(searchInStringColumnIgnoreDiacritics(dbTableClient.name, clientName));
  }
  if (clientReference != null) {
    whereClauses.push(searchInStringColumnIgnoreDiacritics(dbTableSellOrder.clientReference, clientReference));
  }
  if (id != null) {
    whereClauses.push(eq(dbTableSellOrder.id, id));
  }
  if (partId != null) {
    whereClauses.push(
      exists(
        dbConnection
          .select()
          .from(dbTableSellOrderLine)
          .innerJoin(dbTablePartReference, eq(dbTableSellOrderLine.partReferenceId, dbTablePartReference.id))
          .where(
            and(eq(dbTableSellOrderLine.sellOrderId, dbTableSellOrder.id), eq(dbTablePartReference.partId, partId)),
          ),
      ),
    );
  }
  if (receptionDate?.startDate != null) {
    whereClauses.push(gte(dbTableSellOrder.receptionDate, startOfAppDay(receptionDate.startDate)));
  }
  if (receptionDate?.endDate != null) {
    whereClauses.push(lte(dbTableSellOrder.receptionDate, endOfAppDay(receptionDate.endDate)));
  }
  if (statuses != null && statuses.length > 0) {
    whereClauses.push(sellOrderStatusesFilter(statuses, dbConnection));
  }

  if (whereClauses.length > 0) {
    baseQuery.where(and(...whereClauses));
  }

  const orderByClauses: Array<SQL> = [];
  for (const sort of sorts ?? []) {
    if (!isSortableColumn(SELL_ORDER_SORTABLE_COLUMNS, sort.id)) continue;
    const sortFunction = sort.desc ? desc : asc;
    orderByClauses.push(sortFunction(SELL_ORDER_SORTABLE_COLUMNS[sort.id]));
  }
  if (orderByClauses.length > 0) {
    baseQuery.orderBy(...orderByClauses);
  } else {
    baseQuery.orderBy(desc(dbTableSellOrder.id));
  }
  return baseQuery;
}
