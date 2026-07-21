import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PalSnapshotSchema } from "../../src/data/schema.js";
import { PalbreedError } from "../../src/domain/errors.js";
import type { PalRecord } from "../../src/domain/model.js";
import { normalizePalName, resolvePalName } from "../../src/core/names.js";

function pal(
  id: string,
  zhCN: string,
  enUS: string,
  aliases: string[] = [],
): PalRecord {
  return {
    id,
    names: { zhCN, enUS },
    aliases,
    dexNo: 1,
    dexSuffix: "",
    rank: 1,
    duplicatePriority: 1,
    tableIndex: 1,
    breedChild: true,
    tags: [],
    difficulty: 0,
  };
}

const pals = [
  pal("PinkCat", "捣蛋猫", "Cattiva", ["Pink Cat"]),
  pal("DragonA", "火龙", "Dragon Alpha"),
  pal("DragonB", "冰龙", "Dragon Beta"),
];

const bundledPals = PalSnapshotSchema.parse(
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../../data/bundled/snapshot.json", import.meta.url)),
      "utf8",
    ),
  ),
).pals;

function thrownError(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected action to throw");
}

describe("normalizePalName", () => {
  it("normalizes compatibility forms, whitespace, and case", () => {
    expect(normalizePalName("  ＣＡＴＴＩＶＡ\t\n  ")).toBe("cattiva");
  });
});

describe("resolvePalName", () => {
  it("resolves an exact stable ID before display names", () => {
    expect(resolvePalName("PinkCat", pals).id).toBe("PinkCat");
  });

  it("prefers an exact stable ID over another Pal's exact display name", () => {
    const conflictingPals = [
      pal("PinkCat", "捣蛋猫", "Cattiva"),
      pal("OtherPal", "PinkCat", "Other Pal"),
    ];

    expect(resolvePalName("pinkcat", conflictingPals).id).toBe("PinkCat");
  });

  it("prefers an exact localized name over another Pal's exact alias", () => {
    const conflictingPals = [
      pal("LocalizedPal", "冲突名", "Localized Pal"),
      pal("AliasPal", "别名帕鲁", "Alias Pal", ["冲突名"]),
    ];

    expect(resolvePalName("冲突名", conflictingPals).id).toBe("LocalizedPal");
  });

  it("resolves an exact Chinese display name", () => {
    expect(resolvePalName("捣蛋猫", pals).id).toBe("PinkCat");
  });

  it("resolves an exact English display name after normalization", () => {
    expect(resolvePalName("  ＣＡＴＴＩＶＡ  ", pals).id).toBe("PinkCat");
  });

  it("resolves an exact alias after display names", () => {
    expect(resolvePalName("pink cat", pals).id).toBe("PinkCat");
  });

  it("resolves a unique substring match", () => {
    expect(resolvePalName("catt", pals).id).toBe("PinkCat");
  });

  it("reports stable structured candidates for ambiguous substring matches", () => {
    const unorderedPals = [pals[2]!, pals[1]!, pals[0]!];

    expect(thrownError(() => resolvePalName("dragon", unorderedPals))).toMatchObject({
      code: "AMBIGUOUS_PAL_NAME",
      details: {
        candidates: [
          { id: "DragonA", zhCN: "火龙", enUS: "Dragon Alpha" },
          { id: "DragonB", zhCN: "冰龙", enUS: "Dragon Beta" },
        ],
      },
    } satisfies Partial<PalbreedError>);
  });

  it("reports an unknown name when no normalized candidate contains the input", () => {
    expect(thrownError(() => resolvePalName("not-a-pal", pals))).toMatchObject({
      code: "UNKNOWN_PAL_NAME",
      details: { input: "not-a-pal", suggestions: [] },
    });
  });

  it.each([
    [
      "绿容台怪",
      { id: "Yeti_Grass", zhCN: "绿苔绒怪", enUS: "Wumpo Botan" },
      "绿苔绒怪",
    ],
    ["灵犀龙", { id: "GhostDragon", zhCN: "灵曦龙", enUS: "Eidrolon" }, "灵曦龙"],
  ])("suggests a real bundled Pal for typo %s without resolving it", (input, suggestion, exact) => {
    const error = thrownError(() => resolvePalName(input, bundledPals));

    expect(error).toMatchObject({
      code: "UNKNOWN_PAL_NAME",
      details: { input },
    } satisfies Partial<PalbreedError>);
    const details = (error as PalbreedError).details as { suggestions: Array<object> };
    expect(details.suggestions[0]).toEqual(suggestion);
    expect(details.suggestions.length).toBeLessThanOrEqual(3);
    expect(Object.keys(details.suggestions[0]!).sort()).toEqual(["enUS", "id", "zhCN"]);
    expect(resolvePalName(exact, bundledPals).id).toBe(suggestion.id);
  });

  it("returns a stable top three across input order and lets aliases participate once per Pal", () => {
    const suggestionPals = [
      pal("Zulu", "甲", "First", ["spell", "spellx"]),
      pal("Alpha", "乙", "Second", ["spall"]),
      pal("Beta", "丙", "Third", ["spill"]),
      pal("Delta", "丁", "Fourth", ["still"]),
    ];
    const suggestions = (records: PalRecord[]) =>
      ((thrownError(() => resolvePalName("spull", records)) as PalbreedError).details as {
        suggestions: Array<{ id: string }>;
      }).suggestions;

    expect(suggestions(suggestionPals).map(({ id }) => id)).toEqual(["Alpha", "Beta", "Zulu"]);
    expect(suggestions([...suggestionPals].reverse())).toEqual(suggestions(suggestionPals));
  });

  it("measures astral-symbol edits as Unicode code points", () => {
    const astralPal = pal("AstralPal", "星空帕鲁", "Astral Pal", ["🧠"]);
    const error = thrownError(() => resolvePalName("😀", [astralPal])) as PalbreedError;

    expect(error).toMatchObject({
      code: "UNKNOWN_PAL_NAME",
      details: {
        suggestions: [{ id: "AstralPal", zhCN: "星空帕鲁", enUS: "Astral Pal" }],
      },
    });
  });

  it.each(["$", "$$", "甲乙", "啊啊"])(
    "does not suggest unrelated bundled Pals for short input %s",
    (input) => {
      expect(thrownError(() => resolvePalName(input, bundledPals))).toMatchObject({
        code: "UNKNOWN_PAL_NAME",
        details: { input, suggestions: [] },
      });
    },
  );

  it("keeps suggestions bounded for blank and unrelated input", () => {
    for (const input of [" \t\n ", "完全不相关"]) {
      expect(thrownError(() => resolvePalName(input, pals))).toMatchObject({
        code: "UNKNOWN_PAL_NAME",
        details: { input, suggestions: [] },
      });
    }
  });

  it("rejects whitespace-only input before exact matching empty names or aliases", () => {
    const palsWithEmptyAlias = [pal("EmptyAlias", "", "Empty Alias", [""])];

    expect(thrownError(() => resolvePalName(" \t\n ", palsWithEmptyAlias))).toMatchObject({
      code: "UNKNOWN_PAL_NAME",
      details: { suggestions: [] },
    });
  });
});
