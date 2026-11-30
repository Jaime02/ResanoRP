import { FileXIcon } from "lucide-react";
import { useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";

import PDFPagePlaceholder from "@/components/pdf/pdf-page-placeholder";
import log from "@/logging/log";
import { LogMessages, LoggerLevels } from "@/logging/types";
import { PDF_LOAD_ERROR_MESSAGE } from "@/messages/common";

import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

// Without a given worker, PDF.js starts one per document and terminates it with the document, reloading the script on
// every file change. A worker passed in is never destroyed by the documents, unlike a shared workerPort
const documentOptions = { wasmUrl: "/pdfjs-wasm/", worker: new pdfjs.PDFWorker() };

export interface PDFViewerClientProps {
  url?: string;
  scale: number;
  rotation: number;
  landscape: boolean;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
}

export function PDFViewerClient({ url, scale, rotation, landscape, setLoading, setError }: PDFViewerClientProps) {
  const [pagesCount, setPagesCount] = useState(0);
  // Dialogs clear the url when closing, keeping the last one avoids collapsing the viewer during the exit animation
  const [file, setFile] = useState(url);
  if (url !== undefined && url !== file) {
    setFile(url);
  }

  function onDocumentLoadSuccess({ numPages }: { numPages: number }) {
    setPagesCount(numPages);
    setLoading(false);
    setError(null);
  }

  async function onDocumentLoadError(error: Error) {
    await log(LoggerLevels.error, LogMessages.pdfLoadFailed, { error });
    setError(error.message);
    setLoading(false);
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <Document
        file={file}
        options={documentOptions}
        suspense={false}
        onLoadSuccess={onDocumentLoadSuccess}
        onLoadError={onDocumentLoadError}
        onLoadProgress={() => {
          setLoading(true);
        }}
        className="flex flex-col gap-4"
        loading={<PDFPagePlaceholder scale={scale} landscape={landscape} />}
        error={
          <PDFPagePlaceholder scale={scale} landscape={landscape}>
            <FileXIcon className="size-16 text-destructive" />
            <p className="font-semibold text-destructive">{PDF_LOAD_ERROR_MESSAGE}</p>
          </PDFPagePlaceholder>
        }
      >
        {Array.from(new Array(pagesCount), (_, index) => (
          <RotatedPage
            key={index}
            pageNumber={index + 1}
            scale={scale}
            rotation={rotation}
            loading={<PDFPagePlaceholder scale={scale} landscape={landscape} />}
          />
        ))}
      </Document>
    </div>
  );
}

interface RotatedPageProps {
  pageNumber: number;
  scale: number;
  rotation: number;
  loading: React.ReactNode;
}

// A rotate given to the Page replaces the /Rotate of the file (many Planos are portrait pages turned 90 degrees), so
// the viewer's rotation is added to it. pdf.js reduces the sum modulo 360
function RotatedPage({ pageNumber, scale, rotation, loading }: RotatedPageProps) {
  const [fileRotation, setFileRotation] = useState<number>();
  return (
    <Page
      pageNumber={pageNumber}
      scale={scale}
      rotate={fileRotation === undefined ? undefined : fileRotation + rotation}
      onLoadSuccess={(page) => {
        setFileRotation(page.rotate);
      }}
      renderAnnotationLayer
      renderTextLayer
      loading={loading}
      className="shadow-xl outline outline-border"
    />
  );
}
