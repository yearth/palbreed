import { z } from "zod";
import type { PalSnapshot, SpecialCombination } from "../domain/model.js";

const GenderSchema = z.enum(["male", "female"]);
const ProvenanceKindSchema = z.enum([
  "game-extract",
  "licensed-community",
  "har-fallback",
]);

const PalRecordSchema = z.object({
  id: z.string(),
  names: z.object({ zhCN: z.string(), enUS: z.string() }),
  aliases: z.array(z.string()),
  dexNo: z.number(),
  dexSuffix: z.string(),
  rank: z.number(),
  duplicatePriority: z.number(),
  tableIndex: z.number(),
  breedChild: z.boolean(),
  tags: z.array(z.string()),
  difficulty: z.number(),
});

const SpecialCombinationSchema: z.ZodType<SpecialCombination> = z
  .object({
    parentA: z.string(),
    parentB: z.string(),
    child: z.string(),
    parentAGender: GenderSchema.optional(),
    parentBGender: GenderSchema.optional(),
  })
  .transform((combination): SpecialCombination => {
    const { parentAGender, parentBGender, ...requiredFields } = combination;

    return {
      ...requiredFields,
      ...(parentAGender === undefined ? {} : { parentAGender }),
      ...(parentBGender === undefined ? {} : { parentBGender }),
    };
  });

const DataProvenanceSchema = z.object({
  kind: ProvenanceKindSchema,
  sourceUrl: z.string(),
  retrievedAt: z.string(),
  note: z.string(),
});

export const PalSnapshotSchema: z.ZodType<PalSnapshot> = z
  .object({
    schemaVersion: z.literal(1),
    gameVersion: z.string(),
    dataVersion: z.string(),
    generatedAt: z.string(),
    pals: z.array(PalRecordSchema),
    specialCombinations: z.array(SpecialCombinationSchema),
    provenance: z.array(DataProvenanceSchema),
  })
  .superRefine((snapshot, context) => {
    const palIds = new Set<string>();
    for (const [index, pal] of snapshot.pals.entries()) {
      if (palIds.has(pal.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pals", index, "id"],
          message: `duplicate pal id: ${pal.id}`,
        });
      }
      palIds.add(pal.id);
    }

    for (const [index, combination] of snapshot.specialCombinations.entries()) {
      for (const [field, id] of Object.entries({
        parentA: combination.parentA,
        parentB: combination.parentB,
        child: combination.child,
      })) {
        if (!palIds.has(id)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["specialCombinations", index, field],
            message: `unknown pal reference: ${id}`,
          });
        }
      }
    }
  });
