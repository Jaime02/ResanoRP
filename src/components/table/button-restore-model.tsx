import { UndoIcon } from "lucide-react";

import ButtonModelAction from "@/components/table/button-model-action";
import type { ButtonModelActionProps } from "@/components/table/button-model-action";
import { BUTTON_RESTORE_TEST_ID, DIALOG_RESTORE_MODEL_CONTENT_TEST_ID } from "@/lib/test-ids";
import { RESTORE_LABEL } from "@/messages/common";

type ButtonRestoreModelProps = Omit<
  ButtonModelActionProps,
  "dialogTriggerTestId" | "dialogContentTestId" | "variant" | "icon" | "actionText"
> &
  Partial<Pick<ButtonModelActionProps, "dialogTriggerTestId">>;

export default function ButtonRestoreModel({
  dialogTriggerTestId = BUTTON_RESTORE_TEST_ID,
  ...props
}: ButtonRestoreModelProps) {
  return (
    <ButtonModelAction
      dialogTriggerTestId={dialogTriggerTestId}
      dialogContentTestId={DIALOG_RESTORE_MODEL_CONTENT_TEST_ID}
      variant="success"
      icon={<UndoIcon />}
      actionText={RESTORE_LABEL}
      {...props}
    />
  );
}
