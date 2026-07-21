import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PalSnapshotSchema } from "../../src/data/schema.js";
import type { PalRecord, PalSnapshot } from "../../src/domain/model.js";
import { breedOutcomes } from "../../src/core/breeding.js";

function pal(
  id: string,
  rank: number,
  options: Partial<Pick<PalRecord, "breedChild" | "duplicatePriority" | "dexNo" | "dexSuffix" | "tableIndex">> = {},
): PalRecord {
  return {
    id,
    names: { zhCN: id, enUS: id },
    aliases: [],
    dexNo: options.dexNo ?? 1,
    dexSuffix: options.dexSuffix ?? "",
    rank,
    duplicatePriority: options.duplicatePriority ?? rank,
    tableIndex: options.tableIndex ?? rank,
    breedChild: options.breedChild ?? true,
    tags: [],
    difficulty: 0,
  };
}

const snapshot: PalSnapshot = {
  schemaVersion: 1,
  gameVersion: "test",
  dataVersion: "test",
  generatedAt: "2026-07-21T00:00:00.000Z",
  pals: [
    pal("PinkCat", 100),
    pal("ParentHigh", 200),
    pal("ParentLow", 100),
    pal("NearestChild", 150, { duplicatePriority: 5, dexNo: 4, tableIndex: 4 }),
    pal("TiedButLater", 150, { duplicatePriority: 6, dexNo: 1, tableIndex: 1 }),
    pal("NotAChild", 150, { breedChild: false, duplicatePriority: 0 }),
    pal("CatMage", 300),
    pal("FoxMage", 400),
    pal("FoxMage_Dark", 350, { breedChild: false }),
    pal("CatMage_Fire", 350, { breedChild: false }),
  ],
  specialCombinations: [
    { parentA: "PinkCat", parentB: "PinkCat", child: "CatMage" },
    {
      parentA: "CatMage",
      parentB: "FoxMage",
      child: "FoxMage_Dark",
      parentAGender: "male",
      parentBGender: "female",
    },
    {
      parentA: "CatMage",
      parentB: "FoxMage",
      child: "CatMage_Fire",
      parentAGender: "female",
      parentBGender: "male",
    },
  ],
  provenance: [],
};

