import { describe, expect, it } from "vitest";
import type { PalRecord, PalSnapshot } from "../../src/domain/model.js";
import { buildBreedingGraph } from "../../src/core/graph.js";

function pal(
  id: string,
  rank: number,
  options: Partial<Pick<PalRecord, "breedChild" | "tags">> = {},
): PalRecord {
  return {
    id,
    names: { zhCN: id, enUS: id },
    aliases: [],
    dexNo: rank,
    dexSuffix: "",
    rank,
    duplicatePriority: rank,
    tableIndex: rank,
    breedChild: options.breedChild ?? true,
    tags: options.tags ?? [],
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
    pal("DeerElectric", 200, { tags: ["legendary"] }),
    pal("ThunderBird", 300),
    pal("GenderPartner", 400),
    pal("BlueDragon", 500, { breedChild: false }),
    pal("GenderDragon", 600, { breedChild: false }),
    pal("LegendaryDragon", 700, { breedChild: false }),
  ],
  specialCombinations: [
    { parentA: "PinkCat", parentB: "DeerElectric", child: "BlueDragon" },
    { parentA: "PinkCat", parentB: "ThunderBird", child: "BlueDragon" },
    { parentA: "PinkCat", parentB: "ThunderBird", child: "BlueDragon" },
    {
      parentA: "PinkCat",
      parentB: "GenderPartner",
      child: "GenderDragon",
      parentAGender: "male",
      parentBGender: "female",
    },
    {
      parentA: "PinkCat",
      parentB: "GenderPartner",
      child: "GenderDragon",
      parentAGender: "male",
      parentBGender: "female",
    },
    {
      parentA: "PinkCat",
      parentB: "GenderPartner",
      child: "GenderDragon",
      parentAGender: "female",
      parentBGender: "male",
    },
    { parentA: "PinkCat", parentB: "DeerElectric", child: "LegendaryDragon" },
  ],
  provenance: [],
};

const noFilters = { excludedPartnerIds: new Set<string>(), excludedPartnerTags: new Set<string>() };

describe("buildBreedingGraph", () => {
  it("aggregates and de-duplicates stable partner variants by carrier and child", () => {
    const graph = buildBreedingGraph(snapshot, noFilters);
    const edge = graph.outgoing.get("PinkCat")?.find((item) => item.childId === "BlueDragon");

    expect(edge?.partners).toEqual([
      { partnerId: "DeerElectric" },
      { partnerId: "ThunderBird" },
    ]);
    expect(graph.incoming.get("BlueDragon")).toContainEqual(edge);
  });

  it("filters an excluded id only as a partner and retains it as a carrier", () => {
    const graph = buildBreedingGraph(snapshot, {
      excludedPartnerIds: new Set(["DeerElectric"]),
      excludedPartnerTags: new Set(),
    });

    expect(
      graph.outgoing.get("PinkCat")?.find((item) => item.childId === "BlueDragon")?.partners,
    ).toEqual([{ partnerId: "ThunderBird" }]);
    expect(graph.outgoing.has("DeerElectric")).toBe(true);
  });

  it("preserves gender variants and sorts them deterministically", () => {
    const graph = buildBreedingGraph(snapshot, noFilters);

    expect(
      graph.outgoing.get("PinkCat")?.find((item) => item.childId === "GenderDragon")?.partners,
    ).toEqual([
      { partnerId: "GenderPartner", carrierGender: "female", partnerGender: "male" },
      { partnerId: "GenderPartner", carrierGender: "male", partnerGender: "female" },
    ]);
  });

  it("filters legendary partners without deleting carriers and drops emptied edges", () => {
    const graph = buildBreedingGraph(snapshot, {
      excludedPartnerIds: new Set(),
      excludedPartnerTags: new Set(["legendary"]),
    });

    expect(
      graph.outgoing.get("PinkCat")?.find((item) => item.childId === "BlueDragon")?.partners,
    ).toEqual([{ partnerId: "ThunderBird" }]);
    expect(graph.outgoing.get("PinkCat")?.some((item) => item.childId === "LegendaryDragon")).toBe(
      false,
    );
    expect(graph.outgoing.has("DeerElectric")).toBe(true);
  });
});
