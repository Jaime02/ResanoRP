import type { BaseMachine } from "@/types/machine";

// The width is free text, parts without a numeric width can't rule out any machine
export function getNumericPartWidth(partWidth: string | null | undefined) {
  const width = partWidth == null ? Number.NaN : Number(partWidth);
  return Number.isNaN(width) ? undefined : width;
}

export function isMachineCompatible(
  machine: Pick<BaseMachine, "maxDiameter" | "minDiameter">,
  partWidth: number | undefined,
) {
  return (
    partWidth === undefined ||
    ((machine.minDiameter ?? partWidth) <= partWidth && partWidth <= (machine.maxDiameter ?? partWidth))
  );
}
