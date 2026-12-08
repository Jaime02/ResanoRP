import { z } from "zod";
import { zfd } from "zod-form-data";

import { FILE_NAME_EMPTY_MESSAGE } from "@/messages/common";
import type { TCompatiblePartMaterial } from "@/queries/part-material";
import {
  decimalFilterSchema,
  fileNameSchema,
  nullableIdSchema,
  optionalFileSchema,
  optionalIdSchema,
  requiredIdSchema,
  stringSchema,
  tableStateSchema,
  nullableDateSchema,
} from "@/schemas";
import { basePartPriceSchema } from "@/schemas/part-price";
import { dropParamsOfHiddenTabs } from "@/schemas/utils";
import { PartTab } from "@/types";

const basePartSchema = z.object({
  coatingId: nullableIdSchema,
  description: stringSchema({ nullable: false }),
  length: stringSchema({ nullable: true }),
  notes: stringSchema({ nullable: true }),
  shapeId: nullableIdSchema,
  width: stringSchema({ nullable: true }),
});

export const partSchema = basePartSchema.extend({
  id: requiredIdSchema,
  deletedAt: nullableDateSchema,
});

const blueprintFileNameRequiredError = {
  error: FILE_NAME_EMPTY_MESSAGE,
  path: ["fileName"],
};

export const createPartFormSchema = basePartSchema
  .extend({
    blueprint: z.instanceof(File).nullable(),
    fileName: fileNameSchema.or(z.literal("")).nullable(),
    materials: z.array(z.custom<TCompatiblePartMaterial>()),
    prices: z.array(basePartPriceSchema.extend({ createdAt: z.date(), id: requiredIdSchema })),
    reference: z.object({
      clientDescription: stringSchema({ nullable: false }),
      clientId: requiredIdSchema,
      reference: stringSchema({ nullable: false }),
    }),
  })
  .refine(
    (part) => part.blueprint === null || (part.fileName !== null && part.fileName !== ""),
    blueprintFileNameRequiredError,
  );
export type TCreatePartForm = z.infer<typeof createPartFormSchema>;

// The nested Referencia is sent flattened, FormData only holds plain fields
export const createPartFormDataSchema = zfd
  .formData({
    blueprint: optionalFileSchema,
    clientDescription: zfd.text(stringSchema({ nullable: false })),
    clientId: zfd.numeric(requiredIdSchema),
    coatingId: zfd.numeric(nullableIdSchema.default(null)),
    description: zfd.text(stringSchema({ nullable: false })),
    fileName: zfd.text(fileNameSchema.optional()),
    length: zfd.text(stringSchema({ nullable: true }).default(null)),
    materialIds: zfd.json(z.array(requiredIdSchema)),
    notes: zfd.text(stringSchema({ nullable: true }).default(null)),
    prices: zfd.json(z.array(basePartPriceSchema)),
    reference: zfd.text(stringSchema({ nullable: false })),
    shapeId: zfd.numeric(nullableIdSchema.default(null)),
    width: zfd.text(stringSchema({ nullable: true }).default(null)),
  })
  .refine((part) => part.blueprint == null || part.fileName !== undefined, blueprintFileNameRequiredError);

export const updatePartSchema = basePartSchema.extend({
  id: requiredIdSchema,
});
export type TUpdatePart = z.infer<typeof updatePartSchema>;

const partFiltersSchema = z.array(
  z.discriminatedUnion("id", [
    z.object({ id: z.literal("clientId"), value: z.number().nullable() }),
    z.object({ id: z.literal("coatingId"), value: z.number().nullable() }),
    z.object({ id: z.literal("deletedAt"), value: z.boolean().nullable() }),
    z.object({ id: z.literal("description"), value: z.string().nullable() }),
    z.object({ id: z.literal("hasCoating"), value: z.boolean().nullable() }),
    z.object({ id: z.literal("includePartReferenceNullClientId"), value: z.boolean().nullable() }),
    z.object({ id: z.literal("materialId"), value: z.number().nullable() }),
    z.object({ id: z.literal("materialRawMaterialId"), value: z.number().nullable() }),
    z.object({ id: z.literal("materialShapeId"), value: z.number().nullable() }),
    z.object({ id: z.literal("materialWidth"), value: decimalFilterSchema(1).nullable() }),
    z.object({ id: z.literal("reference"), value: z.string().nullable() }),
  ]),
);
export type TPartFilters = z.infer<typeof partFiltersSchema>;

export const PART_POPOVER_FILTER_IDS = ["clientId", "deletedAt"] as const satisfies ReadonlyArray<
  TPartFilters[number]["id"]
>;
export type TPartPopoverFilterId = (typeof PART_POPOVER_FILTER_IDS)[number];

export const tablePartStateSchema = tableStateSchema({ filtersSchema: partFiltersSchema });
export type TTablePartState = z.infer<typeof tablePartStateSchema>;

// Of every page that shows the Artículo form
export const partFormSearchSchema = z
  .object({
    createBlueprint: z.boolean().optional().catch(undefined),
    createPartComponent: z.boolean().optional().catch(undefined),
    createPartFeature: z.boolean().optional().catch(undefined),
    createPartReference: z.boolean().optional().catch(undefined),
    editPartReferenceId: optionalIdSchema.catch(undefined),
    tab: stringSchema().optional().catch(undefined),
  })
  .transform((search) =>
    dropParamsOfHiddenTabs(search, PartTab.Info, {
      createBlueprint: PartTab.Blueprints,
      createPartComponent: PartTab.Components,
      createPartFeature: PartTab.Blueprints,
      createPartReference: PartTab.Info,
      editPartReferenceId: PartTab.Info,
    }),
  );
