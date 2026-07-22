import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { PalSnapshotSchema } from "../src/data/schema.js";
import type { PalSnapshot, SpecialCombination } from "../src/domain/model.js";

export interface SourceVersion {
  version: string;
  gameVersion: string;
}

export interface SourcePal {
  id: string;
  zukanIndex: number;
  zukanIndexSuffix: string;
  rank: number;
  dup: number;
  idx: number;
  breedChild: boolean;
  legendary?: boolean;
}

export interface SourceCombo {
  a: string;
  b: string;
  c: string;
  ag?: "M" | "F";
  bg?: "M" | "F";
}

export interface SourceBreeding {
  pals: SourcePal[];
  combos: SourceCombo[];
}

interface FetchResult {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

interface BuildDependencies {
  now(): string;
  readFile(path: string): Promise<string>;
  fetch(url: string): Promise<FetchResult>;
  mkdir(path: string): Promise<unknown>;
  writeFile(path: string, contents: string): Promise<unknown>;
}

interface HarEntry {
  request?: { url?: unknown };
  response?: { content?: { text?: unknown; encoding?: unknown } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function harEntries(har: unknown): HarEntry[] {
  if (!isRecord(har) || !isRecord(har.log) || !Array.isArray(har.log.entries)) {
    throw new Error("Invalid HAR: expected log.entries");
  }

  return har.log.entries as HarEntry[];
}

function decodeEntry(entry: HarEntry): unknown {
  const text = entry.response?.content?.text;
  if (typeof text !== "string") {
    throw new Error("Invalid HAR entry: response body is missing");
  }

  const decoded =
    entry.response?.content?.encoding === "base64"
      ? Buffer.from(text, "base64").toString("utf8")
      : text;
  return JSON.parse(decoded) as unknown;
}

function findSource(entries: HarEntry[], pathname: string): unknown {
  const entry = entries.find((candidate) => {
    const url = candidate.request?.url;
    if (typeof url !== "string") return false;

    try {
      return new URL(url).pathname === pathname;
    } catch {
      return false;
    }
  });

  if (entry === undefined) {
    throw new Error(`Required HAR source is missing: ${pathname}`);
  }

  return decodeEntry(entry);
}

export function extractSourcesFromHar(har: unknown): {
  version: SourceVersion;
  breeding: SourceBreeding;
  zhCN: Record<string, string>;
} {
  const entries = harEntries(har);

  return {
    version: findSource(entries, "/version.json") as SourceVersion,
    breeding: findSource(entries, "/breeding.json") as SourceBreeding,
    zhCN: findSource(
      entries,
      "/locales/zh-CN/breeding.json",
    ) as Record<string, string>,
  };
}

function sourceGender(gender: "M" | "F" | undefined) {
  return gender === "M" ? "male" : gender === "F" ? "female" : undefined;
}

function normalizeCombination(combo: SourceCombo): SpecialCombination {
  const parentAGender = sourceGender(combo.ag);
  const parentBGender = sourceGender(combo.bg);

  return {
    parentA: combo.a,
    parentB: combo.b,
    child: combo.c,
    ...(parentAGender === undefined ? {} : { parentAGender }),
    ...(parentBGender === undefined ? {} : { parentBGender }),
  };
}

export function buildSnapshotFromSources(input: {
  version: SourceVersion;
  breeding: SourceBreeding;
  zhCN: Record<string, string>;
  enUS: Record<string, string>;
  generatedAt: string;
}): PalSnapshot {
  return {
    schemaVersion: 1,
    gameVersion: input.version.gameVersion,
    dataVersion: input.version.version,
    generatedAt: input.generatedAt,
    pals: input.breeding.pals
      .filter((pal) => pal.id !== "WorldTreeDragon")
      .map((pal) => ({
        id: pal.id,
        names: {
          zhCN: input.zhCN[pal.id] ?? pal.id,
          enUS: input.enUS[pal.id] ?? pal.id,
        },
        aliases: [],
        dexNo: pal.zukanIndex,
        dexSuffix: pal.zukanIndexSuffix,
        rank: pal.rank,
        duplicatePriority: pal.dup,
        tableIndex: pal.idx,
        breedChild: pal.breedChild,
        tags: pal.legendary === true ? ["legendary"] : [],
        difficulty: 0,
      })),
    specialCombinations: input.breeding.combos.map(normalizeCombination),
    provenance: [
      {
        kind: "har-fallback",
        sourceUrl: "https://data-palworld.tc-imba.com/",
        retrievedAt: input.generatedAt,
        note: "Normalized from a maintainer-supplied HAR and version-matched locale data.",
      },
    ],
  };
}

interface BuildArguments {
  har: string;
  enUrl: string;
  output: string;
  manifest: string;
}

function parseBuildArguments(args: string[]): BuildArguments {
  const normalizedArgs = args[0] === "--" ? args.slice(1) : args;
  const values = new Map<string, string>();
  const allowed = new Set(["--har", "--en-url", "--output", "--manifest"]);

  for (let index = 0; index < normalizedArgs.length; index += 2) {
    const flag = normalizedArgs[index];
    const value = normalizedArgs[index + 1];
    if (flag === undefined || !allowed.has(flag) || value === undefined) {
      throw new Error(
        "Usage: --har <absolute-path> --en-url <https-url> --output <snapshot-path> --manifest <manifest-path>",
      );
    }
    if (values.has(flag)) throw new Error(`Duplicate argument: ${flag}`);
    values.set(flag, value);
  }

  const har = values.get("--har");
  const enUrl = values.get("--en-url");
  const output = values.get("--output");
  const manifest = values.get("--manifest");
  if (
    har === undefined ||
    enUrl === undefined ||
    output === undefined ||
    manifest === undefined
  ) {
    throw new Error(
      "Usage: --har <absolute-path> --en-url <https-url> --output <snapshot-path> --manifest <manifest-path>",
    );
  }
  if (!isAbsolute(har)) throw new Error("--har must be an absolute path");
  if (basename(output) !== "snapshot.json") {
    throw new Error("--output must be named snapshot.json");
  }
  if (new URL(enUrl).protocol !== "https:") {
    throw new Error("--en-url must use HTTPS");
  }

  return { har, enUrl, output, manifest };
}

const defaultDependencies: BuildDependencies = {
  now: () => new Date().toISOString(),
  readFile: async (path) => readFile(path, "utf8"),
  fetch: async (url) => fetch(url),
  mkdir: async (path) => mkdir(path, { recursive: true }),
  writeFile: async (path, contents) => writeFile(path, contents, "utf8"),
};

export async function runDataBuild(
  args: string[],
  dependencies: BuildDependencies = defaultDependencies,
): Promise<string[]> {
  const options = parseBuildArguments(args);
  const har = JSON.parse(await dependencies.readFile(options.har)) as unknown;
  const sources = extractSourcesFromHar(har);
  const enUrl = new URL(options.enUrl);
  if (enUrl.searchParams.get("v") !== sources.version.version) {
    throw new Error(
      `English locale version does not match source data version ${sources.version.version}`,
    );
  }

  const response = await dependencies.fetch(options.enUrl);
  if (!response.ok) {
    throw new Error(`English locale download failed with HTTP ${response.status}`);
  }

  const snapshot = PalSnapshotSchema.parse(
    buildSnapshotFromSources({
      ...sources,
      enUS: (await response.json()) as Record<string, string>,
      generatedAt: dependencies.now(),
    }),
  );
  const snapshotJson = `${JSON.stringify(snapshot, null, 2)}\n`;
  const manifest = {
    schemaVersion: snapshot.schemaVersion,
    gameVersion: snapshot.gameVersion,
    dataVersion: snapshot.dataVersion,
    sha256: createHash("sha256").update(snapshotJson).digest("hex"),
    file: basename(options.output),
  };

  await dependencies.mkdir(dirname(options.output));
  await dependencies.mkdir(dirname(options.manifest));
  await dependencies.writeFile(options.output, snapshotJson);
  await dependencies.writeFile(
    options.manifest,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  return [
    `${snapshot.pals.length} pals`,
    `${snapshot.specialCombinations.length} special combinations`,
    `dataVersion ${snapshot.dataVersion}`,
    `gameVersion ${snapshot.gameVersion}`,
  ];
}

async function main() {
  const summary = await runDataBuild(process.argv.slice(2));
  console.log(summary.join("\n"));
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
