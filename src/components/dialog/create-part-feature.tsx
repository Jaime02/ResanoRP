import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

import MaintenanceDialog from "@/components/dialog/maintenance-dialog";
import useCreatePartFeatureForm from "@/form/hooks/use-create-part-feature";
import {
  DIALOG_CREATE_PART_FEATURE_TEST_ID,
  INPUT_FEATURE_CREATE_PART_FEATURE_DIALOG_TEST_ID,
  INPUT_FEATURE_TEST_ID,
  INPUT_MAX_VALUE_CREATE_PART_FEATURE_DIALOG_TEST_ID,
  INPUT_MAX_VALUE_TEST_ID,
  INPUT_MIN_VALUE_CREATE_PART_FEATURE_DIALOG_TEST_ID,
  INPUT_MIN_VALUE_TEST_ID,
} from "@/lib/test-ids";
import {
  PART_FEATURE_CREATE_TITLE,
  PART_FEATURE_FORM_LABEL,
  PART_FEATURE_MAX_VALUE_LABEL,
  PART_FEATURE_MIN_VALUE_LABEL,
} from "@/messages/part";

interface DialogCreatePartFeatureProps {
  open?: boolean;
  partId?: number;
}

export default function DialogCreatePartFeature({ open, partId }: DialogCreatePartFeatureProps) {
  const navigate = useNavigate();

  const onClose = useCallback(
    async () => navigate({ search: (prev) => ({ ...prev, createPartFeature: undefined }), to: "." }),
    [navigate],
  );

  const { form, formMode, validationSchema, isLoading } = useCreatePartFeatureForm({ partId, onSubmit: onClose });

  return (
    <MaintenanceDialog
      testId={DIALOG_CREATE_PART_FEATURE_TEST_ID}
      form={form}
      formMode={formMode}
      open={open === true && partId !== undefined}
      onClose={onClose}
      isLoading={isLoading}
      validationSchema={validationSchema}
      title={PART_FEATURE_CREATE_TITLE}
    >
      <form.AppField
        name="feature"
        children={(field) => (
          <field.TextInput
            id={INPUT_FEATURE_CREATE_PART_FEATURE_DIALOG_TEST_ID}
            testId={INPUT_FEATURE_TEST_ID}
            label={PART_FEATURE_FORM_LABEL}
          />
        )}
      />
      <form.AppField
        name="minValue"
        children={(field) => (
          <field.DecimalInput
            id={INPUT_MIN_VALUE_CREATE_PART_FEATURE_DIALOG_TEST_ID}
            testId={INPUT_MIN_VALUE_TEST_ID}
            label={PART_FEATURE_MIN_VALUE_LABEL}
            min={-Infinity}
            decimalScale={2}
          />
        )}
      />
      <form.AppField
        name="maxValue"
        children={(field) => (
          <field.DecimalInput
            id={INPUT_MAX_VALUE_CREATE_PART_FEATURE_DIALOG_TEST_ID}
            testId={INPUT_MAX_VALUE_TEST_ID}
            label={PART_FEATURE_MAX_VALUE_LABEL}
            min={-Infinity}
            decimalScale={2}
          />
        )}
      />
    </MaintenanceDialog>
  );
}
