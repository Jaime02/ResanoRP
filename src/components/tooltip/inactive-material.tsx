import TooltipWarning from "@/components/tooltip/warning";
import { formatInactiveMaterialMessage } from "@/lib/formatters";
import { TOOLTIP_INACTIVE_MATERIAL_TEST_ID } from "@/lib/test-ids";

interface TooltipInactiveMaterialProps {
  material: Parameters<typeof formatInactiveMaterialMessage>[0];
  children: React.ReactNode;
}

export default function TooltipInactiveMaterial({ material, children }: TooltipInactiveMaterialProps) {
  return (
    <TooltipWarning testId={TOOLTIP_INACTIVE_MATERIAL_TEST_ID} message={formatInactiveMaterialMessage(material)}>
      {children}
    </TooltipWarning>
  );
}
