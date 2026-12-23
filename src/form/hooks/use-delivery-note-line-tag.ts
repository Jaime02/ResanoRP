import { useSelector } from "@tanstack/react-store";

import type { TPrintControls } from "@/components/print/use-print-controls";
import { useAppContext } from "@/contexts/app-context";
import { useAppForm } from "@/form";
import useResetForm from "@/form/hooks/use-reset-form";
import { getPartTagFileUrl, getPartTagName, PartTagSource } from "@/lib/part-tag";
import type { TTagSellOrderUnits } from "@/lib/part-tag";
import type { TPrintTagPart, TPrintTagPartSellOrderLines } from "@/schemas/delivery-note-line";
import { printTagPartSchema } from "@/schemas/delivery-note-line";
import type { TTagLabelSize } from "@/schemas/printer";
import trpc from "@/trpc/trpc-client";

function getTagName(printPartTag: TPrintTagPart, printId: string) {
  return printPartTag.deliveryNoteLineId !== undefined
    ? getPartTagName(PartTagSource.DeliveryNoteLine, printPartTag.deliveryNoteLineId, printId)
    : getPartTagName(PartTagSource.SellOrderLine, printPartTag.sellOrderLines[0].id, printId);
}

interface UsePartTagFormProps {
  deliveryNoteLineId?: number;
  sellOrderLines?: TPrintTagPartSellOrderLines;
  sellOrders?: Array<TTagSellOrderUnits>;
  defaultPartQuantity?: number;
  printControls: TPrintControls;
  onSubmit?: () => Promise<void>;
}

// The single tag holding the units of every Pedido
export function getMergedTagGroup(sellOrders: Array<TTagSellOrderUnits>) {
  return {
    partQuantity: sellOrders.reduce((total, { quantity }) => total + quantity, 0),
    tagQuantity: 1,
    sellOrders: sellOrders.map(({ id, quantity }) => ({ id, quantity })),
  };
}

export default function usePartTagForm({
  deliveryNoteLineId,
  sellOrderLines,
  sellOrders,
  defaultPartQuantity,
  printControls,
  onSubmit,
}: UsePartTagFormProps) {
  const { showToastOnTRPCMutation } = useAppContext();

  const firstTagGroup: { partQuantity: number; tagQuantity: number; sellOrders?: Array<TTagSellOrderUnits> } =
    sellOrders !== undefined
      ? getMergedTagGroup(sellOrders)
      : { partQuantity: defaultPartQuantity ?? 0, tagQuantity: 1 };

  const form = useAppForm({
    formId: "partTag",
    defaultValues: {
      ...(deliveryNoteLineId !== undefined ? { deliveryNoteLineId } : undefined),
      ...(sellOrderLines !== undefined ? { sellOrderLines } : undefined),
      labelSize: null as TTagLabelSize,
      ...({ mergeSellOrders: true } as { mergeSellOrders?: boolean }),
      tagGroups: [firstTagGroup],
    },
    // The tag is rendered at the size of the labels of the printer selected when it is printed
    onSubmit: async ({ value }) => {
      const printPartTag = { ...value, labelSize: printControls.labelSize } as TPrintTagPart;
      const printId = crypto.randomUUID();
      await showToastOnTRPCMutation({
        mutation: trpc.part.printTag.mutate({ ...printPartTag, printId }),
        onSubmit: async () => {
          await printControls.printPdf(getPartTagFileUrl(getTagName(printPartTag, printId)), onSubmit);
        },
      });
    },
    validators: {
      onChange: printTagPartSchema,
    },
  });

  const isSubmitting = useSelector(form.store, (state) => state.isSubmitting);

  useResetForm(form, deliveryNoteLineId, sellOrderLines, defaultPartQuantity);

  return {
    form,
    isLoading: isSubmitting,
    validationSchema: printTagPartSchema,
  };
}
