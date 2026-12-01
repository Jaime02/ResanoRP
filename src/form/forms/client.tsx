import { useDbClient } from "@tanstack/react-db";
import { PlusIcon } from "lucide-react";

import clientInvoiceEmailCollection from "@/collections/client-invoice-email";
import ButtonDeleteModel from "@/components/table/button-delete-model";
import NoDataRow from "@/components/table/no-data-row";
import SkeletonRow from "@/components/table/skeleton-row";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { useAppContext } from "@/contexts/app-context";
import { FormContextProvider } from "@/form";
import type useClientForm from "@/form/hooks/use-client";
import { serializeClientInvoiceEmail } from "@/lib/serializers";
import {
  BUTTON_ADD_INVOICE_EMAIL_TEST_ID,
  CARD_TABLE_CLIENT_INVOICE_EMAIL_TEST_ID,
  FORM_CLIENT_ADDRESS_TEST_ID,
  FORM_CLIENT_CITY_TEST_ID,
  FORM_CLIENT_COUNTRY_TEST_ID,
  FORM_CLIENT_DELIVERY_METHOD_TEST_ID,
  FORM_CLIENT_IBAN_TEST_ID,
  FORM_CLIENT_LEGAL_NAME_TEST_ID,
  FORM_CLIENT_NAME_TEST_ID,
  FORM_CLIENT_NOTES_TEST_ID,
  FORM_CLIENT_PAYMENT_METHOD_TEST_ID,
  FORM_CLIENT_PHONE_TEST_ID,
  FORM_CLIENT_POSTAL_CODE_TEST_ID,
  FORM_CLIENT_PRISMA_ACCOUNTING_ACCOUNT_ID_TEST_ID,
  FORM_CLIENT_PROVINCE_TEST_ID,
  FORM_CLIENT_SPLIT_SELL_ORDERS_IN_DELIVERY_NOTES_TEST_ID,
  FORM_CLIENT_TAX_ID_TEST_ID,
  INPUT_ADD_INVOICE_EMAIL_TEST_ID,
  INVOICE_EMAIL_FORM_CLIENT_TEST_ID,
} from "@/lib/test-ids";
import {
  ADD_INVOICE_EMAIL_PLACEHOLDER,
  CLIENT_INVOICE_EMAILS_TITLE,
  DELETE_INVOICE_EMAIL_MESSAGE,
  DELETE_INVOICE_EMAIL_TITLE,
  INVOICE_EMAIL_DELETED_MESSAGE,
  NO_INVOICE_EMAILS_MESSAGE,
} from "@/messages/client";
import { FormMode } from "@/types";
import { CLIENT_FIELD_LABELS } from "@/types/client";

interface FormClientProps extends Pick<
  ReturnType<typeof useClientForm>,
  "form" | "clientInvoiceEmailForm" | "clientInvoiceEmailFormValidationSchema" | "client" | "isLoading" | "formMode"
> {}

