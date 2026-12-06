import { useEffect, useRef, useState } from "react";

// Crossing rows on the way to another one would otherwise start and cancel a PDF load per row
const ROW_PREVIEW_HOVER_DELAY_MS = 100;

// The hovered row is shown until a row is clicked, which pins it until it is clicked again
export function useRowPreview<TPreview>(getKey: (preview: TPreview) => unknown) {
  const [hovered, setHovered] = useState<TPreview | null>(null);
  const [pinned, setPinned] = useState<TPreview | null>(null);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(
    () => () => {
      clearTimeout(hoverTimeoutRef.current);
    },
    [],
  );

  const isPinned = (preview: TPreview) => pinned !== null && getKey(pinned) === getKey(preview);

  return {
    shown: pinned ?? hovered,
    getRowProps: <TRow>(toPreview: (row: TRow) => TPreview) => ({
      onRowHover: (row: TRow | null) => {
        clearTimeout(hoverTimeoutRef.current);
        if (row !== null && pinned === null) {
          hoverTimeoutRef.current = setTimeout(() => setHovered(toPreview(row)), ROW_PREVIEW_HOVER_DELAY_MS);
        }
      },
      onRowClick: (row: TRow) => {
        clearTimeout(hoverTimeoutRef.current);
        const preview = toPreview(row);
        setHovered(preview);
        setPinned(isPinned(preview) ? null : preview);
      },
      isRowSelected: (row: TRow) => isPinned(toPreview(row)),
    }),
  };
}
