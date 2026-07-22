import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildSnapshotFromSources,
  extractSourcesFromHar,
  runDataBuild,
} from "../../scripts/build-har-snapshot.js";

function readJsonFixture(name: string): unknown {
  const fixtureUrl = new URL(`../fixtures/${name}`, import.meta.url);
  return JSON.parse(readFileSync(fileURLToPath(fixtureUrl), "utf8"));
}

const EXPECTED_SNAPSHOT = `{
  "schemaVersion": 1,
  "gameVersion": "1.0.0-fixture",
  "dataVersion": "fixture-version",
  "generatedAt": "2026-07-21T00:00:00.000Z",
  "pals": [
    {
      "id": "PinkCat",
      "names": {
        "zhCN": "捣蛋猫",
        "enUS": "Cattiva"
      },
      "aliases": [],
      "dexNo": 2,
      "dexSuffix": "",
      "rank": 1460,
      "duplicatePriority": 146000,
      "tableIndex": 401,
      "breedChild": true,
      "tags": [],
      "difficulty": 0
    },
    {
      "id": "CatMage",
      "names": {
        "zhCN": "暗巫猫",
        "enUS": "Katress"
      },
      "aliases": [],
      "dexNo": 75,
      "dexSuffix": "",
      "rank": 1300,
      "duplicatePriority": 130000,
      "tableIndex": 169,
      "breedChild": true,
      "tags": [
        "legendary"
      ],
      "difficulty": 0
    },
    {
      "id": "FoxMage",
      "names": {
        "zhCN": "幽焰狐",
        "enUS": "Wixen"
      },
      "aliases": [],
      "dexNo": 76,
      "dexSuffix": "",
      "rank": 1280,
      "duplicatePriority": 128000,
      "tableIndex": 170,
      "breedChild": true,
      "tags": [],
      "difficulty": 0
    }
  ],
  "specialCombinations": [
    {
      "parentA": "FoxMage",
      "parentB": "PinkCat",
      "child": "CatMage"
    }
  ],
  "provenance": [
    {
      "kind": "har-fallback",
      "sourceUrl": "https://data-palworld.tc-imba.com/",
      "retrievedAt": "2026-07-21T00:00:00.000Z",
      "note": "Normalized from a maintainer-supplied HAR and version-matched locale data."
    }
  ]
}
`;

const EXPECTED_MANIFEST = `{
  "schemaVersion": 1,
  "gameVersion": "1.0.0-fixture",
  "dataVersion": "fixture-version",
  "sha256": "735eebe23ce27a87c1f3c2c4152d27bc540eebc0a8fbf9663b8ce4fe8404cd4e",
  "file": "snapshot.json"
}
`;

function createDataBuildScenario(options?: {
  enVersion?: string;
  useInvalidCombination?: boolean;
}) {
  const version = readJsonFixture("source-version.json");
  const sourceBreeding = readJsonFixture("source-breeding.json") as {
    pals: unknown[];
    combos: unknown[];
  };
  const breeding = {
    pals: sourceBreeding.pals,
    combos: options?.useInvalidCombination
      ? sourceBreeding.combos.slice(0, 1)
      : sourceBreeding.combos.slice(1),
  };
  const zhCN = readJsonFixture("source-zh-CN.json");
  const enUS = readJsonFixture("source-en-US.json");
  const har = {
    log: {
      entries: [
        {
          request: { url: "https://example.test/version.json" },
          response: { content: { text: JSON.stringify(version) } },
        },
        {
          request: { url: "https://example.test/breeding.json" },
          response: { content: { text: JSON.stringify(breeding) } },
        },
        {
          request: {
            url: "https://example.test/locales/zh-CN/breeding.json",
          },
          response: { content: { text: JSON.stringify(zhCN) } },
        },
      ],
    },
  };
  const writes = new Map<string, string>();
  const createdDirectories: string[] = [];
  const requestedUrls: string[] = [];

  return {
    args: [
      "--",
      "--har",
      "/tmp/source.har",
      "--en-url",
      `https://example.test/locales/en-US/breeding.json?v=${options?.enVersion ?? "fixture-version"}`,
      "--output",
      "/tmp/snapshot.json",
      "--manifest",
      "/tmp/manifest.json",
    ],
    dependencies: {
      now: () => "2026-07-21T00:00:00.000Z",
      readFile: async () => JSON.stringify(har),
      fetch: async (url: string) => {
        requestedUrls.push(url);
        return {
          ok: true,
          status: 200,
          json: async () => enUS,
        };
      },
      mkdir: async (path: string) => {
        createdDirectories.push(path);
      },
      writeFile: async (path: string, contents: string) => {
        writes.set(path, contents);
      },
    },
    writes,
    createdDirectories,
    requestedUrls,
  };
}

