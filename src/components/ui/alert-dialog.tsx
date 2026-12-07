import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import * as React from "react";

import { Button, type ButtonProps } from "@/components/ui/button";
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { PendingScope } from "@/components/ui/pending-scope";
import { usePendingTracker } from "@/contexts/pending-scope-context";
import { BUTTON_ACTION_TEST_ID } from "@/lib/test-ids";

// The dialog closes as soon as its action is clicked, so the trigger shares its scope to stay disabled until the action
// settles, instead of letting the same action run again
function AlertDialog({ children, ...props }: React.ComponentProps<typeof BaseAlertDialog.Root>) {
  return (
    <PendingScope>
      <BaseAlertDialog.Root {...props}>{children}</BaseAlertDialog.Root>
    </PendingScope>
  );
}

function AlertDialogAction({
  testId = BUTTON_ACTION_TEST_ID,
  variant = "destructive",
  onClick,
  ...props
}: Omit<React.ComponentProps<typeof BaseAlertDialog.Close>, "onClick"> & ButtonProps) {
  const { track } = usePendingTracker();
  return (
    <BaseAlertDialog.Close
      render={<Button testId={testId} variant={variant} />}
      onClick={(event) => track(onClick?.(event))}
      {...props}
    />
  );
}

function AlertDialogTitle({ ...props }: React.ComponentProps<typeof DialogTitle>) {
  return (
    <DialogHeader>
      <DialogTitle {...props} />
    </DialogHeader>
  );
}

export {
  AlertDialog,
  DialogTrigger as AlertDialogTrigger,
  DialogContent as AlertDialogContent,
  DialogFooter as AlertDialogFooter,
  DialogDescription as AlertDialogDescription,
  AlertDialogAction,
  AlertDialogTitle,
};
