import { describe, expect, it } from "vitest";
import { queryPath } from "../../src/application/query-path.js";
import type { PartnerVariant } from "../../src/core/graph.js";
import type { ShortestDagResult } from "../../src/core/path-count.js";
import {
  addScore,
  compareScore,
  findRankedRoutes,
  type RouteScore,
} from "../../src/core/ranked-routes.js";
import type { PalRecord, PalSnapshot } from "../../src/domain/model.js";

function pal(
  id: string,
  options: Partial<Pick<PalRecord, "tags" | "difficulty" | "breedChild">> = {},
): PalRecord {
  return {
    id,
    names: { zhCN: id, enUS: id },
    aliases: [],
    dexNo: 1,
    dexSuffix: "",
    rank: 100,
    duplicatePriority: 1,
    tableIndex: 1,
    breedChild: options.breedChild ?? true,
    tags: options.tags ?? [],
    difficulty: options.difficulty ?? 0,
  };
}

const pals = [
  pal("Start"),
  pal("Alpha"),
  pal("Beta"),
  pal("Gamma"),
  pal("Goal"),
  pal("OwnedPartner", { difficulty: 5 }),
  pal("Fallback"),
  pal("Neutral"),
  pal("EasyPartner"),
  pal("LegendaryPartner", { tags: ["legendary"] }),
];

const snapshot: PalSnapshot = {
  schemaVersion: 1,
  gameVersion: "test",
  dataVersion: "test",
  generatedAt: "2026-07-21T00:00:00.000Z",
  pals,
  specialCombinations: [],
  provenance: [],
};

function partners(...variants: PartnerVariant[]): PartnerVariant[] {
  return variants;
}

const dag: ShortestDagResult = {
  generations: 2,
  totalRoutes: 3n,
  distanceToTarget: new Map([
    ["Goal", 0],
    ["Alpha", 1],
    ["Beta", 1],
    ["Gamma", 1],
    ["Start", 2],
  ]),
  outgoing: new Map([
    [
      "Start",
      [
        {
          carrierId: "Start",
          childId: "Alpha",
          partners: partners(
            { partnerId: "Fallback" },
            { partnerId: "OwnedPartner" },
          ),
        },
        {
          carrierId: "Start",
          childId: "Beta",
          partners: partners({ partnerId: "LegendaryPartner" }),
        },
        {
          carrierId: "Start",
          childId: "Gamma",
          partners: partners({ partnerId: "EasyPartner" }),
        },
      ],
    ],
    [
      "Alpha",
      [{ carrierId: "Alpha", childId: "Goal", partners: partners({ partnerId: "Neutral" }) }],
    ],
    [
      "Beta",
      [{ carrierId: "Beta", childId: "Goal", partners: partners({ partnerId: "Neutral" }) }],
    ],
    [
      "Gamma",
      [{ carrierId: "Gamma", childId: "Goal", partners: partners({ partnerId: "Neutral" }) }],
    ],
  ]),
};

describe("route scores", () => {
  it("compares and adds the four stable score components lexicographically", () => {
    const left: RouteScore = {
      nonPreferredPartners: 0,
      genderRestrictions: 2,
      legendaryPartners: 3,
      difficulty: 4,
    };
    const right: RouteScore = {
      nonPreferredPartners: 1,
      genderRestrictions: 0,
      legendaryPartners: 0,
      difficulty: 0,
    };

    expect(compareScore(left, right)).toBeLessThan(0);
    expect(addScore(left, right)).toEqual({
      nonPreferredPartners: 1,
      genderRestrictions: 2,
      legendaryPartners: 3,
      difficulty: 4,
    });
  });
});

