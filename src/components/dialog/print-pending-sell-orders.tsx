import { DownloadIcon, PrinterIcon } from "lucide-react";
import { useState } from "react";

import PDFViewer from "@/components/pdf/pdf-viewer";
import PrintControls from "@/components/print/print-controls";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { useAppContext } from "@/contexts/app-context";
import { downloadUrl } from "@/lib/print";
import {
  BUTTON_DOWNLOAD_PENDING_SELL_ORDERS_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_ONCE_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_WITHOUT_CHECKBOXES_TEST_ID,
  BUTTON_PRINT_PENDING_SELL_ORDERS_WITH_CHECKBOXES_TEST_ID,
  DIALOG_PENDING_SELL_ORDERS_CHECKBOXES_CONTENT_TEST_ID,
  DIALOG_PRINT_PENDING_SELL_ORDERS_CONTENT_TEST_ID,
} from "@/lib/test-ids";
import { DOWNLOAD_LABEL, PRINT_LABEL } from "@/messages/common";
import {
  PENDING_SELL_ORDERS_TITLE,
  PRINT_PENDING_SELL_ORDERS_MESSAGE,
  PRINT_PENDING_SELL_ORDERS_TITLE,
  WITH_COLUMNS_LABEL,
  WITHOUT_COLUMNS_LABEL,
} from "@/messages/sell-order";

interface DialogPrintPendingSellOrdersProps {
  clientId: number | null;
  disabled?: boolean;
}

export default function DialogPrintPendingSellOrders({
  clientId,
  disabled = false,
}: DialogPrintPendingSellOrdersProps) {
  const { isAdmin } = useAppContext();

  const [isAskingForCheckboxes, setIsAskingForCheckboxes] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string>();

  function openPreview(withCheckboxes: boolean) {
    setIsAskingForCheckboxes(false);
    // The pending lines change over time, so the timestamp keeps the browser from reusing a cached document
    setPreviewUrl(
      `/api/files/pending-sell-orders/${clientId}?withCheckboxes=${withCheckboxes}&generatedAt=${Date.now()}`,
    );
  }

  return (
    <>
      <Button
        testId={BUTTON_PRINT_PENDING_SELL_ORDERS_TEST_ID}
        disabled={disabled || clientId === null}
        size="icon"
        title={PRINT_PENDING_SELL_ORDERS_TITLE}
        onClick={() => {
          if (isAdmin) {
            setIsAskingForCheckboxes(true);
            return;
          }
          openPreview(true);
        }}
      >
        <PrinterIcon />
      </Button>
      <AlertDialog open={isAskingForCheckboxes} onOpenChange={setIsAskingForCheckboxes}>
        <AlertDialogContent data-testid={DIALOG_PENDING_SELL_ORDERS_CHECKBOXES_CONTENT_TEST_ID}>
          <AlertDialogTitle>{PRINT_PENDING_SELL_ORDERS_TITLE}</AlertDialogTitle>
          <AlertDialogDescription>{PRINT_PENDING_SELL_ORDERS_MESSAGE}</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogAction
              testId={BUTTON_PRINT_PENDING_SELL_ORDERS_WITHOUT_CHECKBOXES_TEST_ID}
              variant="secondary"
              onClick={() => openPreview(false)}
            >
              {WITHOUT_COLUMNS_LABEL}
            </AlertDialogAction>
            <AlertDialogAction
              testId={BUTTON_PRINT_PENDING_SELL_ORDERS_WITH_CHECKBOXES_TEST_ID}
              variant="success"
              onClick={() => openPreview(true)}
            >
              {WITH_COLUMNS_LABEL}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog
        open={previewUrl !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewUrl(undefined);
          }
        }}
      >
        <DialogContent data-testid={DIALOG_PRINT_PENDING_SELL_ORDERS_CONTENT_TEST_ID}>
          <DialogHeader>
            <DialogTitle>{PENDING_SELL_ORDERS_TITLE}</DialogTitle>
          </DialogHeader>
          <PDFViewer url={previewUrl} landscape />
          <DialogFooter>
            <Button
              testId={BUTTON_DOWNLOAD_PENDING_SELL_ORDERS_TEST_ID}
              variant="secondary"
              onClick={() => {
                if (previewUrl === undefined) return;
                downloadUrl(previewUrl);
              }}
            >
              <DownloadIcon />
              {DOWNLOAD_LABEL}
            </Button>
            <Separator orientation="vertical" />
            <PrintControls>
              {(printPdf, isPrinting) => (
                <Button
                  testId={BUTTON_PRINT_PENDING_SELL_ORDERS_ONCE_TEST_ID}
                  disabled={isPrinting}
                  onClick={async () => printPdf(previewUrl)}
                >
                  <PrinterIcon />
                  {PRINT_LABEL}
                </Button>
              )}
            </PrintControls>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
