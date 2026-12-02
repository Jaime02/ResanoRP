import { useCallback } from "react";

import { useFormContext } from "@/form";
import {
  DIALOG_CREATE_BLUEPRINT_BLUEPRINT_TEST_ID,
  DIALOG_CREATE_BLUEPRINT_FILE_NAME_TEST_ID,
  DIALOG_EDIT_BLUEPRINT_NEW_FILE_NAME_TEST_ID,
} from "@/lib/test-ids";
import { BLUEPRINT_LABEL } from "@/messages/blueprint";
import { NAME_LABEL } from "@/messages/common";

export function FormEditBlueprint() {
  const { form } = useFormContext();
  return (
    <form.AppField
      name="fileName"
      children={(field) => <field.TextInput id={DIALOG_EDIT_BLUEPRINT_NEW_FILE_NAME_TEST_ID} label={NAME_LABEL} />}
    />
  );
}

export function FormCreateBlueprint() {
  const { form } = useFormContext();
  const onBlueprintFileSelected = useCallback(
    (acceptedFiles: Array<File>) => {
      form.setFieldValue("fileName", acceptedFiles[0].name.replace(/\.pdf$/i, ""));
    },
    [form],
  );
  const onBlueprintFileCleared = useCallback(() => form.setFieldValue("fileName", null), [form]);

  return (
    <div className="flex w-full flex-col gap-3">
      <form.AppField
        name="blueprint"
        children={(field) => (
          <field.FilesInput
            id={DIALOG_CREATE_BLUEPRINT_BLUEPRINT_TEST_ID}
            label={BLUEPRINT_LABEL}
            accept={{ "application/pdf": [] }}
            onValueChange={onBlueprintFileSelected}
            onFilesCleared={onBlueprintFileCleared}
          />
        )}
      />
      <form.Subscribe
        selector={(state) => state.values.blueprint}
        children={(blueprint) => (
          <form.AppField
            name="fileName"
            children={(field) => (
              <field.TextInput
                id={DIALOG_CREATE_BLUEPRINT_FILE_NAME_TEST_ID}
                label={NAME_LABEL}
                readOnly={blueprint == null}
              />
            )}
          />
        )}
      />
    </div>
  );
}