describe("findRankedRoutes", () => {
  it("ranks unique shortest carrier paths and recommends the best partner without dropping options", () => {
    const result = findRankedRoutes({
      dag,
      snapshot,
      preferredPartnerIds: new Set(["OwnedPartner"]),
      avoidLegendary: true,
      limit: 2,
    });

    expect(result.routes[0]?.carrierPath).toEqual(["Start", "Alpha", "Goal"]);
    expect(result.routes[0]?.steps[0]?.recommendedPartner.partnerId).toBe("OwnedPartner");
    expect(result.routes[0]?.steps[0]?.partnerOptions).toEqual([
      { partnerId: "Fallback" },
      { partnerId: "OwnedPartner" },
    ]);
    expect(result.routes[1]?.carrierPath).toEqual(["Start", "Gamma", "Goal"]);
    expect(result.routes).toHaveLength(2);
    expect(result.returnedRoutes).toBe(2);
    expect(result.totalRoutes).toBe(3n);
    expect(result.truncated).toBe(true);
    expect(
      result.routes.every((route) => route.carrierPath.length === result.generations + 1),
    ).toBe(true);
  });

  it("uses soft preferences only for ordering and partner recommendation, never route algebra", () => {
    const preferred = findRankedRoutes({
      dag,
      snapshot,
      fromId: "Start",
      toId: "Goal",
      preferredPartnerIds: new Set(["OwnedPartner"]),
      avoidLegendary: false,
      limit: 3,
    });
    const neutral = findRankedRoutes({
      dag,
      snapshot,
      fromId: "Start",
      toId: "Goal",
      preferredPartnerIds: new Set(),
      avoidLegendary: false,
      limit: 3,
    });

    expect(preferred.totalRoutes).toBe(neutral.totalRoutes);
    expect(preferred.generations).toBe(neutral.generations);
    expect(preferred.routes.map((route) => route.carrierPath.join("/"))).toEqual(
      expect.arrayContaining(neutral.routes.map((route) => route.carrierPath.join("/"))),
    );
    expect(new Set(preferred.routes.map((route) => route.carrierPath.join("/"))).size).toBe(3);
  });

  it("compares carrier IDs element by element without NUL-key collisions", () => {
    const nulSnapshot: PalSnapshot = {
      ...snapshot,
      pals: ["Start", "A\0B", "A", "C", "B\0C", "Goal", "Neutral"].map((id) => pal(id)),
    };
    const nulDag: ShortestDagResult = {
      generations: 3,
      totalRoutes: 2n,
      distanceToTarget: new Map([
        ["Goal", 0],
        ["C", 1],
        ["B\0C", 1],
        ["A\0B", 2],
        ["A", 2],
        ["Start", 3],
      ]),
      outgoing: new Map([
        ["C", [{ carrierId: "C", childId: "Goal", partners: partners({ partnerId: "Neutral" }) }]],
        ["B\0C", [{ carrierId: "B\0C", childId: "Goal", partners: partners({ partnerId: "Neutral" }) }]],
        ["A\0B", [{ carrierId: "A\0B", childId: "C", partners: partners({ partnerId: "Neutral" }) }]],
        ["A", [{ carrierId: "A", childId: "B\0C", partners: partners({ partnerId: "Neutral" }) }]],
        [
          "Start",
          [
            { carrierId: "Start", childId: "A\0B", partners: partners({ partnerId: "Neutral" }) },
            { carrierId: "Start", childId: "A", partners: partners({ partnerId: "Neutral" }) },
          ],
        ],
      ]),
    };

    const result = findRankedRoutes({
      dag: nulDag,
      snapshot: nulSnapshot,
      fromId: "Start",
      toId: "Goal",
      preferredPartnerIds: new Set(),
      avoidLegendary: false,
      limit: 2,
    });

    expect(result.routes.map((route) => route.carrierPath)).toEqual([
      ["Start", "A", "B\0C", "Goal"],
      ["Start", "A\0B", "C", "Goal"],
    ]);
  });

  it("matches exhaustive fixed-seed Top-K enumeration on small layered DAGs", () => {
    let seed = 0x5eed1234;
    const random = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };

    for (let caseIndex = 0; caseIndex < 12; caseIndex += 1) {
      const levels = [
        ["Goal"],
        Array.from({ length: 3 }, (_, index) => `C${caseIndex}-${index}`),
        Array.from({ length: 4 }, (_, index) => `B${caseIndex}-${index}`),
        ["Start"],
      ];
      const allIds = [...levels.flat(), "Partner"];
      const outgoing = new Map<string, Array<{carrierId: string; childId: string; partners: PartnerVariant[]}>>();
      for (let distance = 1; distance < levels.length; distance += 1) {
        for (const carrierId of levels[distance]!) {
          const children = levels[distance - 1]!;
          const selected = children.filter(() => random() < 0.65);
          const nonEmpty = selected.length === 0 ? [children[Math.floor(random() * children.length)]!] : selected;
          outgoing.set(
            carrierId,
            nonEmpty
              .map((childId) => ({ carrierId, childId, partners: partners({ partnerId: "Partner" }) }))
              .reverse(),
          );
        }
      }
      const enumerate = (id: string): string[][] =>
        id === "Goal"
          ? [["Goal"]]
          : (outgoing.get(id) ?? []).flatMap((edge) =>
              enumerate(edge.childId).map((suffix) => [id, ...suffix]),
            );
      const expected = enumerate("Start").sort(compareIdPaths).slice(0, 5);
      const propertyDag: ShortestDagResult = {
        generations: 3,
        totalRoutes: BigInt(enumerate("Start").length),
        distanceToTarget: new Map(
          levels.flatMap((ids, distance) => ids.map((id) => [id, distance] as const)),
        ),
        outgoing,
      };
      const result = findRankedRoutes({
        dag: propertyDag,
        snapshot: { ...snapshot, pals: allIds.map((id) => pal(id)) },
        fromId: "Start",
        toId: "Goal",
        preferredPartnerIds: new Set(),
        avoidLegendary: false,
        limit: 5,
      });

      expect(result.routes.map((route) => route.carrierPath)).toEqual(expected);
    }
  });
});

