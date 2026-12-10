import { ClientOnly } from "@tanstack/react-router";
import { Maximize2Icon, Minimize2Icon, RotateCwIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import type { ComponentType } from "react";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import PDFPagePlaceholder from "@/components/pdf/pdf-page-placeholder";
import type { PDFViewerClientProps } from "@/components/pdf/pdf-viewer-client";
import { Button } from "@/components/ui/button";
import { DEFAULT_PDF_SCALE, MAX_PDF_SCALE, MIN_PDF_SCALE, PDF_SCALE_STEP } from "@/lib/pdf";
import { PDF_VIEWER_TEST_ID } from "@/lib/test-ids";
import { cn } from "@/lib/utils";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";
import {
  EXIT_FULL_SCREEN_LABEL,
  FULL_SCREEN_LABEL,
  ROTATE_LABEL,
  ZOOM_IN_LABEL,
  ZOOM_OUT_LABEL,
} from "@/messages/common";

let PDFViewerClient: ComponentType<PDFViewerClientProps>;

// oxlint-disable-next-line typescript/no-unnecessary-condition
if (import.meta.env?.VITE_ENV_NAME !== "test") {
  PDFViewerClient = lazy(async () =>
    import("./pdf-viewer-client").then((module) => ({ default: module.PDFViewerClient })),
  );
}

const clampScale = (scale: number) => Math.min(Math.max(scale, MIN_PDF_SCALE), MAX_PDF_SCALE);
const roundScale = (scale: number) => Math.round(clampScale(scale) * 10) / 10;

const getTouchDistance = (touches: React.TouchList) =>
  Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);

// The whole page can be in full screen too, which is not this viewer's
const isElementFullscreen = (element: Element | null) => element !== null && document.fullscreenElement === element;

interface Pinch {
  distance: number;
  offsetX: number;
  offsetY: number;
  originX: number;
  originY: number;
  ratio: number;
}

interface PDFViewerProps {
  url?: string;
  initialScale?: number;
  landscape?: boolean;
  fullScreen?: boolean;
  pdfViewerClassName?: string;
  renderHeader?: (toolbar: React.ReactNode, disabled: boolean) => React.ReactNode;
  fullScreenContent?: React.ReactNode;
  onFullScreenChange?: (isFullScreen: boolean) => void;
}

