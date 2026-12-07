import { EditIcon, PlusIcon } from "lucide-react";

import ButtonDeleteModel from "@/components/table/button-delete-model";
import ButtonRestoreModel from "@/components/table/button-restore-model";
import { Button } from "@/components/ui/button";
import { PendingScope } from "@/components/ui/pending-scope";
import { BUTTON_EDIT_TEST_ID, BUTTON_SUCCESS_TEST_ID } from "@/lib/test-ids";
import { EDIT_LABEL, SELECT_LABEL } from "@/messages/common";

interface ModelActionsProps {
  disabled?: boolean;
  onSuccess?: () => void | Promise<unknown>;
  successTitle?: string;
  onEdit?: () => void;
  deleteButton?: React.ComponentProps<typeof ButtonDeleteModel>;
  restoreButton?: React.ComponentProps<typeof ButtonRestoreModel>;
  extraComponentsStart?: React.ReactNode;
  extraComponentsEnd?: React.ReactNode;
  buttonSuccessTestId?: string;
  buttonEditTestId?: string;
}

export function ModelActions({
  disabled,
  onSuccess,
  successTitle = SELECT_LABEL,
  onEdit,
  deleteButton,
  restoreButton,
  extraComponentsStart,
  extraComponentsEnd,
  buttonSuccessTestId = BUTTON_SUCCESS_TEST_ID,
  buttonEditTestId = BUTTON_EDIT_TEST_ID,
}: ModelActionsProps) {
  return (
    <PendingScope>
      <div className="flex justify-center gap-2">
        {extraComponentsStart}
        {onSuccess && (
          <Button
            testId={buttonSuccessTestId}
            size="icon"
            variant="success"
            title={successTitle}
            onClick={onSuccess}
            disabled={disabled}
          >
            <PlusIcon />
          </Button>
        )}
        {onEdit && (
          <Button testId={buttonEditTestId} size="icon" title={EDIT_LABEL} onClick={onEdit} disabled={disabled}>
            <EditIcon />
          </Button>
        )}
        {deleteButton && <ButtonDeleteModel disabled={disabled} {...deleteButton} />}
        {restoreButton && <ButtonRestoreModel disabled={disabled} {...restoreButton} />}
        {extraComponentsEnd}
      </div>
    </PendingScope>
  );
}