describe("buildSnapshotFromSources", () => {
  it("normalizes source fields without retaining icons", () => {
    const snapshot = buildSnapshotFromSources({
      version: readJsonFixture("source-version.json") as never,
      breeding: readJsonFixture("source-breeding.json") as never,
      zhCN: readJsonFixture("source-zh-CN.json") as never,
      enUS: readJsonFixture("source-en-US.json") as never,
      generatedAt: "2026-07-21T00:00:00.000Z",
    });

    expect(snapshot.pals.find((pal) => pal.id === "PinkCat")?.names).toEqual({
      zhCN: "捣蛋猫",
      enUS: "Cattiva",
    });
    expect(snapshot.specialCombinations[0]).toEqual({
      parentA: "CatMage",
      parentB: "FoxMage",
      child: "FoxMage_Dark",
      parentAGender: "male",
      parentBGender: "female",
    });
    expect(snapshot.pals.find((pal) => pal.id === "CatMage")?.tags).toEqual([
      "legendary",
    ]);
    expect(snapshot.pals.every((pal) => !("icon" in pal))).toBe(true);
  });

  it("excludes the unobtainable WorldTreeDragon from CLI snapshot data", () => {
    const breeding = readJsonFixture("source-breeding.json") as {
      pals: Array<Record<string, unknown>>;
      combos: unknown[];
    };
    const snapshot = buildSnapshotFromSources({
      version: readJsonFixture("source-version.json") as never,
      breeding: {
        ...breeding,
        pals: [
          ...breeding.pals,
          {
            id: "WorldTreeDragon",
            zukanIndex: 204,
            zukanIndexSuffix: "",
            rank: 10,
            dup: 1000,
            idx: 724,
            breedChild: false,
            legendary: true,
          },
        ],
      } as never,
      zhCN: { WorldTreeDragon: "枯星龙" },
      enUS: { WorldTreeDragon: "Astralym" },
      generatedAt: "2026-07-21T00:00:00.000Z",
    });

    expect(snapshot.pals.some((pal) => pal.id === "WorldTreeDragon")).toBe(false);
  });
});

describe("extractSourcesFromHar", () => {
  it("decodes text and base64 bodies from only the exact source paths", () => {
    const version = readJsonFixture("source-version.json");
    const breeding = readJsonFixture("source-breeding.json");
    const zhCN = readJsonFixture("source-zh-CN.json");
    const entry = (url: string, body: unknown, encoding?: "base64") => ({
      request: { url },
      response: {
        content: {
          text:
            encoding === "base64"
              ? Buffer.from(JSON.stringify(body)).toString("base64")
              : JSON.stringify(body),
          ...(encoding === undefined ? {} : { encoding }),
        },
      },
    });

    const result = extractSourcesFromHar({
      log: {
        entries: [
          entry("https://example.test/archive/breeding.json", { ignored: true }),
          entry("https://example.test/version.json", version),
          entry("https://example.test/breeding.json?v=fixture-version", breeding, "base64"),
          entry(
            "https://example.test/locales/zh-CN/breeding.json?v=fixture-version",
            zhCN,
          ),
          entry("https://example.test/locales/en-US/breeding.json", { ignored: true }),
        ],
      },
    });

    expect(result).toEqual({ version, breeding, zhCN });
  });
});

describe("runDataBuild", () => {
  it("writes stable snapshot bytes and a manifest for their fixed SHA-256", async () => {
    const scenario = createDataBuildScenario();

    const summary = await runDataBuild(scenario.args, scenario.dependencies);

    expect(scenario.writes.get("/tmp/snapshot.json")).toBe(EXPECTED_SNAPSHOT);
    expect(scenario.writes.get("/tmp/manifest.json")).toBe(EXPECTED_MANIFEST);
    expect(scenario.requestedUrls).toEqual([
      "https://example.test/locales/en-US/breeding.json?v=fixture-version",
    ]);
    expect(summary).toEqual([
      "3 pals",
      "1 special combinations",
      "dataVersion fixture-version",
      "gameVersion 1.0.0-fixture",
    ]);
  });

  it("rejects a mismatched English locale version before any write setup", async () => {
    const scenario = createDataBuildScenario({ enVersion: "other-version" });

    await expect(
      runDataBuild(scenario.args, scenario.dependencies),
    ).rejects.toThrow(/does not match source data version fixture-version/i);
    expect(scenario.requestedUrls).toEqual([]);
    expect(scenario.createdDirectories).toEqual([]);
    expect(scenario.writes.size).toBe(0);
  });

  it("rejects an invalid snapshot before creating directories or files", async () => {
    const scenario = createDataBuildScenario({ useInvalidCombination: true });

    await expect(
      runDataBuild(scenario.args, scenario.dependencies),
    ).rejects.toThrow(/unknown pal reference: FoxMage_Dark/i);
    expect(scenario.createdDirectories).toEqual([]);
    expect(scenario.writes.size).toBe(0);
  });

  it("requires the canonical snapshot filename emitted by the updater contract", async () => {
    const scenario = createDataBuildScenario();
    const outputIndex = scenario.args.indexOf("--output") + 1;
    scenario.args[outputIndex] = "/tmp/custom-name.json";

    await expect(runDataBuild(scenario.args, scenario.dependencies)).rejects.toThrow(
      /output must be named snapshot\.json/i,
    );
    expect(scenario.requestedUrls).toEqual([]);
    expect(scenario.writes.size).toBe(0);
  });
});
