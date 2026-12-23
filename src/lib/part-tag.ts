import { formatPartUnits } from "@/lib/formatters";
import { CLIENT_LABEL } from "@/messages/common";

// What a part tag is printed for, which names its file, so the server writes it and the browser asks for it by the
// same name
export enum PartTagSource {
  DeliveryNoteLine = "delivery-note-line",
  SellOrderLine = "sell-order-line",
  ProductionOrder = "production-order",
}

const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const PART_TAG_NAME_PATTERN = new RegExp(`^(${Object.values(PartTagSource).join("|")})-\\d+-${UUID_PATTERN}$`);

// shortcut: a tag rendered but never fetched stays in TAGS_ROOT_PATH, delete old files there if the folder ever grows
export function getPartTagName(source: PartTagSource, id: number, printId: string) {
  return `${source}-${id}-${printId}`;
}

export function getPartTagFileUrl(tagName: string) {
  return `/api/files/part-tag/${tagName}`;
}

export interface TTagSellOrder {
  // Without a client reference a Pedido has no name on the tag, never its number
  reference: string | null;
  requestedDeliveryDate: Date | null;
  quantity: number;
  // The client references the units were ordered under
  partReferences?: Array<string>;
  // Only needed to take the units typed of each Pedido
  sellOrderId?: number;
}

export interface TTagSellOrderUnits {
  id: number;
  quantity: number;
}

export function getTagSellOrder(
  sellOrder: { clientReference: string | null },
  requestedDeliveryDate: Date | null,
  quantity: number,
  partReference?: string,
): TTagSellOrder {
  const tagSellOrder = { quantity, reference: sellOrder.clientReference, requestedDeliveryDate };
  return partReference === undefined ? tagSellOrder : { ...tagSellOrder, partReferences: [partReference] };
}

export function getEarliestDeliveryDate(sellOrders: Array<TTagSellOrder>) {
  const times = sellOrders.flatMap((sellOrder) => sellOrder.requestedDeliveryDate?.getTime() ?? []);
  return times.length > 0 ? new Date(Math.min(...times)) : null;
}

// The lines of the same Pedido share one entry on the tag, which keeps their earliest date and all their references
function addToEntry(entry: TTagSellOrder, sellOrder: TTagSellOrder, quantity: number) {
  entry.quantity += quantity;
  entry.requestedDeliveryDate = getEarliestDeliveryDate([entry, sellOrder]);
  if (sellOrder.partReferences !== undefined) {
    entry.partReferences = [...new Set([...(entry.partReferences ?? []), ...sellOrder.partReferences])];
  }
}

// The tags take their units from the Pedidos in order, so a box holds the earliest Pedidos first, and the last Pedido
// takes the units beyond the quantities given
export function allocateTagSellOrders(partQuantities: Array<number>, sellOrders: Array<TTagSellOrder>) {
  const remaining = sellOrders.map((sellOrder) => sellOrder.quantity);
  let index = 0;
  return partQuantities.map((partQuantity) => {
    const tagSellOrders: Array<TTagSellOrder> = [];
    let unallocated = partQuantity;
    while (unallocated > 0 && index < sellOrders.length) {
      const isLast = index === sellOrders.length - 1;
      const taken = isLast ? unallocated : Math.min(unallocated, Math.max(remaining[index], 0));
      const entry = tagSellOrders.find((tagSellOrder) => tagSellOrder.reference === sellOrders[index].reference);
      if (taken > 0 && entry) addToEntry(entry, sellOrders[index], taken);
      else if (taken > 0) tagSellOrders.push({ ...sellOrders[index], quantity: taken });
      remaining[index] -= taken;
      unallocated -= taken;
      if (!isLast && !(remaining[index] > 0)) index++;
    }
    return tagSellOrders;
  });
}

// Each tag holds the units typed of each Pedido, taken from the lines of that Pedido in order
export function allocateSplitTagSellOrders(splits: Array<Array<TTagSellOrderUnits>>, sellOrders: Array<TTagSellOrder>) {
  const sellOrderTags = [...new Set(sellOrders.map((sellOrder) => sellOrder.sellOrderId))].map((id) =>
    allocateTagSellOrders(
      splits.map((split) => split.reduce((total, units) => total + (units.id === id ? units.quantity : 0), 0)),
      sellOrders.filter((sellOrder) => sellOrder.sellOrderId === id),
    ),
  );
  // A Cliente can not repeat a reference, so no two Pedidos share a row
  return splits.map((_, index) => sellOrderTags.flatMap((tags) => tags[index]));
}

// What each tag to print holds. The tags of staged lines say the units of each Pedido, while the others take them in
// order
export function getTagContents(
  tagGroups: Array<{ partQuantity: number; tagQuantity: number; sellOrders?: Array<TTagSellOrderUnits> }>,
  sellOrders: Array<TTagSellOrder>,
) {
  const tags = tagGroups.flatMap((tagGroup) => Array.from({ length: tagGroup.tagQuantity }, () => tagGroup));
  const splits = tags.flatMap((tag) => (tag.sellOrders === undefined ? [] : [tag.sellOrders]));
  const tagsSellOrders =
    splits.length > 0
      ? allocateSplitTagSellOrders(splits, sellOrders)
      : allocateTagSellOrders(
          tags.map((tag) => tag.partQuantity),
          sellOrders,
        );
  return tags.map(({ partQuantity }, index) => {
    // A box can hold units ordered under several references of the same Artículo
    const references = new Set(tagsSellOrders[index].flatMap((sellOrder) => sellOrder.partReferences ?? []));
    return {
      partQuantity,
      sellOrders: tagsSellOrders[index],
      ...(references.size > 0 ? { reference: [...references].join(", ") } : undefined),
    };
  });
}

export function getTagClientText(clientName: string) {
  return `${CLIENT_LABEL}: ${clientName}`;
}

// From this many Pedidos the rows of a tag have no room left for the word "unidades" next to their quantity
export const TAG_BARE_QUANTITY_MIN_SELL_ORDERS = 3;

export function getTagSellOrderQuantityText(quantity: number, sellOrderCount: number) {
  return sellOrderCount < TAG_BARE_QUANTITY_MIN_SELL_ORDERS ? formatPartUnits(quantity) : String(quantity);
}
