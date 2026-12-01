import { useAppContext } from "@/contexts/app-context";
import { FormContextProvider } from "@/form";
import FormConfiguration from "@/form/forms/configuration";
import useConfigurationForm from "@/form/hooks/use-configuration";
import { FORM_CONFIGURATION_TEST_ID } from "@/lib/test-ids";
import { FormMode } from "@/types";

export default function MaintenanceConfiguration() {
  const { isAdmin } = useAppContext();

  const { form, formMode, validationSchema, isLoading } = useConfigurationForm({
    formMode: isAdmin ? FormMode.Update : FormMode.ReadOnly,
  });

  return (
    <FormContextProvider
      testId={FORM_CONFIGURATION_TEST_ID}
      form={form}
      formMode={formMode}
      isLoading={isLoading}
      validationSchema={validationSchema}
      className="items-center"
    >
      <FormConfiguration />
    </FormContextProvider>
  );
}
