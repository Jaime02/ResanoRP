import { UploadIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import type { DropEvent, DropzoneOptions, FileRejection } from "react-dropzone";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { FILE_BUTTON_CLASS_NAME, FILE_BUTTON_LABEL_CLASS_NAME } from "@/components/ui/class-names";
import {
  BUTTON_CANCEL_TEST_ID,
  BUTTON_CLEAR_TEST_ID,
  DIALOG_REPLACE_FILE_CONTENT_TEST_ID,
  INPUT_HIDDEN_TEST_ID,
  INPUT_VISIBLE_TEST_ID,
  BUTTON_UPLOAD_FILE_TEST_ID,
} from "@/lib/test-ids";
import { cn } from "@/lib/utils";
import {
  CANCEL_LABEL,
  CLEAR_SELECTION_LABEL,
  DROP_FILE_PLACEHOLDER,
  REPLACE_LABEL,
  UPLOAD_FILE_LABEL,
  getDropFilesPlaceholder,
} from "@/messages/common";

export type DropzoneProps = Omit<DropzoneOptions, "onDrop"> & {
  id?: string;
  testId?: string;
  filterFieldName: string;
  required?: boolean;
  allowMultipleFiles?: boolean;
  src?: Array<File> | File | null;
  // Names a file saved before, shown while no file is picked
  currentFileLabel?: string;
  // Asked before a pick while only the current file is shown, so it is not replaced by mistake
  replaceConfirmation?: { title: string; description: string };
  // Takes the label of the picked or current file, and the upload button shrinks to an icon beside it
  renderViewButton?: (fileLabel: string) => React.ReactNode;
  onDrop?: (acceptedFiles: Array<File>, fileRejections: Array<FileRejection>, event: DropEvent) => void;
  onClear?: () => void;
};

export function Dropzone({
  id,
  testId,
  filterFieldName,
  required = false,
  accept,
  allowMultipleFiles = false,
  maxFiles = 1,
  maxSize,
  minSize,
  onError,
  src,
  currentFileLabel,
  replaceConfirmation,
  renderViewButton,
  disabled = false,
  onDrop,
  onClear,
  ...props
}: DropzoneProps) {
  const hiddenInputRef = useRef<HTMLInputElement | null>(null);
  const [pickToConfirm, setPickToConfirm] = useState<(() => void) | null>(null);
  const files = src == null ? [] : Array.isArray(src) ? src : [src];
  const confirmsPick = replaceConfirmation !== undefined && currentFileLabel !== undefined && files.length === 0;
  const fileLabel =
    files.length > 0 ? new Intl.ListFormat("es").format(files.map((file) => file.name)) : currentFileLabel;
  const showsViewButton = renderViewButton !== undefined && fileLabel !== undefined;

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    accept,
    disabled,
    maxFiles,
    maxSize,
    minSize,
    multiple: allowMultipleFiles,
    // The whole row takes drops, but only the upload button opens the file dialog
    noClick: true,
    noKeyboard: true,
    onDrop: (acceptedFiles, fileRejections, event) => {
      if (fileRejections.length > 0) {
        const message = fileRejections.at(0)?.errors.at(0)?.message;
        onError?.(new Error(message));
        return;
      }
      const pick = () => {
        if (hiddenInputRef.current) {
          // Note the specific way we need to munge the file into the hidden input
          // https://stackoverflow.com/a/68182158/1068446
          const dataTransfer = new DataTransfer();
          acceptedFiles.forEach((v) => {
            dataTransfer.items.add(v);
          });
          hiddenInputRef.current.files = dataTransfer.files;
        }
        onDrop?.(acceptedFiles, fileRejections, event);
      };
      // A click is confirmed before the file dialog opens, only a drop is still unconfirmed
      if (confirmsPick && !Array.isArray(event) && event.type === "drop") {
        setPickToConfirm(() => pick);
        return;
      }
      pick();
    },
    onError,
    ...props,
  });

  return (
    <div
      {...getRootProps({
        id,
        "data-testid": testId,
        "data-input-type": "dropzone",
        className: "flex w-base-input flex-row items-center gap-1",
      })}
    >
      <Button
        testId={BUTTON_UPLOAD_FILE_TEST_ID}
        title={showsViewButton ? UPLOAD_FILE_LABEL : undefined}
        size={showsViewButton ? "icon" : undefined}
        className={cn(!showsViewButton && FILE_BUTTON_CLASS_NAME, isDragActive && "ring-1 ring-ring outline-none")}
        disabled={disabled}
        onClick={confirmsPick ? () => setPickToConfirm(() => open) : open}
      >
        <UploadIcon />
        {!showsViewButton && (
          <span className={FILE_BUTTON_LABEL_CLASS_NAME}>
            {fileLabel ?? (maxFiles === 1 ? DROP_FILE_PLACEHOLDER : getDropFilesPlaceholder(maxFiles))}
          </span>
        )}
      </Button>
      <input
        data-testid={INPUT_HIDDEN_TEST_ID}
        type="file"
        name={filterFieldName}
        required={required}
        className="hidden"
        ref={hiddenInputRef}
      />
      <input data-testid={INPUT_VISIBLE_TEST_ID} {...getInputProps()} />
      {showsViewButton && renderViewButton(fileLabel)}
      {!disabled && onClear && files.length > 0 && (
        <Button
          testId={BUTTON_CLEAR_TEST_ID}
          title={CLEAR_SELECTION_LABEL}
          size="icon"
          variant="destructive"
          onClick={() => {
            if (hiddenInputRef.current) {
              hiddenInputRef.current.value = "";
            }
            onClear();
          }}
        >
          <XIcon />
        </Button>
      )}
      {replaceConfirmation && (
        <AlertDialog open={pickToConfirm !== null} onOpenChange={(isOpen) => !isOpen && setPickToConfirm(null)}>
          <AlertDialogContent data-testid={DIALOG_REPLACE_FILE_CONTENT_TEST_ID}>
            <AlertDialogTitle>{replaceConfirmation.title}</AlertDialogTitle>
            <AlertDialogDescription>{replaceConfirmation.description}</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogAction testId={BUTTON_CANCEL_TEST_ID} variant="secondary">
                {CANCEL_LABEL}
              </AlertDialogAction>
              <AlertDialogAction onClick={() => pickToConfirm?.()}>
                <UploadIcon />
                {REPLACE_LABEL}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
