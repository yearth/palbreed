import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli, type CliIo, type CliServices } from "../../src/cli/program.js";
import { PalSnapshotSchema } from "../../src/data/schema.js";
import { PalbreedError, type PalbreedErrorCode } from "../../src/domain/errors.js";

const skillUrl = new URL("../../skills/palbreed/SKILL.md", import.meta.url);
const referenceUrl = new URL("../../skills/palbreed/references/json.md", import.meta.url);
const openaiUrl = new URL("../../skills/palbreed/agents/openai.yaml", import.meta.url);

function read(url: URL): string {
  return readFileSync(fileURLToPath(url), "utf8");
}

function parseFrontmatter(markdown: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(markdown);
  expect(match, "SKILL.md must start with YAML frontmatter").not.toBeNull();
  return Object.fromEntries(
    (match?.[1] ?? "")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const separator = line.indexOf(":");
        expect(separator, `invalid frontmatter line: ${line}`).toBeGreaterThan(0);
        return [line.slice(0, separator), line.slice(separator + 1).trim()];
      }),
  );
}

function quotedYamlValue(yaml: string, key: string): string {
  const match = new RegExp(`^\\s*${key}:\\s*"([^"]*)"\\s*$`, "mu").exec(yaml);
  expect(match, `${key} must be a quoted YAML string`).not.toBeNull();
  return match?.[1] ?? "";
}

class MemoryIo implements CliIo {
  stdout = "";
  stderr = "";
  writeStdout(text: string): void {
    this.stdout += text;
  }
  writeStderr(text: string): void {
    this.stderr += text;
  }
}