function bundledSnapshot(): PalSnapshot {
  const path = fileURLToPath(new URL("../../data/bundled/snapshot.json", import.meta.url));
  return PalSnapshotSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

describe("breedOutcomes", () => {
  it("returns no outcomes when either parent ID is unknown", () => {
    expect(breedOutcomes("missing", "ParentHigh", snapshot)).toEqual([]);
    expect(breedOutcomes("ParentHigh", "missing", snapshot)).toEqual([]);
  });

  it("lets a same-species special combination override the same-species result", () => {
    expect(breedOutcomes("PinkCat", "PinkCat", snapshot)).toEqual([{ childId: "CatMage" }]);
  });

  it("returns the same species when no special combination changes it", () => {
    expect(breedOutcomes("ParentHigh", "ParentHigh", snapshot)).toEqual([
      { childId: "ParentHigh" },
    ]);
  });

  it("selects the higher duplicate priority when ordinary children are equally near", () => {
    expect(breedOutcomes("ParentHigh", "ParentLow", snapshot)).toEqual([
      { childId: "TiedButLater" },
    ]);
  });

  it("falls back through dex number, suffix, table index, then raw ID", () => {
    const parents = [
      pal("ParentA", 20, { breedChild: false }),
      pal("ParentB", 40, { breedChild: false }),
    ];
    const tieSnapshot = (candidates: PalRecord[]): PalSnapshot => ({
      ...snapshot,
      pals: [...parents, ...candidates],
      specialCombinations: [],
    });
    const candidate = (
      id: string,
      options: Pick<PalRecord, "dexNo" | "dexSuffix" | "tableIndex">,
    ): PalRecord => pal(id, 30, { ...options, duplicatePriority: 1 });

    expect(
      breedOutcomes(
        "ParentA",
        "ParentB",
        tieSnapshot([
          candidate("HigherDex", { dexNo: 2, dexSuffix: "", tableIndex: 1 }),
          candidate("LowerDex", { dexNo: 1, dexSuffix: "z", tableIndex: 9 }),
        ]),
      ),
    ).toEqual([{ childId: "LowerDex" }]);
    expect(
      breedOutcomes(
        "ParentA",
        "ParentB",
        tieSnapshot([
          candidate("LowercaseSuffix", { dexNo: 1, dexSuffix: "a", tableIndex: 1 }),
          candidate("UppercaseSuffix", { dexNo: 1, dexSuffix: "B", tableIndex: 9 }),
        ]),
      ),
    ).toEqual([{ childId: "UppercaseSuffix" }]);
    expect(
      breedOutcomes(
        "ParentA",
        "ParentB",
        tieSnapshot([
          candidate("HigherTable", { dexNo: 1, dexSuffix: "A", tableIndex: 2 }),
          candidate("LowerTable", { dexNo: 1, dexSuffix: "A", tableIndex: 1 }),
        ]),
      ),
    ).toEqual([{ childId: "LowerTable" }]);
    expect(
      breedOutcomes(
        "ParentA",
        "ParentB",
        tieSnapshot([
          candidate("a-lowercase", { dexNo: 1, dexSuffix: "A", tableIndex: 1 }),
          candidate("B-uppercase", { dexNo: 1, dexSuffix: "A", tableIndex: 1 }),
        ]),
      ),
    ).toEqual([{ childId: "B-uppercase" }]);
  });

  it("returns every matching special combination in stable outcome order", () => {
    expect(breedOutcomes("CatMage", "FoxMage", snapshot)).toEqual([
      { childId: "CatMage_Fire", carrierGender: "female", partnerGender: "male" },
      { childId: "FoxMage_Dark", carrierGender: "male", partnerGender: "female" },
    ]);
  });

  it("swaps special-combination gender requirements with parent order", () => {
    expect(breedOutcomes("FoxMage", "CatMage", snapshot)).toEqual([
      { childId: "CatMage_Fire", carrierGender: "male", partnerGender: "female" },
      { childId: "FoxMage_Dark", carrierGender: "female", partnerGender: "male" },
    ]);
  });

  it("reflects mutations made to the same snapshot between calls", () => {
    const mutable: PalSnapshot = {
      ...snapshot,
      pals: [
        pal("ParentA", 20, { breedChild: false }),
        pal("ParentB", 40, { breedChild: false }),
        pal("FirstChild", 30),
        pal("SecondChild", 50),
        pal("SpecialChild", 100, { breedChild: false }),
      ],
      specialCombinations: [],
    };

    expect(breedOutcomes("ParentA", "ParentB", mutable)).toEqual([{ childId: "FirstChild" }]);
    mutable.pals[2]!.breedChild = false;
    expect(breedOutcomes("ParentA", "ParentB", mutable)).toEqual([{ childId: "SecondChild" }]);
    mutable.pals[2]!.breedChild = true;
    mutable.pals[1]!.rank = 80;
    expect(breedOutcomes("ParentA", "ParentB", mutable)).toEqual([{ childId: "SecondChild" }]);
    mutable.specialCombinations.push({
      parentA: "ParentA",
      parentB: "ParentB",
      child: "SpecialChild",
    });
    expect(breedOutcomes("ParentA", "ParentB", mutable)).toEqual([{ childId: "SpecialChild" }]);
  });

  it("keeps parent pairs distinct when IDs contain NUL characters", () => {
    const collisionSnapshot: PalSnapshot = {
      ...snapshot,
      pals: [
        pal("a", 10),
        pal("b\u0000c", 20),
        pal("a\u0000b", 30),
        pal("c", 40),
        pal("FirstSpecial", 50, { breedChild: false }),
        pal("SecondSpecial", 60, { breedChild: false }),
      ],
      specialCombinations: [
        { parentA: "a", parentB: "b\u0000c", child: "FirstSpecial" },
        { parentA: "a\u0000b", parentB: "c", child: "SecondSpecial" },
      ],
    };

    expect(breedOutcomes("a", "b\u0000c", collisionSnapshot)).toEqual([
      { childId: "FirstSpecial" },
    ]);
    expect(breedOutcomes("a\u0000b", "c", collisionSnapshot)).toEqual([
      { childId: "SecondSpecial" },
    ]);
  });

  it("maintains bundled-snapshot breeding invariants for all 299 by 299 input pairs", () => {
    const bundled = bundledSnapshot();
    expect(bundled.pals).toHaveLength(299);
    const ids = new Set(bundled.pals.map((pal) => pal.id));

    for (const carrier of bundled.pals) {
      for (const partner of bundled.pals) {
        const outcomes = breedOutcomes(carrier.id, partner.id, bundled);
        expect(outcomes.length).toBeGreaterThan(0);
        for (const outcome of outcomes) {
          expect(ids.has(outcome.childId)).toBe(true);
        }

        const hasSpecial = bundled.specialCombinations.some(
          (combination) =>
            (combination.parentA === carrier.id && combination.parentB === partner.id) ||
            (combination.parentA === partner.id && combination.parentB === carrier.id),
        );
        if (!hasSpecial) {
          expect(breedOutcomes(partner.id, carrier.id, bundled)).toEqual(outcomes);
        }
      }
    }
  });

  it("reverses every gender-directed bundled special combination", () => {
    const bundled = bundledSnapshot();

    for (const combination of bundled.specialCombinations) {
      if (combination.parentAGender === undefined && combination.parentBGender === undefined) {
        continue;
      }

      const forward = breedOutcomes(combination.parentA, combination.parentB, bundled).find(
        (outcome) => outcome.childId === combination.child,
      );
      const reversed = breedOutcomes(combination.parentB, combination.parentA, bundled).find(
        (outcome) => outcome.childId === combination.child,
      );
      expect(forward).toEqual({
        childId: combination.child,
        ...(combination.parentAGender === undefined
          ? {}
          : { carrierGender: combination.parentAGender }),
        ...(combination.parentBGender === undefined
          ? {}
          : { partnerGender: combination.parentBGender }),
      });
      expect(reversed).toEqual({
        childId: combination.child,
        ...(combination.parentBGender === undefined
          ? {}
          : { carrierGender: combination.parentBGender }),
        ...(combination.parentAGender === undefined
          ? {}
          : { partnerGender: combination.parentAGender }),
      });
    }
  });
});
