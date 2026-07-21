import { describe, expect, it } from "vitest";
import { PalbreedError } from "../../src/domain/errors.js";
import { getDataStatus, loadSnapshot } from "../../src/data/load.js";
import { PalSnapshotSchema } from "../../src/data/schema.js";
import { minimalSnapshot } from "../fixtures/minimal-snapshot.js";

const localPath = "/cache/palbreed/snapshot.json";
const bundledPath = "/package/data/bundled/snapshot.json";

function snapshot(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...structuredClone(minimalSnapshot), ...overrides });
}

function reader(files: Readonly<Record<string, string>>) {
  return async (filePath: string): Promise<string> => {
    const value = files[filePath];
    if (value === undefined) {
      const error = new Error("not found") as NodeJS.ErrnoException;
      error.code = "ENOENT";
      throw error;
    }
    return value;
  };
}

describe("loadSnapshot", () => {
  it("uses a valid local snapshot before bundled data", async () => {
    const loaded = await loadSnapshot({
      dataDir: "/cache/palbreed",
      bundledPath,
      readFileImpl: reader({
        [localPath]: snapshot({ dataVersion: "local" }),
        [bundledPath]: snapshot({ dataVersion: "bundled" }),
      }),
    });

    expect(loaded.source).toBe("local");
    expect(loaded.path).toBe(localPath);
    expect(loaded.snapshot.dataVersion).toBe("local");
    expect(loaded.warnings).toEqual([]);
  });

  it("uses bundled data when local data is absent without an invalid warning", async () => {
    const loaded = await loadSnapshot({
      dataDir: "/cache/palbreed",
      bundledPath,
      readFileImpl: reader({ [bundledPath]: snapshot() }),
    });

    expect(loaded.source).toBe("bundled");
    expect(loaded.path).toBe(bundledPath);
    expect(loaded.warnings).toEqual([]);
  });

  it("falls back to bundled data and warns when local JSON or schema is invalid", async () => {
    for (const invalidLocal of ["{", snapshot({ schemaVersion: 2 })]) {
      const loaded = await loadSnapshot({
        dataDir: "/cache/palbreed",
        bundledPath,
        readFileImpl: reader({ [localPath]: invalidLocal, [bundledPath]: snapshot() }),
      });

      expect(loaded.source).toBe("bundled");
      expect(loaded.warnings).toEqual(["LOCAL_DATA_INVALID_FALLBACK_TO_BUNDLED"]);
    }
  });

  it("falls back with the same warning when local data cannot be read", async () => {
    const readFileImpl = async (filePath: string): Promise<string> => {
      if (filePath === localPath) {
        const error = new Error("private OS detail") as NodeJS.ErrnoException;
        error.code = "EACCES";
        throw error;
      }
      return snapshot();
    };

    const loaded = await loadSnapshot({ dataDir: "/cache/palbreed", bundledPath, readFileImpl });

    expect(loaded.source).toBe("bundled");
    expect(loaded.warnings).toEqual(["LOCAL_DATA_INVALID_FALLBACK_TO_BUNDLED"]);
  });

  it("keeps an older valid local snapshot and emits a stale warning", async () => {
    const loaded = await loadSnapshot({
      dataDir: "/cache/palbreed",
      bundledPath,
      readFileImpl: reader({
        [localPath]: snapshot({ dataVersion: "old", generatedAt: "2025-01-01T00:00:00.000Z" }),
        [bundledPath]: snapshot({ dataVersion: "new", generatedAt: "2026-01-01T00:00:00.000Z" }),
      }),
    });

    expect(loaded.source).toBe("local");
    expect(loaded.snapshot.dataVersion).toBe("old");
    expect(loaded.warnings).toEqual(["LOCAL_DATA_OLDER_THAN_BUNDLED"]);
  });

  it("does not warn when local and bundled versions match", async () => {
    const loaded = await loadSnapshot({
      dataDir: "/cache/palbreed",
      bundledPath,
      readFileImpl: reader({
        [localPath]: snapshot({ generatedAt: "2025-01-01T00:00:00.000Z" }),
        [bundledPath]: snapshot({ generatedAt: "2026-01-01T00:00:00.000Z" }),
      }),
    });

    expect(loaded.warnings).toEqual([]);
  });

  it("throws DATA_UNAVAILABLE with diagnostic categories when neither source is usable", async () => {
    await expect(
      loadSnapshot({
        dataDir: "/cache/palbreed",
        bundledPath,
        readFileImpl: reader({ [localPath]: "{", [bundledPath]: snapshot({ schemaVersion: 2 }) }),
      }),
    ).rejects.toMatchObject({
      code: "DATA_UNAVAILABLE",
      details: {
        localPath,
        bundledPath,
        localFailure: "invalid",
        bundledFailure: "invalid",
      },
    });
  });

  it("preserves safe filesystem error codes without exposing raw error messages", async () => {
    const readFileImpl = async (filePath: string): Promise<string> => {
      if (filePath === localPath) {
        const error = new Error("private OS detail") as NodeJS.ErrnoException;
        error.code = "EACCES";
        throw error;
      }
      return "{";
    };

    await expect(
      loadSnapshot({ dataDir: "/cache/palbreed", bundledPath, readFileImpl }),
    ).rejects.toMatchObject({
      code: "DATA_UNAVAILABLE",
      details: {
        localFailure: "unreadable",
        localCause: { code: "EACCES" },
        bundledFailure: "invalid",
      },
    });
  });
});

describe("getDataStatus", () => {
  it("projects loaded snapshot metadata", () => {
    const status = getDataStatus({
      snapshot: PalSnapshotSchema.parse(structuredClone(minimalSnapshot)),
      source: "bundled",
      path: bundledPath,
      warnings: ["notice"],
    });

    expect(status).toEqual({
      source: "bundled",
      path: bundledPath,
      schemaVersion: 1,
      gameVersion: minimalSnapshot.gameVersion,
      dataVersion: minimalSnapshot.dataVersion,
      generatedAt: minimalSnapshot.generatedAt,
      warnings: ["notice"],
    });
  });
});
