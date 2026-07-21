import { createHash, randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  unlink,
  type FileHandle,
} from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { PalbreedError } from "../domain/errors.js";
import type { PalSnapshot } from "../domain/model.js";
import { PalSnapshotSchema } from "./schema.js";

export const DEFAULT_UPDATE_MANIFEST_URL =
  "https://github.com/yearthmain/palbreed/releases/latest/download/manifest.json";

export interface UpdateManifest {
  schemaVersion: 1;
  gameVersion: string;
  dataVersion: string;
  sha256: string;
  file?: string;
  snapshotUrl?: string;
}

export interface UpdateResult {
  fromVersion: string | null;
  toVersion: string;
  changed: boolean;
}

export interface UpdateFileSystem {
  lstat(filePath: string): Promise<{ isSymbolicLink(): boolean }>;
  readFile(filePath: string): Promise<string | Uint8Array>;
  mkdir(directoryPath: string): Promise<void>;
  writeFileAtomic(filePath: string, bytes: Uint8Array): Promise<void>;
}

export interface UpdateSnapshotOptions {
  manifestUrl: string;
  dataDir: string;
  fetchImpl: typeof fetch;
  fileSystem?: UpdateFileSystem;
}

const UpdateManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    gameVersion: z.string().min(1),
    dataVersion: z.string().min(1),
    sha256: z.string().regex(/^[a-fA-F0-9]{64}$/u),
    file: z.string().min(1).optional(),
    snapshotUrl: z.string().min(1).optional(),
  })
  .strict()
  .refine(
    (manifest) => (manifest.file === undefined) !== (manifest.snapshotUrl === undefined),
    { message: "manifest must provide exactly one of file or snapshotUrl" },
  );

const defaultFileSystem: UpdateFileSystem = {
  async lstat(filePath) {
    return lstat(filePath);
  },
  async readFile(filePath) {
    return readFile(filePath);
  },
  async mkdir(directoryPath) {
    await mkdir(directoryPath, { recursive: true });
  },
  async writeFileAtomic(filePath, bytes) {
    await replaceFileAtomically(filePath, bytes);
  },
};

export function resolveUpdateManifestUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const override = env.PALBREED_UPDATE_MANIFEST_URL?.trim();
  return override === undefined || override === "" ? DEFAULT_UPDATE_MANIFEST_URL : override;
}

export async function updateSnapshot(options: UpdateSnapshotOptions): Promise<UpdateResult> {
  let stage = "validate-manifest-url";
  try {
    const manifestUrl = requireHttpUrl(options.manifestUrl, "manifestUrl");
    const fileSystem = options.fileSystem ?? defaultFileSystem;
    const targetPath = path.join(options.dataDir, "snapshot.json");

    stage = "inspect-current";
    await assertTargetIsNotSymlink(targetPath, fileSystem);

    stage = "read-current";
    const currentBytes = await readCurrentBytes(targetPath, fileSystem);
    const currentSnapshot = parseSnapshot(currentBytes);
    const fromVersion = currentSnapshot?.dataVersion ?? null;

    stage = "download-manifest";
    const manifestResponse = await options.fetchImpl(manifestUrl.href);
    assertSuccessfulResponse(manifestResponse, "manifest");

    stage = "validate-manifest";
    const manifest = UpdateManifestSchema.parse(
      JSON.parse(await manifestResponse.text()),
    ) as UpdateManifest;
    const snapshotUrl = resolveSnapshotUrl(manifest, manifestUrl);

    if (
      currentBytes !== null &&
      currentSnapshot !== null &&
      currentSnapshot.schemaVersion === manifest.schemaVersion &&
      currentSnapshot.gameVersion === manifest.gameVersion &&
      currentSnapshot.dataVersion === manifest.dataVersion &&
      sha256(currentBytes).toLowerCase() === manifest.sha256.toLowerCase()
    ) {
      return { fromVersion, toVersion: manifest.dataVersion, changed: false };
    }

    stage = "download-snapshot";
    const snapshotResponse = await options.fetchImpl(snapshotUrl.href);
    assertSuccessfulResponse(snapshotResponse, "snapshot");
    const downloadedBytes = new Uint8Array(await snapshotResponse.arrayBuffer());

    stage = "verify-hash";
    if (sha256(downloadedBytes).toLowerCase() !== manifest.sha256.toLowerCase()) {
      throw new Error("snapshot SHA-256 mismatch");
    }

    stage = "validate-snapshot";
    const downloadedSnapshot = parseRequiredSnapshot(downloadedBytes);
    assertMetadataMatches(manifest, downloadedSnapshot);

    stage = "replace-snapshot";
    await fileSystem.mkdir(options.dataDir);
    await fileSystem.writeFileAtomic(targetPath, downloadedBytes);

    return { fromVersion, toVersion: manifest.dataVersion, changed: true };
  } catch (error) {
    if (error instanceof PalbreedError && error.code === "UPDATE_FAILED") {
      throw error;
    }
    throw new PalbreedError("UPDATE_FAILED", "Palbreed data update failed", {
      stage,
      cause: safeCause(error),
    });
  }
}

