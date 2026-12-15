import { useSelector } from "@tanstack/react-store";

import TableDeliveryNoteLine from "@/components/table/delivery-note-line";
import { Card } from "@/components/ui/card";
import { useAppContext } from "@/contexts/app-context";
import { useFormContext } from "@/form";
import type useDeliveryNoteForm from "@/form/hooks/use-delivery-note";
import {
  CARD_TABLE_DELIVERY_NOTE_LINE_TEST_ID,
  COMBOBOX_CLIENT_FORM_DELIVERY_NOTE_TEST_ID,
  COMBOBOX_DELIVERY_METHOD_FORM_DELIVERY_NOTE_TEST_ID,
  INPUT_DELIVERY_DATE_FORM_DELIVERY_NOTE_TEST_ID,
  INPUT_ID_FORM_DELIVERY_NOTE_TEST_ID,
} from "@/lib/test-ids";
import { ADD_LINES_REQUIRES_DELIVERY_NOTE_MESSAGE, DELIVERY_NOTE_NUMBER_LABEL } from "@/messages/delivery-note";
import { FormMode, TableMode } from "@/types";

const formModeToTableModeMap: Record<FormMode, TableMode> = {
  [FormMode.Create]: TableMode.Disabled,
  [FormMode.Update]: TableMode.Editable,
  [FormMode.ReadOnly]: TableMode.ReadOnly,
  [FormMode.NotApplicable]: TableMode.Disabled,
};

interface FormDeliveryNoteProps extends Pick<ReturnType<typeof useDeliveryNoteForm>, "deliveryNote"> {
  createDeliveryNoteLine?: boolean;
  printTagDeliveryNoteLineId?: number;
}

export default function FormDeliveryNote({
  createDeliveryNoteLine,
  deliveryNote,
  printTagDeliveryNoteLineId,
}: FormDeliveryNoteProps) {
  const { form, formMode } = useFormContext();
  const { isAdmin } = useAppContext();

  const clientId = useSelector(form.store, (state) => state.values.clientId);

  return (
    <>
      <div className="flex flex-row flex-wrap gap-2">
        <form.AppField
          name="id"
          children={(field) => (
            <field.NumberInput id={INPUT_ID_FORM_DELIVERY_NOTE_TEST_ID} label={DELIVERY_NOTE_NUMBER_LABEL} readOnly />
          )}
        />
        <form.AppField
          name="deliveryDate"
          children={(field) => (
            <field.DateInput
              id={INPUT_DELIVERY_DATE_FORM_DELIVERY_NOTE_TEST_ID}
              disabled={formMode === FormMode.Update && !isAdmin}
            />
          )}
        />
        <form.AppField
          name="clientId"
          children={(field) => (
            <field.ClientCombobox
              id={COMBOBOX_CLIENT_FORM_DELIVERY_NOTE_TEST_ID}
              nullable
              readOnly={formMode !== FormMode.Create}
            />
          )}
        />
        <form.AppField
          name="deliveryMethodId"
          children={(field) => (
            <field.DeliveryMethodCombobox id={COMBOBOX_DELIVERY_METHOD_FORM_DELIVERY_NOTE_TEST_ID} nullable />
          )}
        />
      </div>
      <Card
        data-testid={CARD_TABLE_DELIVERY_NOTE_LINE_TEST_ID}
        className="col-span-2 justify-self-center"
        disabledMessage={formMode === FormMode.Create ? ADD_LINES_REQUIRES_DELIVERY_NOTE_MESSAGE : undefined}
      >
        <TableDeliveryNoteLine
          tableMode={formModeToTableModeMap[formMode]}
          deliveryNoteLines={deliveryNote?.deliveryNoteLines}
          deliveryNoteId={deliveryNote?.id}
          createDeliveryNoteLine={createDeliveryNoteLine}
          currentClientId={clientId}
          printTagDeliveryNoteLineId={printTagDeliveryNoteLineId}
        />
      </Card>
    </>
  );
}
