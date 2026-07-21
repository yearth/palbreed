import { describe, expect, it } from "vitest";
import { runCli, type CliIo, type CliServices } from "../../src/cli/program.js";
import { PalbreedError } from "../../src/domain/errors.js";
import { PalSnapshotSchema } from "../../src/data/schema.js";
import { minimalSnapshot } from "../fixtures/minimal-snapshot.js";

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

const snapshot = PalSnapshotSchema.parse(minimalSnapshot);

function services(overrides: Partial<CliServices> = {}): CliServices {
  return {
    loadSnapshot: async () => ({
      snapshot,
      source: "bundled",
      path: "/package/data/bundled/snapshot.json",
      warnings: [],
    }),
    getDataStatus: async () => ({
      source: "local",
      path: "/cache/palbreed/snapshot.json",
      schemaVersion: 1,
      gameVersion: "game",
      dataVersion: "data",
      generatedAt: "2026-07-21T00:00:00.000Z",
      warnings: ["LOCAL_DATA_OLDER_THAN_BUNDLED"],
    }),
    updateSnapshot: async () => ({ fromVersion: "old", toVersion: "new", changed: true }),
    ...overrides,
  };
}

describe("data CLI", () => {
  it("shows data help when invoked without a data subcommand", async () => {
    const io = new MemoryIo();

    expect(await runCli(["data"], io, services())).toBe(0);
    expect(io.stdout).toContain("Usage: palbreed data");
    expect(io.stdout).toContain("status");
    expect(io.stdout).toContain("update");
    expect(io.stderr).toBe("");
  });

  it("writes data status as one JSON document", async () => {
    const io = new MemoryIo();

    const code = await runCli(["data", "status", "--json"], io, services());

    expect(code).toBe(0);
    expect(JSON.parse(io.stdout)).toEqual({
      schemaVersion: 1,
      ok: true,
      data: {
        source: "local",
        path: "/cache/palbreed/snapshot.json",
        schemaVersion: 1,
        gameVersion: "game",
        dataVersion: "data",
        generatedAt: "2026-07-21T00:00:00.000Z",
        warnings: ["LOCAL_DATA_OLDER_THAN_BUNDLED"],
      },
    });
    expect(io.stderr).toBe("");
  });

  it("renders human-readable data status", async () => {
    const io = new MemoryIo();

    expect(await runCli(["data", "status"], io, services())).toBe(0);
    expect(io.stdout).toContain("source: local");
    expect(io.stdout).toContain("dataVersion: data");
    expect(io.stdout).toContain("warnings: LOCAL_DATA_OLDER_THAN_BUNDLED");
    expect(io.stderr).toBe("");
  });

  it("writes update results in JSON and invokes the update service once", async () => {
    const io = new MemoryIo();
    let updates = 0;

    const code = await runCli(
      ["data", "update", "--json"],
      io,
      services({
        updateSnapshot: async () => {
          updates += 1;
          return { fromVersion: null, toVersion: "new", changed: true };
        },
      }),
    );

    expect(code).toBe(0);
    expect(updates).toBe(1);
    expect(JSON.parse(io.stdout)).toEqual({
      schemaVersion: 1,
      ok: true,
      data: { fromVersion: null, toVersion: "new", changed: true },
    });
    expect(io.stderr).toBe("");
  });

  it("renders an unchanged update in text", async () => {
    const io = new MemoryIo();

    expect(
      await runCli(
        ["data", "update"],
        io,
        services({
          updateSnapshot: async () => ({ fromVersion: "same", toVersion: "same", changed: false }),
        }),
      ),
    ).toBe(0);
    expect(io.stdout).toContain("fromVersion: same");
    expect(io.stdout).toContain("toVersion: same");
    expect(io.stdout).toContain("changed: false");
  });

  it("maps update failures to exit 5 and one JSON error document", async () => {
    const io = new MemoryIo();

    const code = await runCli(
      ["data", "update", "--json"],
      io,
      services({
        updateSnapshot: async () => {
          throw new PalbreedError("UPDATE_FAILED", "update failed", { stage: "download-manifest" });
        },
      }),
    );

    expect(code).toBe(5);
    expect(JSON.parse(io.stdout)).toMatchObject({
      schemaVersion: 1,
      ok: false,
      error: { code: "UPDATE_FAILED", details: { stage: "download-manifest" } },
    });
    expect(io.stderr).toBe("");
  });

  it.each([
    ["data", "status", "--json", "--help"],
    ["data", "update", "--help", "--json"],
  ])("rejects data help combined with JSON: %j", async (...argv) => {
    const io = new MemoryIo();
    expect(await runCli(argv, io, services())).toBe(2);
    expect(JSON.parse(io.stdout)).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    expect(io.stdout).not.toContain("Usage:");
  });
});
