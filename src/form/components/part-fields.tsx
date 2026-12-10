import { XIcon } from "lucide-react";
import { useMemo } from "react";

import DialogMaterialLotMovement from "@/components/dialog/material-lot-movement";
import ShapeIcon from "@/components/icons/shape";
import TooltipInactiveMaterial from "@/components/tooltip/inactive-material";
import { Badge, BadgeList } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PendingScope } from "@/components/ui/pending-scope";
import { Textarea } from "@/components/ui/textarea";
import { useAppContext } from "@/contexts/app-context";
import FieldLabel from "@/form/components/field-label";
import FieldLayoutContainer from "@/form/components/field-layout-container";
import {
  formatInactiveMaterialMessage,
  formatMaterial,
  formatPartDimension,
  formatUsedMaterialLot,
} from "@/lib/formatters";
import { getButtonRemoveUsedMaterialLotTestId, getPartMaterialTestId, getUsedMaterialLotTestId } from "@/lib/test-ids";
import { COATING_LABEL, DESCRIPTION_LABEL, SIZE_LABEL } from "@/messages/common";
import { MATERIALS_LABEL, NO_MATERIALS_ASSIGNED_MESSAGE } from "@/messages/material";
import { MATERIAL_LOT_REMOVED_MESSAGE, REMOVE_MATERIAL_LOT_LABEL } from "@/messages/material-lot";
import { PART_NO_SIZE_MESSAGE, PART_NOTES_LABEL } from "@/messages/part";
import { useQueryMaterialLotMovements, useQueryMaterialLots } from "@/queries/material-lot";
import type { TActiveProductionOrder } from "@/queries/production-order";
import trpc from "@/trpc/trpc-client";
import { MaterialLotMovementMode } from "@/types/material-lot";

function ButtonTakeMaterialLot({ materialId, productionOrderId }: { materialId: number; productionOrderId: number }) {
  const { data: materialLots, isLoading } = useQueryMaterialLots({ materialIds: [materialId] });
  const availableMaterialLots = useMemo(
    () => materialLots.filter((materialLot) => materialLot.remaining > 0),
    [materialLots],
  );

  if (availableMaterialLots.length === 0) return null;

  return (
    <DialogMaterialLotMovement
      mode={MaterialLotMovementMode.Take}
      materialLots={availableMaterialLots}
      productionOrderId={productionOrderId}
      disabled={isLoading}
      iconOnly
    />
  );
}

function MaterialLotsUsed({
  materialId,
  productionOrderId,
  canRemove,
}: {
  materialId: number;
  productionOrderId: number;
  canRemove: boolean;
}) {
  const { showToastOnTRPCMutation } = useAppContext();
  const { data: movements } = useQueryMaterialLotMovements({ productionOrderId });
  const usedMaterialLots = useMemo(() => {
    const takenOf = new Map<
      number,
      { materialLot: NonNullable<(typeof movements)[number]["materialLot"]>; taken: number; tookStock: boolean }
    >();
    for (const { materialLot, quantity } of movements) {
      if (materialLot?.materialId !== materialId) continue;
      const previous = takenOf.get(materialLot.id);
      takenOf.set(materialLot.id, {
        materialLot,
        taken: (previous?.taken ?? 0) - quantity,
        tookStock: previous?.tookStock === true || quantity !== 0,
      });
    }
    return [...takenOf.values()];
  }, [movements, materialId]);

  const removeMaterialLot = async (materialLotId: number) =>
    showToastOnTRPCMutation({
      mutation: trpc.materialLot.removeFromProductionOrder.mutate({ materialLotId, productionOrderId }),
      onSuccess: { title: MATERIAL_LOT_REMOVED_MESSAGE },
    });

  return (
    <PendingScope>
      {usedMaterialLots.map(({ materialLot, taken, tookStock }) => (
        <div key={materialLot.id} className="flex items-center gap-2">
          <Badge variant="secondary" testId={getUsedMaterialLotTestId(materialLot.id)}>
            {formatUsedMaterialLot(materialLot, taken)}
          </Badge>
          {canRemove && !tookStock && (
            <Button
              testId={getButtonRemoveUsedMaterialLotTestId(materialLot.id)}
              variant="destructive"
              size="icon"
              title={REMOVE_MATERIAL_LOT_LABEL}
              onClick={async () => removeMaterialLot(materialLot.id)}
            >
              <XIcon />
            </Button>
          )}
        </div>
      ))}
    </PendingScope>
  );
}

interface PartFieldsProps {
  part?: TActiveProductionOrder["part"];
  // The Orden de producción whose used Lotes are shown next to each Material
  productionOrderId?: number;
  canTakeMaterial?: boolean;
  hideEmptyFields?: boolean;
}

export default function PartFields({
  part,
  productionOrderId,
  canTakeMaterial = false,
  hideEmptyFields = false,
}: PartFieldsProps) {
  const dimension = formatPartDimension({ width: part?.width, length: part?.length });

  return (
    <>
      <FieldLayoutContainer>
        <FieldLabel>{DESCRIPTION_LABEL}</FieldLabel>
        <Input value={part?.description} readOnly />
      </FieldLayoutContainer>
      {!(hideEmptyFields && (part?.notes ?? "") === "") && (
        <FieldLayoutContainer>
          <FieldLabel>{PART_NOTES_LABEL}</FieldLabel>
          <Textarea value={part?.notes ?? ""} readOnly />
        </FieldLayoutContainer>
      )}
      <FieldLayoutContainer>
        <FieldLabel>{SIZE_LABEL}</FieldLabel>
        {dimension ? (
          <span className="inline-flex items-center gap-1">
            <ShapeIcon shapeName={part?.shape?.name} />
            {dimension}
          </span>
        ) : (
          <span className="text-muted-foreground">{PART_NO_SIZE_MESSAGE}</span>
        )}
      </FieldLayoutContainer>
      <FieldLayoutContainer>
        <FieldLabel>{COATING_LABEL}</FieldLabel>
        <Input value={part?.coating?.name} readOnly />
      </FieldLayoutContainer>
      <FieldLayoutContainer>
        <FieldLabel>{MATERIALS_LABEL}</FieldLabel>
        <BadgeList
          className="grid auto-cols-max grid-flow-col items-start"
          noChildrenText={NO_MATERIALS_ASSIGNED_MESSAGE}
        >
          {part?.materials.map((material) => (
            <div
              key={material.id}
              data-testid={getPartMaterialTestId(material.id)}
              className="flex flex-col items-start gap-2"
            >
              <div className="flex items-center gap-2">
                <Badge>
                  <TooltipInactiveMaterial material={material}>
                    <span className="inline-flex items-center gap-1">
                      <ShapeIcon shapeName={material.shape?.name} />
                      {formatMaterial({
                        rawMaterialName: material.rawMaterial?.name,
                        width: material.width,
                      })}
                    </span>
                  </TooltipInactiveMaterial>
                </Badge>
                {canTakeMaterial &&
                  productionOrderId !== undefined &&
                  formatInactiveMaterialMessage(material) === null && (
                    <ButtonTakeMaterialLot materialId={material.id} productionOrderId={productionOrderId} />
                  )}
              </div>
              {productionOrderId !== undefined && (
                <MaterialLotsUsed
                  materialId={material.id}
                  productionOrderId={productionOrderId}
                  canRemove={canTakeMaterial}
                />
              )}
            </div>
          ))}
        </BadgeList>
      </FieldLayoutContainer>
    </>
  );
}
