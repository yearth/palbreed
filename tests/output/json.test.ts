import { describe, expect, it } from "vitest";
import type { PathQueryResult } from "../../src/application/query-path.js";
import { PalbreedError } from "../../src/domain/errors.js";
import type { PalRecord, PalSnapshot } from "../../src/domain/model.js";
import { serializeError, serializeSuccess } from "../../src/output/json.js";

function pal(id: string, zhCN: string, enUS: string): PalRecord {
  return {
    id,
    names: { zhCN, enUS },
    aliases: [],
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

const from = pal("PinkCat", "捣蛋猫", "Cattiva");
const to = pal("Anubis", "阿努比斯", "Anubis");
const child = pal("BlueDragon", "碧海龙", "Azurobe");
const recommendedPartner = pal("DeerElectric", "雷隐鹿", "Univolt");
const alternativePartner = pal("BirdStorm", "疾风隼", "Galeclaw");

const snapshot: PalSnapshot = {
  schemaVersion: 1,
  gameVersion: "1.0.1",
  dataVersion: "80820384ae9c",
  generatedAt: "2026-07-21T00:00:00.000Z",
  pals: [from, to, child, recommendedPartner, alternativePartner],
  specialCombinations: [],
  provenance: [
    {
      kind: "har-fallback",
      sourceUrl: "https://example.test/breeding.json",
      retrievedAt: "2026-07-21T00:00:00.000Z",
      note: "fixture",
    },
  ],
};

const result: PathQueryResult = {
  from,
  to,
  generations: 1,
  totalRoutes: 177n,
  returnedRoutes: 1,
  truncated: true,
  routes: [
    {
      carrierPath: ["PinkCat", "BlueDragon"],
      score: {
        nonPreferredPartners: 1,
        genderRestrictions: 1,
        legendaryPartners: 0,
        difficulty: 4,
      },
      steps: [
        {
          carrierId: "PinkCat",
          childId: "BlueDragon",
          recommendedPartner: {
            partnerId: "DeerElectric",
            carrierGender: "female",
            partnerGender: "male",
          },
          partnerOptions: [
            {
              partnerId: "DeerElectric",
              carrierGender: "female",
              partnerGender: "male",
            },
            { partnerId: "BirdStorm" },
          ],
        },
      ],
    },
  ],
};

describe("JSON schema v1", () => {
  it("maps a result to stable public IDs, localized names, complete partners, and score", () => {
    const output = serializeSuccess(result, {
      source: "bundled",
      warnings: ["STALE_DATA"],
      snapshot,
    });

    expect(output).toEqual({
      schemaVersion: 1,
      ok: true,
      gameVersion: "1.0.1",
      dataVersion: "80820384ae9c",
      provenance: ["har-fallback"],
      dataSource: "bundled",
      from: { id: "PinkCat", names: { zhCN: "捣蛋猫", enUS: "Cattiva" } },
      to: { id: "Anubis", names: { zhCN: "阿努比斯", enUS: "Anubis" } },
      shortestGenerations: 1,
      totalRoutes: "177",
      returnedRoutes: 1,
      truncated: true,
      routes: [
        {
          carrierPath: ["PinkCat", "BlueDragon"],
          score: {
            nonPreferredPartners: 1,
            genderRestrictions: 1,
            legendaryPartners: 0,
            difficulty: 4,
          },
          steps: [
            {
              carrier: {
                id: "PinkCat",
                names: { zhCN: "捣蛋猫", enUS: "Cattiva" },
              },
              child: {
                id: "BlueDragon",
                names: { zhCN: "碧海龙", enUS: "Azurobe" },
              },
              recommendedPartner: {
                id: "DeerElectric",
                names: { zhCN: "雷隐鹿", enUS: "Univolt" },
                carrierGender: "female",
                partnerGender: "male",
              },
              partnerOptions: [
                {
                  id: "DeerElectric",
                  names: { zhCN: "雷隐鹿", enUS: "Univolt" },
                  carrierGender: "female",
                  partnerGender: "male",
                },
                {
                  id: "BirdStorm",
                  names: { zhCN: "疾风隼", enUS: "Galeclaw" },
                },
              ],
            },
          ],
        },
      ],
      warnings: ["STALE_DATA"],
    });
    expect(JSON.stringify(output)).not.toContain("177n");
  });

  it("accepts the minimal documented snapshot context and defaults warnings", () => {
    const output = serializeSuccess(result, { source: "bundled", snapshot });

    expect(output.warnings).toEqual([]);
    expect(output).not.toHaveProperty("dataPath");
  });

  it("serializes a domain error without leaking non-contract fields", () => {
    const output = serializeError(
      new PalbreedError("AMBIGUOUS_PAL_NAME", "ambiguous", { candidates: [] }),
    );

    expect(output).toEqual({
      schemaVersion: 1,
      ok: false,
      error: {
        code: "AMBIGUOUS_PAL_NAME",
        message: "ambiguous",
        details: { candidates: [] },
      },
    });
  });

  it("normalizes arbitrary error details to stable JSON-safe values", () => {
    const circular: Record<string, unknown> = { keep: "visible" };
    circular.self = circular;
    const throwingGetter = Object.defineProperty({}, "secret", {
      enumerable: true,
      get() {
        throw new Error("must not escape");
      },
    });
    class InternalDetail {
      secret = "must not leak";
    }

    const output = serializeError(
      new PalbreedError("DATA_INCOMPATIBLE", "bad details", {
        array: [undefined, 2n, Number.NaN, Number.POSITIVE_INFINITY],
        bigint: 1n,
        circular,
        date: new Date("2026-07-21T00:00:00.000Z"),
        fn: () => "must not run",
        internal: new InternalDetail(),
        map: new Map([["secret", "must not leak"]]),
        nested: { z: undefined, a: 3n },
        set: new Set(["must not leak"]),
        symbol: Symbol("must not leak"),
        throwingGetter,
      }),
    );

    expect(output.error.details).toEqual({
      array: [null, "2", null, null],
      bigint: "1",
      circular: { keep: "visible", self: null },
      date: null,
      fn: null,
      internal: null,
      map: null,
      nested: { a: "3", z: null },
      set: null,
      symbol: null,
      throwingGetter: { secret: null },
    });
    expect(Object.keys(output.error.details as Record<string, unknown>)).toEqual(
      [...Object.keys(output.error.details as Record<string, unknown>)].sort(),
    );
    expect(() => JSON.stringify(output)).not.toThrow();
    expect(JSON.stringify(output)).not.toContain("must not leak");
    expect(JSON.stringify(output)).not.toContain("must not escape");
  });
});
