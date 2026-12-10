import { DownloadIcon, FileTextIcon, PrinterIcon } from "lucide-react";
import { useState } from "react";

import PDFViewer from "@/components/pdf/pdf-viewer";
import PrintControls from "@/components/print/print-controls";
import ButtonDeleteModel from "@/components/table/button-delete-model";
import { Button } from "@/components/ui/button";
import { FILE_BUTTON_CLASS_NAME, FILE_BUTTON_LABEL_CLASS_NAME } from "@/components/ui/class-names";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { useAppContext } from "@/contexts/app-context";
import { downloadUrl } from "@/lib/print";
import {
  BUTTON_DELETE_SELL_ORDER_FILE_TEST_ID,
  BUTTON_DOWNLOAD_SELL_ORDER_FILE_TEST_ID,
  BUTTON_PRINT_SELL_ORDER_FILE_TEST_ID,
  BUTTON_SELL_ORDER_FILE_TEST_ID,
  DIALOG_SELL_ORDER_FILE_CONTENT_TEST_ID,
} from "@/lib/test-ids";
import { DOWNLOAD_LABEL, PRINT_LABEL } from "@/messages/common";
import {
  DELETE_SELL_ORDER_FILE_MESSAGE,
  DELETE_SELL_ORDER_FILE_TITLE,
  SELL_ORDER_FILE_DELETED_MESSAGE,
  VIEW_FILE_LABEL,
} from "@/messages/sell-order";
import type { TSellOrder } from "@/schemas/sell-order";
import trpc from "@/trpc/trpc-client";

function getSellOrderFileUrl(sellOrderId: number, fileUploadedAt: Date) {
  // Uploading a new file replaces the previous one, so the URL carries the upload timestamp to keep the browser from
  // showing a previously cached version of the Pedido de venta.
  return `/api/files/sell-order/${sellOrderId}?uploadedAt=${fileUploadedAt.getTime()}`;
}

interface DialogSellOrderFileProps {
  sellOrder?: Pick<TSellOrder, "id" | "fileUploadedAt">;
  // Picked in the form and not saved yet, so it is previewed instead of the saved file
  pendingFile?: File | null;
  label?: string;
}

export default function DialogSellOrderFile({ sellOrder, pendingFile, label }: DialogSellOrderFileProps) {
  const { isAdmin, showToastOnTRPCMutation } = useAppContext();
  const fileUploadedAt = sellOrder?.fileUploadedAt ?? null;
  const isSavedFile = pendingFile == null;

  const [previewUrl, setPreviewUrl] = useState<string>();

  if (!isAdmin) return null;

  return (
    <>
      <Button
        testId={BUTTON_SELL_ORDER_FILE_TEST_ID}
        size={label === undefined ? "icon" : undefined}
        className={label === undefined ? undefined : FILE_BUTTON_CLASS_NAME}
        title={VIEW_FILE_LABEL}
        disabled={isSavedFile && fileUploadedAt === null}
        onClick={() => {
          if (!isSavedFile) {
            setPreviewUrl(URL.createObjectURL(pendingFile));
          } else if (sellOrder && fileUploadedAt !== null) {
            setPreviewUrl(getSellOrderFileUrl(sellOrder.id, fileUploadedAt));
          }
        }}
      >
        <FileTextIcon />
        {label !== undefined && <span className={FILE_BUTTON_LABEL_CLASS_NAME}>{label}</span>}
      </Button>
      <Dialog
        open={previewUrl !== undefined}
        onOpenChange={(open) => {
          if (open) return;
          if (!isSavedFile && previewUrl !== undefined) {
            URL.revokeObjectURL(previewUrl);
          }
          setPreviewUrl(undefined);
        }}
      >
        <DialogContent data-testid={DIALOG_SELL_ORDER_FILE_CONTENT_TEST_ID}>
          <DialogHeader>
            <DialogTitle>{isSavedFile ? `Pedido de venta ${sellOrder?.id}` : pendingFile.name}</DialogTitle>
          </DialogHeader>
          <PDFViewer url={previewUrl} />
          {isSavedFile && sellOrder && (
            <DialogFooter>
              <ButtonDeleteModel
                dialogTriggerTestId={BUTTON_DELETE_SELL_ORDER_FILE_TEST_ID}
                dialogTitle={DELETE_SELL_ORDER_FILE_TITLE}
                dialogDescription={DELETE_SELL_ORDER_FILE_MESSAGE}
                onConfirm={async () => {
                  const result = await showToastOnTRPCMutation({
                    mutation: trpc.sellOrder.deleteFile.mutate(sellOrder.id),
                    onSuccess: { title: SELL_ORDER_FILE_DELETED_MESSAGE },
                  });
                  if (result !== null) {
                    setPreviewUrl(undefined);
                  }
                }}
              />
              <Button
                testId={BUTTON_DOWNLOAD_SELL_ORDER_FILE_TEST_ID}
                variant="secondary"
                onClick={() => {
                  if (previewUrl === undefined) return;
                  downloadUrl(previewUrl, `Pedido de venta ${sellOrder.id}.pdf`);
                }}
              >
                <DownloadIcon />
                {DOWNLOAD_LABEL}
              </Button>
              <Separator orientation="vertical" />
              <PrintControls>
                {(printPdf, isPrinting) => (
                  <Button
                    testId={BUTTON_PRINT_SELL_ORDER_FILE_TEST_ID}
                    disabled={isPrinting}
                    onClick={async () => printPdf(previewUrl)}
                  >
                    <PrinterIcon />
                    {PRINT_LABEL}
                  </Button>
                )}
              </PrintControls>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