describe("palbreed Skill contract", () => {
  it("is initialized with the required files", () => {
    expect(existsSync(skillUrl), "skills/palbreed/SKILL.md must exist").toBe(true);
    expect(existsSync(referenceUrl), "references/json.md must exist").toBe(true);
    expect(existsSync(openaiUrl), "agents/openai.yaml must exist").toBe(true);
  });

  it("uses only name and trigger-rich description frontmatter", () => {
    const metadata = parseFrontmatter(read(skillUrl));

    expect(Object.keys(metadata).sort()).toEqual(["description", "name"]);
    expect(metadata.name).toBe("palbreed");
    expect(metadata.description).toMatch(/帕鲁.*配.*帕鲁/u);
    expect(metadata.description).toMatch(/词条.*转移/u);
    expect(metadata.description).toMatch(/最短.*更多.*路线/u);
    expect(metadata.description).toMatch(/限制.*辅助/u);
  });

  it("defines the deterministic CLI-only workflow and constraint semantics", () => {
    const skill = read(skillUrl);
    const orderedRules = [
      /提取.*from.*to.*limit/u,
      /默认.*limit.*1/u,
      /最多.*10/u,
      /--prefer/u,
      /--exclude/u,
      /--avoid-legendary/u,
      /--exclude-tag legendary/u,
      /palbreed path <from> <to>.*--json/u,
      /schemaVersion.*1/u,
      /routes\[0\]/u,
    ];
    let previous = -1;
    for (const rule of orderedRules) {
      const next = skill.search(rule);
      expect(next, `missing or out-of-order workflow rule ${String(rule)}`).toBeGreaterThan(
        previous,
      );
      previous = next;
    }

    expect(skill).toMatch(/prefer.*软/u);
    expect(skill).toMatch(/--prefer.*(?:已有|库存).*辅助配种方/u);
    expect(skill).toMatch(/--prefer.*不.*(?:起点|词条)/u);
    expect(skill).toMatch(/exclude.*硬/u);
    expect(skill).toMatch(/avoid-legendary.*软/u);
    expect(skill).toMatch(/exclude-tag legendary.*硬/u);
    expect(skill).toMatch(/partnerOptions/u);
    expect(skill).toMatch(/carrierGender.*partnerGender/u);
    expect(skill).toMatch(/AMBIGUOUS_PAL_NAME.*candidates/u);
    expect(skill).toMatch(/UNKNOWN_PAL_NAME.*suggestions.*非空.*展示.*候选.*确认/u);
    expect(skill).toMatch(/(?:绝不|不得).*自动.*(?:选择|重试)/u);
    expect(skill).toMatch(/suggestions.*为空.*准确名称.*稳定 ID/u);
    expect(skill).toMatch(/第一个无效参数.*一次只确认一个名称/u);
    expect(skill).toMatch(/NO_ROUTE_WITH_CONSTRAINTS.*constraints/u);
    expect(skill).toMatch(/palbreed data status/u);
    expect(skill).toMatch(/不得.*(?:计算|推导).*普通配种公式/u);
    expect(skill).toMatch(/不得.*补.*(?:路线|Pal|性别|版本)/u);
    expect(skill.split("\n").length).toBeLessThan(500);
  });

  it("keeps OpenAI UI metadata minimal and valid", () => {
    const yaml = read(openaiUrl);
    const shortDescription = quotedYamlValue(yaml, "short_description");

    expect(quotedYamlValue(yaml, "display_name")).toBe("Palbreed");
    expect(shortDescription.length).toBeGreaterThanOrEqual(25);
    expect(shortDescription.length).toBeLessThanOrEqual(64);
    expect(shortDescription).toMatch(/离线.*最短.*配种路线/u);
    expect(quotedYamlValue(yaml, "default_prompt")).toContain("$palbreed");
    expect(yaml).not.toMatch(/icon_|brand_color|dependencies:/u);
  });

  it("documents every real JSON v1 success field and runs a real path fixture", async () => {
    const snapshot = PalSnapshotSchema.parse(
      JSON.parse(read(new URL("../../data/bundled/snapshot.json", import.meta.url))),
    );
    const services: CliServices = {
      loadSnapshot: async () => ({
        snapshot,
        source: "bundled",
        path: "/fixture/snapshot.json",
        warnings: [],
      }),
      getDataStatus: async () => {
        throw new Error("unused");
      },
      updateSnapshot: async () => {
        throw new Error("unused");
      },
    };
    const io = new MemoryIo();

    expect(await runCli(["path", "PinkCat", "Anubis", "--limit", "1", "--json"], io, services)).toBe(0);
    const output = JSON.parse(io.stdout) as Record<string, unknown>;
    expect(output.schemaVersion).toBe(1);
    expect(typeof output.totalRoutes).toBe("string");
    const routes = output.routes as Array<Record<string, unknown>>;
    const firstRoute = routes[0] as Record<string, unknown>;
    const steps = firstRoute.steps as Array<Record<string, unknown>>;
    expect(firstRoute.carrierPath).toEqual(["PinkCat", expect.any(String), expect.any(String), "Anubis"]);
    expect(firstRoute.score).toEqual({
      nonPreferredPartners: expect.any(Number),
      genderRestrictions: expect.any(Number),
      legendaryPartners: expect.any(Number),
      difficulty: expect.any(Number),
    });
    expect(steps[0]).toMatchObject({
      carrier: { id: "PinkCat", names: { zhCN: "捣蛋猫", enUS: "Cattiva" } },
      child: { id: expect.any(String), names: { zhCN: expect.any(String), enUS: expect.any(String) } },
      recommendedPartner: { id: expect.any(String), names: { zhCN: expect.any(String), enUS: expect.any(String) } },
      partnerOptions: expect.arrayContaining([
        { id: expect.any(String), names: { zhCN: expect.any(String), enUS: expect.any(String) } },
      ]),
    });
    expect(io.stderr).toBe("");

    const reference = read(referenceUrl);
    for (const field of Object.keys(output)) {
      expect(reference, `JSON reference must document top-level field ${field}`).toContain(
        `\`${field}\``,
      );
    }
    for (const field of [
      "carrierPath",
      "score",
      "steps",
      "carrier",
      "child",
      "recommendedPartner",
      "partnerOptions",
      "carrierGender",
      "partnerGender",
    ]) {
      expect(reference, `JSON reference must document route field ${field}`).toContain(`\`${field}\``);
    }
    expect(reference).toMatch(/`totalRoutes`.*十进制字符串/u);
    expect(reference).toMatch(/`UNKNOWN_PAL_NAME`.*`suggestions`/u);
    expect(reference).toMatch(/\{`id`, `zhCN`, `enUS`\}/u);
  });

  it("keeps documented errors and exit codes aligned with real CLI behavior", async () => {
    const reference = read(referenceUrl);
    const cases: Array<[PalbreedErrorCode, number]> = [
      ["INVALID_ARGUMENT", 2],
      ["UNKNOWN_PAL_NAME", 2],
      ["AMBIGUOUS_PAL_NAME", 2],
      ["NO_ROUTE_WITH_CONSTRAINTS", 3],
      ["DATA_UNAVAILABLE", 4],
      ["DATA_INCOMPATIBLE", 4],
      ["UPDATE_FAILED", 5],
      ["INTERNAL_ERROR", 1],
    ];

    for (const [errorCode, exitCode] of cases) {
      const io = new MemoryIo();
      const services: CliServices = {
        loadSnapshot: async () => {
          throw new PalbreedError(errorCode, "fixture error", {});
        },
        getDataStatus: async () => {
          throw new Error("unused");
        },
        updateSnapshot: async () => {
          throw new Error("unused");
        },
      };
      expect(
        await runCli(["path", "PinkCat", "Anubis", "--json"], io, services),
      ).toBe(exitCode);
      expect(JSON.parse(io.stdout)).toMatchObject({
        schemaVersion: 1,
        ok: false,
        error: { code: errorCode },
      });
      expect(reference).toContain(`\`${errorCode}\``);
    }

    for (const exitCode of [0, 1, 2, 3, 4, 5]) {
      expect(reference).toMatch(new RegExp(`\\|\\s*${exitCode}\\s*\\|`, "u"));
    }
  });

  it("preserves nested ambiguity error details from the real CLI contract", async () => {
    const io = new MemoryIo();
    const services: CliServices = {
      loadSnapshot: async () => {
        throw new PalbreedError("AMBIGUOUS_PAL_NAME", "ambiguous", {
          input: "龙",
          candidates: [
            { id: "BlueDragon", names: { zhCN: "碧海龙", enUS: "Azurobe" } },
          ],
        });
      },
      getDataStatus: async () => {
        throw new Error("unused");
      },
      updateSnapshot: async () => {
        throw new Error("unused");
      },
    };

    expect(await runCli(["path", "龙", "Anubis", "--json"], io, services)).toBe(2);
    expect(JSON.parse(io.stdout)).toEqual({
      schemaVersion: 1,
      ok: false,
      error: {
        code: "AMBIGUOUS_PAL_NAME",
        message: "ambiguous",
        details: {
          candidates: [
            { id: "BlueDragon", names: { enUS: "Azurobe", zhCN: "碧海龙" } },
          ],
          input: "龙",
        },
      },
    });
  });
});
