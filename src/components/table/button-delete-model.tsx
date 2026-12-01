import { Trash2Icon } from "lucide-react";

import ButtonModelAction from "@/components/table/button-model-action";
import type { ButtonModelActionProps } from "@/components/table/button-model-action";
import { BUTTON_DELETE_TEST_ID, DIALOG_DELETE_MODEL_CONTENT_TEST_ID } from "@/lib/test-ids";
import { DELETE_LABEL } from "@/messages/common";

type ButtonDeleteModelProps = Omit<
  ButtonModelActionProps,
  "dialogTriggerTestId" | "dialogContentTestId" | "variant" | "icon" | "actionText"
> &
  Partial<Pick<ButtonModelActionProps, "dialogTriggerTestId">>;

export default function ButtonDeleteModel({
  dialogTriggerTestId = BUTTON_DELETE_TEST_ID,
  ...props
}: ButtonDeleteModelProps) {
  return (
    <ButtonModelAction
      dialogTriggerTestId={dialogTriggerTestId}
      dialogContentTestId={DIALOG_DELETE_MODEL_CONTENT_TEST_ID}
      variant="destructive"
      icon={<Trash2Icon />}
      actionText={DELETE_LABEL}
      {...props}
    />
  );
}
