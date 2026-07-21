import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { PalSnapshotSchema } from "../../src/data/schema.js";
import { PalbreedError } from "../../src/domain/errors.js";
import type { PalRecord, PalSnapshot } from "../../src/domain/model.js";
import {
  runCli,
  type CliIo,
  type CliServices,
  type LoadedSnapshot,
} from "../../src/cli/program.js";

function pal(
  id: string,
  zhCN: string,
  enUS: string,
  options: Partial<Pick<PalRecord, "tags" | "difficulty">> = {},
): PalRecord {
  return {
    id,
    names: { zhCN, enUS },
    aliases: [],
    dexNo: 1,
    dexSuffix: "",
    rank: 1,
    duplicatePriority: 1,
    tableIndex: 1,
    breedChild: false,
    tags: options.tags ?? [],
    difficulty: options.difficulty ?? 0,
  };
}

const snapshot: PalSnapshot = {
  schemaVersion: 1,
  gameVersion: "test-game",
  dataVersion: "test-data",
  generatedAt: "2026-07-21T00:00:00.000Z",
  pals: [
    pal("Source", "起点", "Source"),
    pal("Middle", "中间", "Middle"),
    pal("Goal", "终点", "Goal"),
    pal("Preferred", "优先", "Preferred", { difficulty: 5 }),
    pal("Fallback", "备选", "Fallback"),
    pal("Legendary", "传奇", "Legendary", { tags: ["legendary"] }),
    pal("Rare", "稀有", "Rare", { tags: ["rare"] }),
    pal("DragonOne", "龙一", "Dragon One"),
    pal("DragonTwo", "龙二", "Dragon Two"),
  ],
  specialCombinations: [
    { parentA: "Source", parentB: "Preferred", child: "Middle" },
    { parentA: "Source", parentB: "Fallback", child: "Middle" },
    { parentA: "Middle", parentB: "Legendary", child: "Goal" },
    { parentA: "Middle", parentB: "Rare", child: "Goal" },
  ],
  provenance: [
    {
      kind: "har-fallback",
      sourceUrl: "https://example.test",
      retrievedAt: "2026-07-21T00:00:00.000Z",
      note: "fixture",
    },
  ],
};

const loaded: LoadedSnapshot = {
  snapshot,
  source: "bundled",
  path: "/fixture/snapshot.json",
  warnings: [],
};

const bundledLoaded: LoadedSnapshot = {
  snapshot: PalSnapshotSchema.parse(
    JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../../data/bundled/snapshot.json", import.meta.url)),
        "utf8",
      ),
    ),
  ),
  source: "bundled",
  path: fileURLToPath(new URL("../../data/bundled/snapshot.json", import.meta.url)),
  warnings: [],
};

class MemoryIo implements CliIo {
  private stdout = "";
  private stderr = "";

  writeStdout(text: string): void {
    this.stdout += text;
  }

  writeStderr(text: string): void {
    this.stderr += text;
  }

  stdoutText(): string {
    return this.stdout;
  }

  stderrText(): string {
    return this.stderr;
  }
}

function services(loadSnapshot: CliServices["loadSnapshot"] = async () => loaded): CliServices {
  return {
    loadSnapshot,
    getDataStatus: async () => ({
      source: "bundled",
      path: loaded.path,
      schemaVersion: 1,
      gameVersion: snapshot.gameVersion,
      dataVersion: snapshot.dataVersion,
      generatedAt: snapshot.generatedAt,
      warnings: [],
    }),
    updateSnapshot: async () => ({
      fromVersion: snapshot.dataVersion,
      toVersion: snapshot.dataVersion,
      changed: false,
    }),
  };
}

const previousDebug = process.env.PALBREED_DEBUG;

afterEach(() => {
  if (previousDebug === undefined) {
    delete process.env.PALBREED_DEBUG;
  } else {
    process.env.PALBREED_DEBUG = previousDebug;
  }
});

