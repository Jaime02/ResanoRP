import { useFormContext } from "@/form";
import {
  INPUT_RAW_MATERIAL_CREATE_MATERIAL_TEST_ID,
  INPUT_SHAPE_CREATE_MATERIAL_TEST_ID,
  INPUT_WIDTH_CREATE_MATERIAL_TEST_ID,
} from "@/lib/test-ids";
import { SHAPE_LABEL } from "@/messages/common";
import { RAW_MATERIAL_LABEL } from "@/messages/material";

export default function FormMaterial() {
  const { form } = useFormContext();
  return (
    <>
      <form.AppField
        name="rawMaterialId"
        children={(field) => (
          <field.RawMaterialCombobox id={INPUT_RAW_MATERIAL_CREATE_MATERIAL_TEST_ID} label={RAW_MATERIAL_LABEL} />
        )}
      />
      <form.AppField
        name="shapeId"
        children={(field) => <field.ShapeCombobox id={INPUT_SHAPE_CREATE_MATERIAL_TEST_ID} label={SHAPE_LABEL} />}
      />
      <form.AppField name="width" children={(field) => <field.WidthInput id={INPUT_WIDTH_CREATE_MATERIAL_TEST_ID} />} />
    </>
  );
}