async function readCurrentBytes(
  targetPath: string,
  fileSystem: UpdateFileSystem,
): Promise<Uint8Array | null> {
  try {
    return toBytes(await fileSystem.readFile(targetPath));
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
}

function parseSnapshot(bytes: Uint8Array | null): PalSnapshot | null {
  if (bytes === null) return null;
  try {
    return parseRequiredSnapshot(bytes);
  } catch {
    return null;
  }
}

function parseRequiredSnapshot(bytes: Uint8Array): PalSnapshot {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return PalSnapshotSchema.parse(JSON.parse(text));
}

function assertMetadataMatches(manifest: UpdateManifest, snapshot: PalSnapshot): void {
  if (
    snapshot.schemaVersion !== manifest.schemaVersion ||
    snapshot.gameVersion !== manifest.gameVersion ||
    snapshot.dataVersion !== manifest.dataVersion
  ) {
    throw new Error("manifest and snapshot metadata mismatch");
  }
}

function assertSuccessfulResponse(response: Response, label: string): void {
  if (!response.ok) {
    const error = new Error(`${label} request returned an unsuccessful HTTP status`) as Error & {
      status: number;
    };
    error.status = response.status;
    throw error;
  }
}

function requireHttpUrl(value: string, field: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`${field} must use HTTP or HTTPS`);
  }
  return url;
}

function resolveSnapshotUrl(manifest: UpdateManifest, manifestUrl: URL): URL {
  let snapshotUrl: URL;
  if (manifest.file !== undefined) {
    if (manifest.file !== "snapshot.json") {
      throw new Error("manifest file must be the sibling snapshot.json asset");
    }
    snapshotUrl = new URL(manifest.file, manifestUrl);
  } else if (manifest.snapshotUrl !== undefined) {
    snapshotUrl = requireHttpUrl(manifest.snapshotUrl, "snapshotUrl");
  } else {
    throw new Error("manifest snapshot location is missing");
  }

  if (snapshotUrl.origin !== manifestUrl.origin) {
    throw new Error("snapshot URL must have the same origin as the manifest URL");
  }

  if (
    manifestUrl.href === DEFAULT_UPDATE_MANIFEST_URL &&
    !snapshotUrl.pathname.startsWith("/yearthmain/palbreed/releases/")
  ) {
    throw new Error("default snapshot URL must be a palbreed GitHub release asset");
  }
  return snapshotUrl;
}

async function assertTargetIsNotSymlink(
  targetPath: string,
  fileSystem: UpdateFileSystem,
): Promise<void> {
  try {
    const status = await fileSystem.lstat(targetPath);
    if (status.isSymbolicLink()) {
      throw new Error("snapshot target must not be a symbolic link");
    }
  } catch (error) {
    if (isMissingFile(error)) return;
    throw error;
  }
}

async function replaceFileAtomically(targetPath: string, bytes: Uint8Array): Promise<void> {
  const temporaryPath = path.join(
    path.dirname(targetPath),
    `.snapshot.json.${process.pid}.${randomBytes(12).toString("hex")}.tmp`,
  );
  let handle: FileHandle | undefined;
  try {
    handle = await open(temporaryPath, "wx", 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporaryPath, targetPath);
  } finally {
    if (handle !== undefined) {
      await handle.close().catch(() => undefined);
    }
    await unlink(temporaryPath).catch((error: unknown) => {
      if (!isMissingFile(error)) throw error;
    });
  }
}

function sha256(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function toBytes(value: string | Uint8Array): Uint8Array {
  return typeof value === "string" ? Buffer.from(value, "utf8") : value;
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function safeCause(error: unknown): { name: string; code?: string; status?: number } {
  const name = error instanceof Error ? error.name : "UnknownError";
  const code =
    error instanceof Error && "code" in error && typeof error.code === "string"
      ? error.code
      : undefined;
  const status =
    error instanceof Error && "status" in error && typeof error.status === "number"
      ? error.status
      : undefined;
  return {
    name,
    ...(code === undefined ? {} : { code }),
    ...(status === undefined ? {} : { status }),
  };
}