describe("path CLI", () => {
  it("shows top-level help when invoked without a command", async () => {
    const io = new MemoryIo();

    expect(await runCli([], io, services())).toBe(0);
    expect(io.stdoutText()).toContain("Usage: palbreed");
    expect(io.stdoutText()).toContain("path");
    expect(io.stdoutText()).toContain("data");
    expect(io.stderrText()).toBe("");
  });

  it("writes exactly one success JSON document and passes all path option forms", async () => {
    const io = new MemoryIo();
    let loads = 0;

    const code = await runCli(
      [
        "path",
        "起点",
        "终点",
        "--limit",
        "1",
        "--prefer",
        "优先,备选",
        "--exclude",
        "备选",
        "--exclude-tag",
        "unused",
        "--avoid-legendary",
        "--json",
      ],
      io,
      services(async () => {
        loads += 1;
        return loaded;
      }),
    );

    expect(code).toBe(0);
    expect(loads).toBe(1);
    const output = JSON.parse(io.stdoutText());
    expect(output).toMatchObject({
      schemaVersion: 1,
      ok: true,
      shortestGenerations: 2,
      totalRoutes: "1",
      returnedRoutes: 1,
      routes: [
        {
          carrierPath: ["Source", "Middle", "Goal"],
          steps: [
            {
              recommendedPartner: { id: "Preferred" },
              partnerOptions: [{ id: "Preferred" }],
            },
            { recommendedPartner: { id: "Rare" } },
          ],
          score: {
            nonPreferredPartners: 1,
            genderRestrictions: 0,
            legendaryPartners: 0,
            difficulty: 5,
          },
        },
      ],
    });
    expect(io.stdoutText().trimEnd().endsWith("}")).toBe(true);
    expect(io.stderrText()).toBe("");
  });

  it("supports repeated and comma-separated exclude tags and reports no route as exit 3", async () => {
    const io = new MemoryIo();

    const code = await runCli(
      [
        "path",
        "Source",
        "Goal",
        "--exclude-tag",
        "legendary,unused",
        "--exclude-tag",
        "rare",
        "--json",
      ],
      io,
      services(),
    );

    expect(code).toBe(3);
    expect(JSON.parse(io.stdoutText())).toMatchObject({
      ok: false,
      error: {
        code: "NO_ROUTE_WITH_CONSTRAINTS",
        details: {
          constraints: { excludedTags: ["legendary", "rare", "unused"] },
        },
      },
    });
    expect(io.stderrText()).toBe("");
  });

  it("renders human-readable success to stdout", async () => {
    const io = new MemoryIo();

    const code = await runCli(["path", "起点", "终点", "--limit", "1"], io, services());

    expect(code).toBe(0);
    expect(io.stdoutText()).toContain("起点 -> 终点");
    expect(io.stdoutText()).toContain("1. 起点 + 备选 -> 中间");
    expect(io.stderrText()).toBe("");
  });

  it("maps ambiguous names to exit 2 and JSON stdout", async () => {
    const io = new MemoryIo();

    const code = await runCli(["path", "龙", "Goal", "--json"], io, services());

    expect(code).toBe(2);
    expect(JSON.parse(io.stdoutText())).toMatchObject({
      ok: false,
      error: { code: "AMBIGUOUS_PAL_NAME" },
    });
    expect(io.stderrText()).toBe("");
  });

  it.each([
    {
      from: "绿容台怪",
      to: "灵曦龙",
      input: "绿容台怪",
      suggestion: { id: "Yeti_Grass", zhCN: "绿苔绒怪", enUS: "Wumpo Botan" },
    },
    {
      from: "绿苔绒怪",
      to: "灵犀龙",
      input: "灵犀龙",
      suggestion: { id: "GhostDragon", zhCN: "灵曦龙", enUS: "Eidrolon" },
    },
  ])("returns bundled typo suggestions for $input as one JSON error document", async (fixture) => {
    const io = new MemoryIo();

    const code = await runCli(
      ["path", fixture.from, fixture.to, "--json"],
      io,
      services(async () => bundledLoaded),
    );

    expect(code).toBe(2);
    const output = JSON.parse(io.stdoutText());
    expect(output).toMatchObject({
      schemaVersion: 1,
      ok: false,
      error: {
        code: "UNKNOWN_PAL_NAME",
        details: {
          input: fixture.input,
        },
      },
    });
    expect(output.error.details.suggestions[0]).toEqual(fixture.suggestion);
    expect(Object.keys(output.error.details.suggestions[0]).sort()).toEqual([
      "enUS",
      "id",
      "zhCN",
    ]);
    expect(io.stdoutText().split("\n").filter(Boolean)).toHaveLength(1);
    expect(io.stderrText()).toBe("");
  });

  it.each([
    ["path", "Source", "Goal", "--json", "--help"],
    ["path", "-h", "--json"],
    ["--json", "--help"],
    ["--help", "--json"],
  ])("rejects JSON combined with help as one JSON error document: %j", async (...argv) => {
    const io = new MemoryIo();

    const code = await runCli(argv, io, services());

    expect(code).toBe(2);
    expect(JSON.parse(io.stdoutText())).toMatchObject({
      schemaVersion: 1,
      ok: false,
      error: { code: "INVALID_ARGUMENT" },
    });
    expect(io.stdoutText()).not.toContain("Usage:");
    expect(io.stderrText()).toBe("");
  });

  it("preserves Commander's normal help output outside JSON mode", async () => {
    const io = new MemoryIo();

    const code = await runCli(["path", "--help"], io, services());

    expect(code).toBe(0);
    expect(io.stdoutText()).toContain("Usage: palbreed path");
    expect(io.stderrText()).toBe("");
  });

  it.each(["0", "11", "1.5", "1x", "NaN"])(
    "strictly rejects invalid --limit %s as exit 2",
    async (limit) => {
      const io = new MemoryIo();

      const code = await runCli(
        ["path", "Source", "Goal", "--limit", limit, "--json"],
        io,
        services(),
      );

      expect(code).toBe(2);
      expect(JSON.parse(io.stdoutText())).toMatchObject({
        ok: false,
        error: { code: "INVALID_ARGUMENT" },
      });
      expect(io.stderrText()).toBe("");
    },
  );

  it("writes non-JSON domain errors only to stderr", async () => {
    const io = new MemoryIo();

    const code = await runCli(["path", "missing", "Goal"], io, services());

    expect(code).toBe(2);
    expect(io.stdoutText()).toBe("");
    expect(io.stderrText()).toContain("UNKNOWN_PAL_NAME");
  });

  it.each([
    ["DATA_UNAVAILABLE", 4],
    ["DATA_INCOMPATIBLE", 4],
    ["UPDATE_FAILED", 5],
  ] as const)("maps %s to exit %i", async (errorCode, expectedCode) => {
    const io = new MemoryIo();
    const code = await runCli(
      ["path", "Source", "Goal", "--json"],
      io,
      services(async () => {
        throw new PalbreedError(errorCode, "expected failure", {});
      }),
    );

    expect(code).toBe(expectedCode);
    expect(JSON.parse(io.stdoutText())).toMatchObject({
      ok: false,
      error: { code: errorCode },
    });
  });

  it("serializes BigInt in domain error details without rejecting runCli", async () => {
    const io = new MemoryIo();

    await expect(
      runCli(
        ["path", "Source", "Goal", "--json"],
        io,
        services(async () => {
          throw new PalbreedError("DATA_INCOMPATIBLE", "bad data", { count: 1n });
        }),
      ),
    ).resolves.toBe(4);
    expect(JSON.parse(io.stdoutText())).toEqual({
      schemaVersion: 1,
      ok: false,
      error: {
        code: "DATA_INCOMPATIBLE",
        message: "bad data",
        details: { count: "1" },
      },
    });
    expect(io.stderrText()).toBe("");
  });

  it("hides unknown error messages and stacks by default", async () => {
    delete process.env.PALBREED_DEBUG;
    const io = new MemoryIo();

    const code = await runCli(
      ["path", "Source", "Goal", "--json"],
      io,
      services(async () => {
        throw new Error("sensitive boom");
      }),
    );

    expect(code).toBe(1);
    expect(JSON.parse(io.stdoutText())).toEqual({
      schemaVersion: 1,
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Unexpected internal error", details: {} },
    });
    expect(io.stdoutText()).not.toContain("sensitive boom");
    expect(io.stderrText()).toBe("");
  });

  it("prints an unknown stack only to stderr in debug mode and keeps JSON stdout singular", async () => {
    process.env.PALBREED_DEBUG = "1";
    const io = new MemoryIo();

    const code = await runCli(
      ["path", "Source", "Goal", "--json"],
      io,
      services(async () => {
        throw new Error("debug boom");
      }),
    );

    expect(code).toBe(1);
    expect(JSON.parse(io.stdoutText())).toMatchObject({
      ok: false,
      error: { code: "INTERNAL_ERROR" },
    });
    expect(io.stderrText()).toContain("Error: debug boom");
  });

  it("maps Commander syntax failures to exit 2 without Commander-owned output", async () => {
    const io = new MemoryIo();

    const code = await runCli(["path", "Source", "Goal", "--unknown", "--json"], io, services());

    expect(code).toBe(2);
    expect(JSON.parse(io.stdoutText())).toMatchObject({
      ok: false,
      error: { code: "INVALID_ARGUMENT" },
    });
    expect(io.stderrText()).toBe("");
  });
});