export default function PDFViewer({
  url,
  initialScale = DEFAULT_PDF_SCALE,
  landscape = false,
  fullScreen,
  pdfViewerClassName,
  renderHeader,
  fullScreenContent,
  onFullScreenChange,
}: PDFViewerProps) {
  const [scale, setScale] = useState(initialScale);
  const [internalFullscreen, setInternalFullscreen] = useState(false);
  // The test build renders no PDFViewerClient, the only one that ends the loading
  const [loading, setLoading] = useState(import.meta.env.VITE_ENV_NAME !== "test");
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinchRef = useRef<Pinch | null>(null);
  const pendingScrollRef = useRef<{ left: number; top: number } | null>(null);
  const [rotation, setRotation] = useState(0);

  const isControlled = fullScreen !== undefined;
  const isFullscreen = isControlled ? fullScreen : internalFullscreen;

  const zoomIn = useCallback(() => {
    setScale((prev) => roundScale(prev + PDF_SCALE_STEP));
  }, []);

  const zoomOut = useCallback(() => {
    setScale((prev) => roundScale(prev - PDF_SCALE_STEP));
  }, []);

  // The pages only take their new size once the scale renders, so the pinched point is scrolled back under the fingers
  useLayoutEffect(() => {
    if (pendingScrollRef.current) {
      containerRef.current?.scrollTo(pendingScrollRef.current);
      pendingScrollRef.current = null;
    }
  }, [scale]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const isCurrentlyFullscreen = isElementFullscreen(containerRef.current);
      if (!isControlled) {
        setInternalFullscreen(isCurrentlyFullscreen);
      }
      onFullScreenChange?.(isCurrentlyFullscreen);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, [isControlled, onFullScreenChange]);

  useEffect(() => {
    if (!isControlled) {
      return;
    }
    const syncFullscreen = async () => {
      const isCurrentlyFullscreen = isElementFullscreen(containerRef.current);
      if (fullScreen && !isCurrentlyFullscreen) {
        try {
          await containerRef.current?.requestFullscreen();
        } catch (err) {
          await log(LoggerLevels.error, LogMessages.fullscreenEnableFailed, { error: err });
        }
      } else if (!fullScreen && isCurrentlyFullscreen) {
        try {
          await document.exitFullscreen();
        } catch (err) {
          await log(LoggerLevels.error, LogMessages.fullscreenExitFailed, { error: err });
        }
      }
    };
    void syncFullscreen();
  }, [fullScreen, isControlled]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!isElementFullscreen(containerRef.current)) {
        await containerRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      await log(LoggerLevels.error, LogMessages.fullscreenEnableFailed, { error: err });
    }
  }, []);

  const rotateDocument = useCallback(() => {
    setRotation((prev) => (prev + 90) % 360);
  }, []);

  if (isControlled && !fullScreen) {
    return null;
  }

  const disabled = loading || error !== null;

  const startPinch = (event: React.TouchEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (event.touches.length !== 2 || disabled || !container || !content) {
      return;
    }
    const rect = container.getBoundingClientRect();
    const offsetX = (event.touches[0].clientX + event.touches[1].clientX) / 2 - rect.left;
    const offsetY = (event.touches[0].clientY + event.touches[1].clientY) / 2 - rect.top;
    const originX = container.scrollLeft + offsetX - content.offsetLeft;
    const originY = container.scrollTop + offsetY - content.offsetTop;
    content.style.transformOrigin = `${originX}px ${originY}px`;
    pinchRef.current = { distance: getTouchDistance(event.touches), offsetX, offsetY, originX, originY, ratio: 1 };
  };

  // Scaling the rendered pages with CSS while the fingers move avoids redrawing every page on each touch move
  const movePinch = (event: React.TouchEvent<HTMLDivElement>) => {
    const pinch = pinchRef.current;
    if (!pinch || event.touches.length !== 2 || !contentRef.current) {
      return;
    }
    pinch.ratio = clampScale((scale * getTouchDistance(event.touches)) / pinch.distance) / scale;
    contentRef.current.style.transform = `scale(${pinch.ratio})`;
  };

  const endPinch = () => {
    const pinch = pinchRef.current;
    const content = contentRef.current;
    if (!pinch || !content) {
      return;
    }
    pinchRef.current = null;
    content.style.transform = "";
    const newScale = roundScale(scale * pinch.ratio);
    if (newScale === scale) {
      return;
    }
    const ratio = newScale / scale;
    pendingScrollRef.current = {
      left: pinch.originX * ratio + content.offsetLeft - pinch.offsetX,
      top: pinch.originY * ratio + content.offsetTop - pinch.offsetY,
    };
    setScale(newScale);
  };

  const toolbar = (
    <PDFViewerToolbar
      fullScreen={false}
      zoomIn={zoomIn}
      zoomOut={zoomOut}
      toggleFullscreen={toggleFullscreen}
      rotateDocument={rotateDocument}
      disabled={disabled}
      scale={scale}
    />
  );
  const placeholder = <PDFPagePlaceholder scale={scale} landscape={landscape} />;

  return (
    <div className="flex h-full max-h-[80vh] min-h-0 flex-1 flex-col items-center gap-1">
      {!isFullscreen && (renderHeader ? renderHeader(toolbar, disabled) : toolbar)}
      <div
        ref={containerRef}
        data-testid={PDF_VIEWER_TEST_ID}
        data-scale={scale}
        onTouchStart={startPinch}
        onTouchMove={movePinch}
        onTouchEnd={endPinch}
        onTouchCancel={endPinch}
        className={cn(
          "relative flex min-h-0 max-w-[70vw] min-w-0 flex-1 touch-pan-x touch-pan-y resize flex-col gap-2 space-y-2 overflow-auto border bg-background p-4",
          pdfViewerClassName,
        )}
      >
        {isFullscreen && (
          <PDFViewerToolbar
            fullScreen
            zoomIn={zoomIn}
            zoomOut={zoomOut}
            toggleFullscreen={toggleFullscreen}
            rotateDocument={rotateDocument}
            disabled={loading || error !== null}
            scale={scale}
          />
        )}
        {isFullscreen && fullScreenContent}
        <div ref={contentRef}>
          {/* pdf.js reads document as soon as it loads, which fails a server render */}
          <ClientOnly fallback={placeholder}>
            <Suspense fallback={placeholder}>
              {import.meta.env.VITE_ENV_NAME !== "test" && (
                <PDFViewerClient
                  url={url}
                  scale={scale}
                  rotation={rotation}
                  landscape={landscape}
                  setLoading={setLoading}
                  setError={setError}
                />
              )}
            </Suspense>
          </ClientOnly>
        </div>
      </div>
    </div>
  );
}

interface PDFViewerToolbarProps {
  className?: string;
  fullScreen?: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  toggleFullscreen: () => Promise<void>;
  rotateDocument: () => void;
  disabled: boolean;
  scale: number;
}

function PDFViewerToolbar({
  className,
  fullScreen = false,
  zoomIn,
  zoomOut,
  toggleFullscreen,
  rotateDocument,
  disabled,
  scale,
}: PDFViewerToolbarProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-2",
        fullScreen ? "fixed top-4 right-6 z-20 flex-col-reverse" : "flex-row",
        className,
      )}
    >
      <Button size="icon" variant="secondary" title={ZOOM_OUT_LABEL} onClick={zoomOut} disabled={disabled}>
        <ZoomOutIcon />
      </Button>
      <span className="w-[4ch] text-center text-sm text-muted-foreground">{`${Math.round(scale * 100)}%`}</span>
      <Button size="icon" variant="secondary" title={ZOOM_IN_LABEL} onClick={zoomIn} disabled={disabled}>
        <ZoomInIcon />
      </Button>
      <Button size="icon" variant="secondary" title={ROTATE_LABEL} onClick={rotateDocument} disabled={disabled}>
        <RotateCwIcon />
      </Button>
      <Button
        size="icon"
        variant="secondary"
        title={fullScreen ? EXIT_FULL_SCREEN_LABEL : FULL_SCREEN_LABEL}
        onClick={() => void toggleFullscreen()}
        disabled={disabled}
      >
        {fullScreen ? <Minimize2Icon /> : <Maximize2Icon />}
      </Button>
    </div>
  );
}
