import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PalbreedError } from "../domain/errors.js";
import type { PalSnapshot } from "../domain/model.js";
import { PalSnapshotSchema } from "./schema.js";
import { resolveDataPaths } from "./paths.js";

export interface LoadedSnapshot {
  snapshot: PalSnapshot;
  source: "bundled" | "local";
  path: string;
  warnings: string[];
}

export interface DataStatus {
  source: "bundled" | "local";
  path: string;
  schemaVersion: 1;
  gameVersion: string;
  dataVersion: string;
  generatedAt: string;
  warnings: string[];
}

export interface LoadSnapshotOptions {
  dataDir?: string;
  bundledPath?: string;
  readFileImpl?: (filePath: string) => Promise<string>;
}

type ReadResult =
  | { kind: "valid"; snapshot: PalSnapshot }
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "unreadable"; code?: string };

export async function loadSnapshot(options: LoadSnapshotOptions = {}): Promise<LoadedSnapshot> {
  const paths = resolveDataPaths({
    platform: process.platform,
    home: homedir(),
    env: process.env,
  });
  const dataDir = options.dataDir ?? paths.dataDir;
  const localPath = path.join(dataDir, "snapshot.json");
  const bundledPath =
    options.bundledPath ?? fileURLToPath(new URL("../data/bundled/snapshot.json", import.meta.url));
  const readFileImpl = options.readFileImpl ?? readUtf8;

  const [local, bundled] = await Promise.all([
    readAndValidate(localPath, readFileImpl),
    readAndValidate(bundledPath, readFileImpl),
  ]);

  if (local.kind === "valid") {
    const warnings: string[] = [];
    if (
      bundled.kind === "valid" &&
      local.snapshot.dataVersion !== bundled.snapshot.dataVersion &&
      Date.parse(local.snapshot.generatedAt) < Date.parse(bundled.snapshot.generatedAt)
    ) {
      warnings.push("LOCAL_DATA_OLDER_THAN_BUNDLED");
    }
    return { snapshot: local.snapshot, source: "local", path: localPath, warnings };
  }

  if (bundled.kind === "valid") {
    return {
      snapshot: bundled.snapshot,
      source: "bundled",
      path: bundledPath,
      warnings:
        local.kind === "invalid" || local.kind === "unreadable"
          ? ["LOCAL_DATA_INVALID_FALLBACK_TO_BUNDLED"]
          : [],
    };
  }

  throw new PalbreedError("DATA_UNAVAILABLE", "No valid Palbreed data snapshot is available", {
    localPath,
    bundledPath,
    localFailure: local.kind,
    bundledFailure: bundled.kind,
    ...(local.kind === "unreadable" && local.code !== undefined
      ? { localCause: { code: local.code } }
      : {}),
    ...(bundled.kind === "unreadable" && bundled.code !== undefined
      ? { bundledCause: { code: bundled.code } }
      : {}),
  });
}

export function getDataStatus(loaded: LoadedSnapshot): DataStatus {
  return {
    source: loaded.source,
    path: loaded.path,
    schemaVersion: loaded.snapshot.schemaVersion,
    gameVersion: loaded.snapshot.gameVersion,
    dataVersion: loaded.snapshot.dataVersion,
    generatedAt: loaded.snapshot.generatedAt,
    warnings: [...loaded.warnings],
  };
}

async function readAndValidate(
  filePath: string,
  readFileImpl: (filePath: string) => Promise<string>,
): Promise<ReadResult> {
  let text: string;
  try {
    text = await readFileImpl(filePath);
  } catch (error) {
    if (isMissingFile(error)) {
      return { kind: "missing" };
    }
    const code = safeErrorCode(error);
    return code === undefined ? { kind: "unreadable" } : { kind: "unreadable", code };
  }

  try {
    return { kind: "valid", snapshot: PalSnapshotSchema.parse(JSON.parse(text)) };
  } catch {
    return { kind: "invalid" };
  }
}

async function readUtf8(filePath: string): Promise<string> {
  return readFile(filePath, "utf8");
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function safeErrorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}
