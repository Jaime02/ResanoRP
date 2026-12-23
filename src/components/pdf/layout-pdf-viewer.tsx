import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { BUTTON_NEXT_FILE_TEST_ID, BUTTON_PREVIOUS_FILE_TEST_ID } from "@/lib/test-ids";
import { cn } from "@/lib/utils";
import { BLUEPRINT_LABEL } from "@/messages/blueprint";
import { NEXT_PAGE_LABEL, NO_FILES_MESSAGE, PREVIOUS_PAGE_LABEL } from "@/messages/common";

interface LayoutPDFViewerProps<TBaseTypeFile = unknown> {
  files?: Array<TBaseTypeFile>;
  stackedFiles?: boolean;
  renderCard: (file: TBaseTypeFile, navigation?: React.ReactNode) => React.ReactElement;
  noFilesMessage?: string;
  layoutClassName?: string;
}

export default function LayoutPDFViewer<TBaseTypeFile>({
  files,
  stackedFiles = false,
  renderCard,
  noFilesMessage = NO_FILES_MESSAGE,
  layoutClassName,
}: LayoutPDFViewerProps<TBaseTypeFile>) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  // The files can change under the viewer, as when another Artículo is shown or the shown Plano is deleted
  const currentIndex = Math.min(selectedIndex, (files?.length ?? 0) - 1);

  const handlePrevious = () => {
    if (!files) {
      return;
    }
    setSelectedIndex(currentIndex === 0 ? files.length - 1 : currentIndex - 1);
  };

  const handleNext = () => {
    if (!files) {
      return;
    }
    setSelectedIndex(currentIndex === files.length - 1 ? 0 : currentIndex + 1);
  };

  if (!files || files.length === 0) {
    return (
      <div className="p-2 text-center text-red-500">
        <p>{noFilesMessage}</p>
      </div>
    );
  }

  if (stackedFiles) {
    const navigation =
      files.length > 1 ? (
        <div className="flex shrink-0 items-center gap-2">
          <Button
            data-testid={BUTTON_PREVIOUS_FILE_TEST_ID}
            size="icon"
            title={PREVIOUS_PAGE_LABEL}
            onClick={handlePrevious}
          >
            <ChevronLeftIcon />
          </Button>
          <span className="min-w-[8ch] text-center text-sm whitespace-nowrap tabular-nums">
            {BLUEPRINT_LABEL} {currentIndex + 1}/{files.length}
          </span>
          <Button data-testid={BUTTON_NEXT_FILE_TEST_ID} size="icon" title={NEXT_PAGE_LABEL} onClick={handleNext}>
            <ChevronRightIcon />
          </Button>
        </div>
      ) : undefined;
    return (
      <div className={cn("flex min-h-0 w-full flex-1 flex-row gap-2", layoutClassName)}>
        <div className="flex min-h-0 max-w-full flex-1 justify-center overflow-auto">
          {renderCard(files[currentIndex], navigation)}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("align-center flex flex-col flex-wrap justify-center gap-2 lg:flex-row", layoutClassName)}>
      {files.map((blueprint) => renderCard(blueprint))}
    </div>
  );
}