function compareIdPaths(left: readonly string[], right: readonly string[]): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftId = left[index]!;
    const rightId = right[index]!;
    if (leftId !== rightId) {
      return leftId < rightId ? -1 : 1;
    }
  }
  return left.length - right.length;
}

const constrainedSnapshot: PalSnapshot = {
  schemaVersion: 1,
  gameVersion: "test",
  dataVersion: "test",
  generatedAt: "2026-07-21T00:00:00.000Z",
  pals: [
    { ...pal("Source"), names: { zhCN: "起点", enUS: "Source" } },
    {
      ...pal("BlockedPartner", { tags: ["rare"], breedChild: false }),
      names: { zhCN: "阻挡", enUS: "Blocked" },
    },
    { ...pal("Target", { breedChild: false }), names: { zhCN: "终点", enUS: "Target" } },
  ],
  specialCombinations: [{ parentA: "Source", parentB: "BlockedPartner", child: "Target" }],
  provenance: [],
};

describe("queryPath", () => {
  it("strictly resolves request names and reports the resolved records", () => {
    const result = queryPath(
      {
        from: "起点",
        to: "Target",
        limit: 1,
        prefer: ["阻挡"],
        exclude: [],
        avoidLegendary: false,
        excludeTags: [],
      },
      constrainedSnapshot,
    );

    expect(result.from.id).toBe("Source");
    expect(result.to.id).toBe("Target");
    expect(result.routes[0]?.steps[0]?.recommendedPartner.partnerId).toBe("BlockedPartner");
  });

  it.each([0, 11, 1.5])("rejects an out-of-range route limit %s", (limit) => {
    expect(() =>
      queryPath(
        {
          from: "Source",
          to: "Target",
          limit,
          prefer: [],
          exclude: [],
          avoidLegendary: false,
          excludeTags: [],
        },
        constrainedSnapshot,
      ),
    ).toThrowError(expect.objectContaining({ code: "INVALID_ARGUMENT" }));
  });

  it("does not silently ignore an unknown preferred or excluded Pal", () => {
    const base = {
      from: "Source",
      to: "Target",
      limit: 1,
      avoidLegendary: false,
      excludeTags: [],
    };

    expect(() =>
      queryPath({ ...base, prefer: ["missing"], exclude: [] }, constrainedSnapshot),
    ).toThrowError(expect.objectContaining({ code: "UNKNOWN_PAL_NAME" }));
    expect(() =>
      queryPath({ ...base, prefer: [], exclude: ["missing"] }, constrainedSnapshot),
    ).toThrowError(expect.objectContaining({ code: "UNKNOWN_PAL_NAME" }));
  });

  it("adds resolved hard constraints to a no-route error", () => {
    expect.assertions(1);
    try {
      queryPath(
        {
          from: "Source",
          to: "Target",
          limit: 1,
          prefer: [],
          exclude: ["阻挡"],
          avoidLegendary: false,
          excludeTags: ["rare"],
        },
        constrainedSnapshot,
      );
    } catch (error) {
      expect(error).toMatchObject({
        code: "NO_ROUTE_WITH_CONSTRAINTS",
        details: {
          constraints: {
            excludedPartnerIds: ["BlockedPartner"],
            excludedTags: ["rare"],
          },
        },
      });
    }
  });
});
