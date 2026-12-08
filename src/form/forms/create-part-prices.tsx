import { useSelector } from "@tanstack/react-store";
import { PlusIcon } from "lucide-react";
import { useMemo, useState } from "react";

import DialogCreatePartPrice from "@/components/dialog/create-part-price";
import TablePartPrice from "@/components/table/part-price";
import { Button } from "@/components/ui/button";
import { useFormContext } from "@/form";
import type { TCreatePartFormPrice } from "@/form/hooks/use-part";
import { TABLE_PART_PRICES_TEST_ID } from "@/lib/test-ids";
import { ADD_PRICE_LABEL } from "@/messages/part-price";
import { useQueryClients } from "@/queries/client";
import { TableMode } from "@/types";

export default function FormCreatePartPrices() {
  const { form } = useFormContext();
  const prices: Array<TCreatePartFormPrice> = useSelector(form.store, (state) => state.values.prices);
  const referenceClientId: number | null = useSelector(form.store, (state) => state.values.reference.clientId);
  const [isCreatingPrice, setIsCreatingPrice] = useState(false);
  const { data: clients } = useQueryClients();

  const rows = useMemo(
    () => prices.map((price) => ({ ...price, client: clients.find((client) => client.id === price.clientId) })),
    [prices, clients],
  );

  return (
    <>
      <TablePartPrice
        testId={TABLE_PART_PRICES_TEST_ID}
        tableMode={TableMode.Editable}
        partPrices={rows}
        skeletonRowsCount={1}
        showCreatePartPrice={false}
        headerEndContent={
          <Button variant="success" onClick={() => setIsCreatingPrice(true)}>
            <PlusIcon />
            {ADD_PRICE_LABEL}
          </Button>
        }
        onUpdatePartPrice={(updatedPrice) =>
          form.setFieldValue(
            "prices",
            prices.map((price) => (price.id === updatedPrice.id ? updatedPrice : price)),
          )
        }
        onDeletePartPrice={(priceId) =>
          form.setFieldValue(
            "prices",
            prices.filter((price) => price.id !== priceId),
          )
        }
      />
      <DialogCreatePartPrice
        open={isCreatingPrice}
        defaultClientId={referenceClientId}
        onClose={() => setIsCreatingPrice(false)}
        onSave={(newPrice) =>
          form.setFieldValue("prices", [
            ...prices,
            // Only tells the unsaved Precios apart, the database gives each its id
            { ...newPrice, id: Math.max(0, ...prices.map((price) => price.id)) + 1 },
          ])
        }
      />
    </>
  );
}
