import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_UPDATE_MANIFEST_URL,
  resolveUpdateManifestUrl,
  updateSnapshot,
} from "../../src/data/update.js";
import { minimalSnapshot } from "../fixtures/minimal-snapshot.js";

const dataDir = path.join(path.sep, "cache", "palbreed");
const targetPath = path.join(dataDir, "snapshot.json");
const snapshotUrl = "https://release.test/snapshot.json";

function snapshot(overrides: Record<string, unknown> = {}): string {
  return `${JSON.stringify({ ...structuredClone(minimalSnapshot), ...overrides }, null, 2)}\n`;
}

function hash(bytes: string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function manifest(snapshotBytes: string, overrides: Record<string, unknown> = {}): string {
  const parsed = JSON.parse(snapshotBytes) as { gameVersion: string; dataVersion: string };
  return JSON.stringify({
    schemaVersion: 1,
    gameVersion: parsed.gameVersion,
    dataVersion: parsed.dataVersion,
    file: "snapshot.json",
    sha256: hash(snapshotBytes),
    ...overrides,
  });
}

function fetchSequence(...responses: Response[]): typeof fetch {
  let index = 0;
  return (async () => {
    const response = responses[index];
    index += 1;
    if (response === undefined) throw new Error("unexpected fetch");
    return response;
  }) as typeof fetch;
}

function recordingFetch(requestedUrls: string[], ...responses: Response[]): typeof fetch {
  let index = 0;
  return (async (input: string | URL | Request) => {
    requestedUrls.push(String(input));
    const response = responses[index];
    index += 1;
    if (response === undefined) throw new Error("unexpected fetch");
    return response;
  }) as typeof fetch;
}

function memoryFileSystem(
  original: string,
  options: {
    failAtomicWrite?: boolean;
    readError?: NodeJS.ErrnoException;
    targetIsSymlink?: boolean;
  } = {},
) {
  const files = new Map<string, string>([[targetPath, original]]);
  const temporaryFiles = new Set<string>();
  let writes = 0;
  return {
    files,
    temporaryFiles,
    get writes() {
      return writes;
    },
    facade: {
      async lstat(): Promise<{ isSymbolicLink(): boolean }> {
        return { isSymbolicLink: () => options.targetIsSymlink === true };
      },
      async readFile(filePath: string): Promise<string> {
        if (options.readError !== undefined) throw options.readError;
        const value = files.get(filePath);
        if (value === undefined) {
          const error = new Error("not found") as NodeJS.ErrnoException;
          error.code = "ENOENT";
          throw error;
        }
        return value;
      },
      async mkdir(): Promise<void> {},
      async writeFileAtomic(filePath: string, bytes: Uint8Array): Promise<void> {
        writes += 1;
        const temporaryPath = `${filePath}.tmp`;
        temporaryFiles.add(temporaryPath);
        try {
          if (options.failAtomicWrite === true) throw new Error("rename failed");
          files.set(filePath, Buffer.from(bytes).toString("utf8"));
        } finally {
          temporaryFiles.delete(temporaryPath);
        }
      },
    },
  };
}

async function expectProtectedFailure(options: {
  original?: string;
  fetchImpl: typeof fetch;
  failAtomicWrite?: boolean;
}): Promise<void> {
  const original = options.original ?? snapshot({ dataVersion: "old" });
  const fs = memoryFileSystem(
    original,
    options.failAtomicWrite === undefined ? {} : { failAtomicWrite: options.failAtomicWrite },
  );

  await expect(
    updateSnapshot({
      manifestUrl: "https://release.test/manifest.json",
      dataDir,
      fetchImpl: options.fetchImpl,
      fileSystem: fs.facade,
    }),
  ).rejects.toMatchObject({ code: "UPDATE_FAILED" });
  expect(fs.files.get(targetPath)).toBe(original);
  expect(fs.temporaryFiles.size).toBe(0);
}

describe("updateSnapshot", () => {
  it("keeps the original snapshot on a manifest 404", async () => {
    const original = snapshot({ dataVersion: "old" });
    const fs = memoryFileSystem(original);

    await expect(
      updateSnapshot({
        manifestUrl: "https://release.test/manifest.json",
        dataDir,
        fetchImpl: fetchSequence(new Response("missing", { status: 404 })),
        fileSystem: fs.facade,
      }),
    ).rejects.toMatchObject({
      code: "UPDATE_FAILED",
      details: { stage: "download-manifest", cause: { name: "Error", status: 404 } },
    });
    expect(fs.files.get(targetPath)).toBe(original);
    expect(fs.temporaryFiles.size).toBe(0);
  });

  it("preserves a non-missing local read failure as a safe diagnostic", async () => {
    const error = new Error("private OS detail") as NodeJS.ErrnoException;
    error.code = "EACCES";
    const fs = memoryFileSystem(snapshot(), { readError: error });

    await expect(
      updateSnapshot({
        manifestUrl: "https://release.test/manifest.json",
        dataDir,
        fetchImpl: fetchSequence(),
        fileSystem: fs.facade,
      }),
    ).rejects.toMatchObject({
      code: "UPDATE_FAILED",
      details: { stage: "read-current", cause: { name: "Error", code: "EACCES" } },
    });
    expect(fs.writes).toBe(0);
  });

  it("keeps the original snapshot on a snapshot 404", async () => {
    const next = snapshot({ dataVersion: "new" });
    await expectProtectedFailure({
      fetchImpl: fetchSequence(
        new Response(manifest(next), { status: 200 }),
        new Response("missing", { status: 404 }),
      ),
    });
  });

  it("keeps the original snapshot when SHA-256 does not match", async () => {
    const next = snapshot({ dataVersion: "new" });
    await expectProtectedFailure({
      fetchImpl: fetchSequence(
        new Response(manifest(next, { sha256: "0".repeat(64) })),
        new Response(next),
      ),
    });
  });

  it("keeps the original snapshot when the downloaded schema is invalid", async () => {
    const invalid = snapshot({ schemaVersion: 2, dataVersion: "new" });
    await expectProtectedFailure({
      fetchImpl: fetchSequence(new Response(manifest(invalid)), new Response(invalid)),
    });
  });

  it("rejects mismatched manifest and snapshot metadata before writing", async () => {
    const next = snapshot({ gameVersion: "next-game", dataVersion: "next-data" });
    await expectProtectedFailure({
      fetchImpl: fetchSequence(
        new Response(manifest(next, { dataVersion: "different" })),
        new Response(next),
      ),
    });
  });

  it("rejects non-http snapshot URLs", async () => {
    const next = snapshot({ dataVersion: "new" });
    await expectProtectedFailure({
      fetchImpl: fetchSequence(
        new Response(manifest(next, { file: undefined, snapshotUrl: "file:///secret" })),
      ),
    });
  });

  it.each([
    "../snapshot.json",
    "sub/snapshot.json",
    "/snapshot.json",
    "\\\\server\\snapshot.json",
    "C:\\snapshot.json",
    "https://evil.test/snapshot.json",
    "snapshot.json?token=secret",
    "snapshot.json#fragment",
  ])("rejects unsafe relative manifest file %s before the snapshot fetch", async (file) => {
    const next = snapshot({ dataVersion: "new" });
    const requestedUrls: string[] = [];
    const fs = memoryFileSystem(snapshot({ dataVersion: "old" }));

    await expect(
      updateSnapshot({
        manifestUrl: "https://release.test/releases/v1/manifest.json",
        dataDir,
        fetchImpl: recordingFetch(requestedUrls, new Response(manifest(next, { file }))),
        fileSystem: fs.facade,
      }),
    ).rejects.toMatchObject({ code: "UPDATE_FAILED", details: { stage: "validate-manifest" } });
    expect(requestedUrls).toEqual(["https://release.test/releases/v1/manifest.json"]);
  });

  it("rejects a cross-origin legacy snapshotUrl before the second fetch", async () => {
    const next = snapshot({ dataVersion: "new" });
    const requestedUrls: string[] = [];
    const fs = memoryFileSystem(snapshot({ dataVersion: "old" }));

    await expect(
      updateSnapshot({
        manifestUrl: "https://release.test/manifest.json",
        dataDir,
        fetchImpl: recordingFetch(
          requestedUrls,
          new Response(
            manifest(next, {
              file: undefined,
              snapshotUrl: "https://evil.test/snapshot.json",
            }),
          ),
        ),
        fileSystem: fs.facade,
      }),
    ).rejects.toMatchObject({ code: "UPDATE_FAILED", details: { stage: "validate-manifest" } });
    expect(requestedUrls).toEqual(["https://release.test/manifest.json"]);
  });

  it("restricts the default GitHub manifest to yearthmain/palbreed release assets", async () => {
    const next = snapshot({ dataVersion: "new" });
    const requestedUrls: string[] = [];
    const fs = memoryFileSystem(snapshot({ dataVersion: "old" }));

    await expect(
      updateSnapshot({
        manifestUrl: DEFAULT_UPDATE_MANIFEST_URL,
        dataDir,
        fetchImpl: recordingFetch(
          requestedUrls,
          new Response(
            manifest(next, {
              file: undefined,
              snapshotUrl: "https://github.com/other/repo/releases/download/v1/snapshot.json",
            }),
          ),
        ),
        fileSystem: fs.facade,
      }),
    ).rejects.toMatchObject({ code: "UPDATE_FAILED", details: { stage: "validate-manifest" } });
    expect(requestedUrls).toEqual([DEFAULT_UPDATE_MANIFEST_URL]);
  });

  it("accepts a same-origin legacy snapshotUrl", async () => {
    const original = snapshot({ dataVersion: "old" });
    const next = snapshot({ dataVersion: "new" });
    const fs = memoryFileSystem(original);
    const requestedUrls: string[] = [];

    await expect(
      updateSnapshot({
        manifestUrl: "https://release.test/releases/v1/manifest.json",
        dataDir,
        fetchImpl: recordingFetch(
          requestedUrls,
          new Response(
            manifest(next, {
              file: undefined,
              snapshotUrl: "https://release.test/releases/v1/snapshot.json",
            }),
          ),
          new Response(next),
        ),
        fileSystem: fs.facade,
      }),
    ).resolves.toEqual({ fromVersion: "old", toVersion: "new", changed: true });
    expect(requestedUrls).toEqual([
      "https://release.test/releases/v1/manifest.json",
      "https://release.test/releases/v1/snapshot.json",
    ]);
  });

  it("consumes the checked-in build manifest directly", async () => {
    const manifestBytes = await readFile(
      fileURLToPath(new URL("../../data/bundled/manifest.json", import.meta.url)),
      "utf8",
    );
    const snapshotBytes = await readFile(
      fileURLToPath(new URL("../../data/bundled/snapshot.json", import.meta.url)),
      "utf8",
    );
    const fs = memoryFileSystem(snapshot({ dataVersion: "old" }));
    const requestedUrls: string[] = [];

    await expect(
      updateSnapshot({
        manifestUrl: "https://release.test/releases/v1/manifest.json",
        dataDir,
        fetchImpl: recordingFetch(
          requestedUrls,
          new Response(manifestBytes),
          new Response(snapshotBytes),
        ),
        fileSystem: fs.facade,
      }),
    ).resolves.toMatchObject({ toVersion: "80820384ae9c", changed: true });
    expect(requestedUrls).toEqual([
      "https://release.test/releases/v1/manifest.json",
      "https://release.test/releases/v1/snapshot.json",
    ]);
  });

  it("rejects an existing snapshot symlink before fetching", async () => {
    const fs = memoryFileSystem(snapshot(), { targetIsSymlink: true });
    const requestedUrls: string[] = [];

    await expect(
      updateSnapshot({
        manifestUrl: "https://release.test/manifest.json",
        dataDir,
        fetchImpl: recordingFetch(requestedUrls),
        fileSystem: fs.facade,
      }),
    ).rejects.toMatchObject({ code: "UPDATE_FAILED", details: { stage: "inspect-current" } });
    expect(requestedUrls).toEqual([]);
  });

  it("keeps the original snapshot and cleans temporary state when atomic replacement fails", async () => {
    const next = snapshot({ dataVersion: "new" });
    await expectProtectedFailure({
      fetchImpl: fetchSequence(new Response(manifest(next)), new Response(next)),
      failAtomicWrite: true,
    });
  });

  it("atomically replaces a valid older snapshot", async () => {
    const original = snapshot({ dataVersion: "old" });
    const next = snapshot({ gameVersion: "next-game", dataVersion: "new" });
    const fs = memoryFileSystem(original);

    const result = await updateSnapshot({
      manifestUrl: "https://release.test/manifest.json",
      dataDir,
      fetchImpl: fetchSequence(new Response(manifest(next)), new Response(next)),
      fileSystem: fs.facade,
    });

    expect(result).toEqual({ fromVersion: "old", toVersion: "new", changed: true });
    expect(fs.files.get(targetPath)).toBe(next);
    expect(fs.writes).toBe(1);
    expect(fs.temporaryFiles.size).toBe(0);
  });

  it("reports null fromVersion when replacing an invalid local snapshot", async () => {
    const next = snapshot({ dataVersion: "new" });
    const fs = memoryFileSystem("invalid");

    await expect(
      updateSnapshot({
        manifestUrl: "https://release.test/manifest.json",
        dataDir,
        fetchImpl: fetchSequence(new Response(manifest(next)), new Response(next)),
        fileSystem: fs.facade,
      }),
    ).resolves.toEqual({ fromVersion: null, toVersion: "new", changed: true });
  });

  it("does not download or overwrite when the local version already matches", async () => {
    const current = snapshot({ gameVersion: "current-game", dataVersion: "current" });
    const fs = memoryFileSystem(current);

    const result = await updateSnapshot({
      manifestUrl: "https://release.test/manifest.json",
      dataDir,
      fetchImpl: fetchSequence(new Response(manifest(current))),
      fileSystem: fs.facade,
    });

    expect(result).toEqual({ fromVersion: "current", toVersion: "current", changed: false });
    expect(fs.files.get(targetPath)).toBe(current);
    expect(fs.writes).toBe(0);
  });

  it("reports invalid manifest URLs at the validate-manifest-url stage", async () => {
    const fs = memoryFileSystem(snapshot());
    await expect(
      updateSnapshot({
        manifestUrl: "not a URL",
        dataDir,
        fetchImpl: fetchSequence(),
        fileSystem: fs.facade,
      }),
    ).rejects.toMatchObject({
      code: "UPDATE_FAILED",
      details: { stage: "validate-manifest-url" },
    });
  });
});

describe("updateSnapshot real filesystem safety", () => {
  it("rejects a snapshot symlink without changing its outside victim", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "palbreed-symlink-"));
    const realDataDir = path.join(root, "data");
    const victimPath = path.join(root, "victim.json");
    const realTargetPath = path.join(realDataDir, "snapshot.json");
    await mkdir(realDataDir);
    await writeFile(victimPath, "outside victim", "utf8");
    await symlink(victimPath, realTargetPath);

    try {
      const next = snapshot({ dataVersion: "new" });
      await expect(
        updateSnapshot({
          manifestUrl: "https://release.test/manifest.json",
          dataDir: realDataDir,
          fetchImpl: fetchSequence(new Response(manifest(next)), new Response(next)),
        }),
      ).rejects.toMatchObject({
        code: "UPDATE_FAILED",
        details: { stage: "inspect-current" },
      });
      expect(await readFile(victimPath, "utf8")).toBe("outside victim");
      expect((await lstat(realTargetPath)).isSymbolicLink()).toBe(true);
      expect(await readdir(realDataDir)).toEqual(["snapshot.json"]);
    } finally {
      await unlink(realTargetPath);
      await unlink(victimPath);
      await rmdir(realDataDir);
      await rmdir(root);
    }
  });

  it("replaces a regular snapshot and leaves no temporary file", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "palbreed-atomic-"));
    const realDataDir = path.join(root, "data");
    const realTargetPath = path.join(realDataDir, "snapshot.json");
    await mkdir(realDataDir);
    const original = snapshot({ dataVersion: "old" });
    const next = snapshot({ dataVersion: "new" });
    await writeFile(realTargetPath, original, "utf8");

    try {
      await expect(
        updateSnapshot({
          manifestUrl: "https://release.test/manifest.json",
          dataDir: realDataDir,
          fetchImpl: fetchSequence(new Response(manifest(next)), new Response(next)),
        }),
      ).resolves.toEqual({ fromVersion: "old", toVersion: "new", changed: true });
      expect(await readFile(realTargetPath, "utf8")).toBe(next);
      expect(await readdir(realDataDir)).toEqual(["snapshot.json"]);
    } finally {
      await unlink(realTargetPath);
      await rmdir(realDataDir);
      await rmdir(root);
    }
  });

  it("replaces a symlink introduced after inspection without following it", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "palbreed-race-"));
    const realDataDir = path.join(root, "data");
    const victimPath = path.join(root, "victim.json");
    const realTargetPath = path.join(realDataDir, "snapshot.json");
    await mkdir(realDataDir);
    const original = snapshot({ dataVersion: "old" });
    const next = snapshot({ dataVersion: "new" });
    await writeFile(realTargetPath, original, "utf8");
    await writeFile(victimPath, "outside victim", "utf8");
    const snapshotResponse = new Response(next);
    const readDownloadedBytes = snapshotResponse.arrayBuffer.bind(snapshotResponse);
    Object.defineProperty(snapshotResponse, "arrayBuffer", {
      value: async () => {
        await unlink(realTargetPath);
        await symlink(victimPath, realTargetPath);
        return readDownloadedBytes();
      },
    });

    try {
      await expect(
        updateSnapshot({
          manifestUrl: "https://release.test/manifest.json",
          dataDir: realDataDir,
          fetchImpl: fetchSequence(new Response(manifest(next)), snapshotResponse),
        }),
      ).resolves.toEqual({ fromVersion: "old", toVersion: "new", changed: true });
      expect(await readFile(victimPath, "utf8")).toBe("outside victim");
      expect((await lstat(realTargetPath)).isSymbolicLink()).toBe(false);
      expect(await readFile(realTargetPath, "utf8")).toBe(next);
      expect(await readdir(realDataDir)).toEqual(["snapshot.json"]);
    } finally {
      await unlink(realTargetPath);
      await unlink(victimPath);
      await rmdir(realDataDir);
      await rmdir(root);
    }
  });
});

describe("resolveUpdateManifestUrl", () => {
  it.each([
    [{}, DEFAULT_UPDATE_MANIFEST_URL],
    [{ PALBREED_UPDATE_MANIFEST_URL: "" }, DEFAULT_UPDATE_MANIFEST_URL],
    [{ PALBREED_UPDATE_MANIFEST_URL: "  " }, DEFAULT_UPDATE_MANIFEST_URL],
    [
      { PALBREED_UPDATE_MANIFEST_URL: "  https://mirror.test/manifest.json  " },
      "https://mirror.test/manifest.json",
    ],
  ])("uses a trimmed non-empty override or the project release default", (env, expected) => {
    expect(resolveUpdateManifestUrl(env)).toBe(expected);
  });
});
