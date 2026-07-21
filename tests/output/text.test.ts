import { describe, expect, it } from "vitest";
import type { PathQueryResult } from "../../src/application/query-path.js";
import type { PalRecord, PalSnapshot } from "../../src/domain/model.js";
import { renderPathText } from "../../src/output/text.js";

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
const partner = pal("DeerElectric", "雷隐鹿", "Univolt");
const snapshot: PalSnapshot = {
  schemaVersion: 1,
  gameVersion: "1.0.1",
  dataVersion: "80820384ae9c",
  generatedAt: "2026-07-21T00:00:00.000Z",
  pals: [from, to, child, partner],
  specialCombinations: [],
  provenance: [],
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
        difficulty: 0,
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
          partnerOptions: [{ partnerId: "DeerElectric" }, { partnerId: "PinkCat" }],
        },
      ],
    },
  ],
};

describe("path text output", () => {
  it("renders the route using only the recommended partner and explicit gender requirements", () => {
    const output = renderPathText(result, snapshot);

    expect(output).toBe(
      [
        "捣蛋猫 -> 阿努比斯",
        "最短：1 代 | 共 177 条路线 | 当前展示 1 条",
        "",
        "1. 捣蛋猫（需雌性） + 雷隐鹿（需雄性） -> 碧海龙",
        "",
        "每一步还有其他可选配种方；使用 --limit 10 查看其他路线。",
        "数据：Palworld 1.0.1 / 80820384ae9c",
      ].join("\n"),
    );
    expect(output).not.toContain("PinkCat +");
  });
});
