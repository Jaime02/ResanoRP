import { DownloadIcon, PrinterIcon } from "lucide-react";
import { useCallback, useState } from "react";

import PDFViewer from "@/components/pdf/pdf-viewer";
import PrintControls from "@/components/print/print-controls";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { useAppContext } from "@/contexts/app-context";
import { downloadUrl } from "@/lib/print";
import {
  BUTTON_DOWNLOAD_INVOICE_TEST_ID,
  BUTTON_PRINT_INVOICE_ONCE_TEST_ID,
  BUTTON_PRINT_INVOICE_TEST_ID,
  DIALOG_PRINT_INVOICE_CONTENT_TEST_ID,
} from "@/lib/test-ids";
import { DOWNLOAD_LABEL, PRINT_LABEL } from "@/messages/common";
import { PRINT_INVOICE_LABEL } from "@/messages/invoice";
import trpc from "@/trpc/trpc-client";

function getInvoiceFileUrl(invoiceId: number) {
  // The file is overwritten on every print, so the URL carries the generation timestamp to keep the
  // browser from showing a previously cached version of the Factura.
  return `/api/files/invoice/${invoiceId}?generatedAt=${Date.now()}`;
}

interface DialogPrintInvoiceProps {
  invoiceId: number;
}

export default function DialogPrintInvoice({ invoiceId }: DialogPrintInvoiceProps) {
  const { showToastOnTRPCMutation } = useAppContext();

  const [previewUrl, setPreviewUrl] = useState<string>();
  const [isLoading, setIsLoading] = useState(false);

  const openPreview = useCallback(async () => {
    setIsLoading(true);
    await showToastOnTRPCMutation({
      mutation: trpc.invoice.print.mutate({ id: invoiceId }),
      // The file of an earlier print stays on disk, even the one of a deleted Factura whose number was given again
      onSubmit: async () => setPreviewUrl(getInvoiceFileUrl(invoiceId)),
    });
    setIsLoading(false);
  }, [invoiceId, showToastOnTRPCMutation]);

  return (
    <>
      <Button
        testId={BUTTON_PRINT_INVOICE_TEST_ID}
        size="icon"
        title={PRINT_INVOICE_LABEL}
        onClick={() => void openPreview()}
      >
        <PrinterIcon />
      </Button>
      <Dialog
        open={previewUrl !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewUrl(undefined);
          }
        }}
      >
        <DialogContent data-testid={DIALOG_PRINT_INVOICE_CONTENT_TEST_ID} isLoading={isLoading}>
          <DialogHeader>
            <DialogTitle>Factura {invoiceId}</DialogTitle>
          </DialogHeader>
          <PDFViewer url={previewUrl} />
          <DialogFooter>
            <Button
              testId={BUTTON_DOWNLOAD_INVOICE_TEST_ID}
              variant="secondary"
              onClick={() => {
                if (previewUrl === undefined) return;
                downloadUrl(previewUrl, `Factura ${invoiceId}.pdf`);
              }}
            >
              <DownloadIcon />
              {DOWNLOAD_LABEL}
            </Button>
            <Separator orientation="vertical" />
            <PrintControls>
              {(printPdf, isPrinting) => (
                <Button
                  testId={BUTTON_PRINT_INVOICE_ONCE_TEST_ID}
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
