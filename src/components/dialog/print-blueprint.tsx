import { PrinterIcon } from "lucide-react";
import { useState } from "react";

import { ComboboxPrinter } from "@/components/print/print-controls";
import { usePrintControls } from "@/components/print/use-print-controls";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import FieldLabel from "@/form/components/field-label";
import FieldLayoutContainer from "@/form/components/field-layout-container";
import {
  BUTTON_PRINT_BLUEPRINT_ONCE_TEST_ID,
  BUTTON_PRINT_BLUEPRINT_TEST_ID,
  DIALOG_PRINT_BLUEPRINT_CONTENT_TEST_ID,
} from "@/lib/test-ids";
import { PRINT_BLUEPRINT_LABEL } from "@/messages/blueprint";
import { PRINT_LABEL } from "@/messages/common";
import { PRINTER_LABEL } from "@/messages/printer";

interface DialogPrintBlueprintProps {
  fileUrl: string;
  disabled?: boolean;
}

export default function DialogPrintBlueprint({ fileUrl, disabled }: DialogPrintBlueprintProps) {
  const [open, setOpen] = useState(false);
  const printControls = usePrintControls({ forTags: false });

  return (
    <>
      <Button
        testId={BUTTON_PRINT_BLUEPRINT_TEST_ID}
        size="icon"
        title={PRINT_BLUEPRINT_LABEL}
        disabled={disabled}
        onClick={() => {
          setOpen(true);
        }}
      >
        <PrinterIcon />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid={DIALOG_PRINT_BLUEPRINT_CONTENT_TEST_ID}>
          <DialogHeader>
            <DialogTitle>{PRINT_BLUEPRINT_LABEL}</DialogTitle>
          </DialogHeader>
          <FieldLayoutContainer>
            <FieldLabel>{PRINTER_LABEL}</FieldLabel>
            <ComboboxPrinter printControls={printControls} />
          </FieldLayoutContainer>
          <DialogFooter>
            <Button
              testId={BUTTON_PRINT_BLUEPRINT_ONCE_TEST_ID}
              disabled={printControls.isBusy}
              onClick={async () => {
                await printControls.printPdf(fileUrl, async () => {
                  setOpen(false);
                });
              }}
            >
              <PrinterIcon />
              {PRINT_LABEL}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
