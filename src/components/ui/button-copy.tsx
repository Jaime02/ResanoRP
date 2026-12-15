import { CheckIcon, CopyIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useAppContext } from "@/contexts/app-context";
import { BUTTON_COPY_TEST_ID } from "@/lib/test-ids";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";
import { COPY_LABEL } from "@/messages/common";

interface ButtonCopyProps extends React.ComponentProps<typeof Button> {
  value?: string;
  html?: string;
  copiedTitle?: string;
  getClipboardContent?: () => Promise<{ value: string; html?: string }>;
}

export default function ButtonCopy({ value, html, copiedTitle, getClipboardContent, ...props }: ButtonCopyProps) {
  const { toaster } = useAppContext();
  const [hasCopied, setHasCopied] = useState(false);
  const [isCopying, setIsCopying] = useState(false);

  useEffect(() => {
    if (hasCopied) {
      const timer = setTimeout(() => {
        setHasCopied(false);
      }, 2000);
      return () => {
        clearTimeout(timer);
      };
    }
  }, [hasCopied]);

  const handleCopy = useCallback(async () => {
    setIsCopying(true);
    try {
      let content: { value: string; html?: string };
      if (getClipboardContent === undefined) {
        if (value === undefined) {
          return;
        }
        content = { value, html };
        await (content.html === undefined
          ? navigator.clipboard.writeText(content.value)
          : navigator.clipboard.write([
              new ClipboardItem({
                "text/html": new Blob([content.html], { type: "text/html" }),
                "text/plain": new Blob([content.value], { type: "text/plain" }),
              }),
            ]));
      } else {
        const contentPromise = getClipboardContent();
        const writePromise = navigator.clipboard.write([
          new ClipboardItem({
            "text/html": contentPromise.then(({ html }) => new Blob([html ?? ""], { type: "text/html" })),
            "text/plain": contentPromise.then(({ value }) => new Blob([value], { type: "text/plain" })),
          }),
        ]);
        content = await contentPromise;
        await writePromise;
      }
      toaster.info({ timeout: 2000, title: copiedTitle ?? `Copiado "${content.value}"` });
      setHasCopied(true);
    } catch (err) {
      await log(LoggerLevels.error, LogMessages.clipboardCopyFailed, {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsCopying(false);
    }
  }, [copiedTitle, getClipboardContent, html, toaster, value]);

  return (
    <Button
      testId={BUTTON_COPY_TEST_ID}
      variant={hasCopied ? "success" : "secondary"}
      size="icon"
      title={COPY_LABEL}
      onClick={async () => handleCopy()}
      {...props}
      disabled={props.disabled === true || isCopying}
    >
      {hasCopied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

export function ButtonCopyLayout({ children, ...props }: ButtonCopyProps) {
  return (
    <div className="flex flex-row items-center gap-1">
      {props.value !== undefined && <ButtonCopy {...props} />}
      {children}
    </div>
  );
}