export default function FormClient({
  formMode,
  client,
  form,
  clientInvoiceEmailForm,
  clientInvoiceEmailFormValidationSchema,
  isLoading,
}: FormClientProps) {
  const dbClient = useDbClient();
  const { showToastOnTransaction } = useAppContext();
  const isReadOnly = formMode === FormMode.ReadOnly;

  return (
    <div className="flex flex-row flex-wrap justify-center gap-3">
      <div className="mx-auto flex w-fit flex-col items-start gap-2 sm:grid sm:grid-cols-2">
        <form.AppField
          name="name"
          children={(field) => <field.TextInput id={FORM_CLIENT_NAME_TEST_ID} label={CLIENT_FIELD_LABELS.name} />}
        />
        <form.AppField
          name="legalName"
          children={(field) => (
            <field.TextInput id={FORM_CLIENT_LEGAL_NAME_TEST_ID} label={CLIENT_FIELD_LABELS.legalName} />
          )}
        />
        <form.AppField
          name="address"
          children={(field) => <field.TextInput id={FORM_CLIENT_ADDRESS_TEST_ID} label={CLIENT_FIELD_LABELS.address} />}
        />
        <form.AppField
          name="city"
          children={(field) => <field.TextInput id={FORM_CLIENT_CITY_TEST_ID} label={CLIENT_FIELD_LABELS.city} />}
        />
        <form.AppField
          name="province"
          children={(field) => (
            <field.TextInput id={FORM_CLIENT_PROVINCE_TEST_ID} label={CLIENT_FIELD_LABELS.province} />
          )}
        />
        <form.AppField
          name="postalCode"
          children={(field) => (
            <field.TextInput id={FORM_CLIENT_POSTAL_CODE_TEST_ID} label={CLIENT_FIELD_LABELS.postalCode} />
          )}
        />
        <form.AppField
          name="country"
          children={(field) => <field.TextInput id={FORM_CLIENT_COUNTRY_TEST_ID} label={CLIENT_FIELD_LABELS.country} />}
        />
        <form.AppField
          name="phone"
          children={(field) => <field.TextInput id={FORM_CLIENT_PHONE_TEST_ID} label={CLIENT_FIELD_LABELS.phone} />}
        />
        <form.AppField
          name="taxId"
          children={(field) => <field.TextInput id={FORM_CLIENT_TAX_ID_TEST_ID} label={CLIENT_FIELD_LABELS.taxId} />}
        />
        <form.AppField
          name="iban"
          children={(field) => <field.TextInput id={FORM_CLIENT_IBAN_TEST_ID} label={CLIENT_FIELD_LABELS.iban} />}
        />
        <form.AppField
          name="defaultPaymentMethodId"
          children={(field) => (
            <field.PaymentMethodCombobox
              id={FORM_CLIENT_PAYMENT_METHOD_TEST_ID}
              label={CLIENT_FIELD_LABELS.defaultPaymentMethodId}
              nullable
            />
          )}
        />
        <form.AppField
          name="defaultDeliveryMethodId"
          children={(field) => (
            <field.DeliveryMethodCombobox
              id={FORM_CLIENT_DELIVERY_METHOD_TEST_ID}
              label={CLIENT_FIELD_LABELS.defaultDeliveryMethodId}
              nullable
            />
          )}
        />
        {formMode !== FormMode.Create && (
          <form.AppField
            name="prismaAccountingAccountId"
            children={(field) => (
              <field.TextInput
                id={FORM_CLIENT_PRISMA_ACCOUNTING_ACCOUNT_ID_TEST_ID}
                label={CLIENT_FIELD_LABELS.prismaAccountingAccountId}
              />
            )}
          />
        )}
        <form.AppField
          name="notes"
          children={(field) => <field.TextareaInput id={FORM_CLIENT_NOTES_TEST_ID} label={CLIENT_FIELD_LABELS.notes} />}
        />
        <form.AppField
          name="splitSellOrdersInDeliveryNotes"
          children={(field) => (
            <field.Checkbox
              id={FORM_CLIENT_SPLIT_SELL_ORDERS_IN_DELIVERY_NOTES_TEST_ID}
              label={CLIENT_FIELD_LABELS.splitSellOrdersInDeliveryNotes}
            />
          )}
        />
      </div>
      {formMode !== FormMode.Create && (
        <FormContextProvider
          form={clientInvoiceEmailForm}
          formMode={FormMode.Create}
          isLoading={isLoading}
          validationSchema={clientInvoiceEmailFormValidationSchema}
        >
          <Card data-testid={CARD_TABLE_CLIENT_INVOICE_EMAIL_TEST_ID}>
            <CardHeader>
              <CardTitle>{CLIENT_INVOICE_EMAILS_TITLE}</CardTitle>
            </CardHeader>
            {!isReadOnly && (
              <div className="flex items-start gap-2">
                <clientInvoiceEmailForm.AppField
                  name="email"
                  children={(field) => (
                    <field.TextInput
                      id={INVOICE_EMAIL_FORM_CLIENT_TEST_ID}
                      testId={INPUT_ADD_INVOICE_EMAIL_TEST_ID}
                      className="w-80"
                      placeholder={ADD_INVOICE_EMAIL_PLACEHOLDER}
                    />
                  )}
                />
                <clientInvoiceEmailForm.ButtonSubmit testId={BUTTON_ADD_INVOICE_EMAIL_TEST_ID} icon={<PlusIcon />} />
              </div>
            )}
            <Table className="w-full">
              <TableBody>
                {client?.invoiceEmails === undefined ? (
                  Array.from({ length: 3 }).map((_, index) => <SkeletonRow key={index} columns={2} />)
                ) : client.invoiceEmails.length === 0 ? (
                  <NoDataRow columns={2} message={NO_INVOICE_EMAILS_MESSAGE} />
                ) : (
                  client.invoiceEmails.map((email) => (
                    <TableRow key={email.id}>
                      <TableCell className="w-full">{email.email}</TableCell>
                      {!isReadOnly && (
                        <TableCell>
                          <ButtonDeleteModel
                            dialogTitle={DELETE_INVOICE_EMAIL_TITLE}
                            dialogDescription={DELETE_INVOICE_EMAIL_MESSAGE}
                            serializedModel={serializeClientInvoiceEmail(email, client)}
                            onConfirm={async () =>
                              showToastOnTransaction({
                                transaction: () =>
                                  dbClient.collection(clientInvoiceEmailCollection).delete(email.id, {
                                    optimistic: import.meta.env.VITE_ENV_NAME !== "test",
                                  }),
                                onSuccess: { title: INVOICE_EMAIL_DELETED_MESSAGE },
                              })
                            }
                            disabled={isLoading}
                          />
                        </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </FormContextProvider>
      )}
    </div>
  );
}
