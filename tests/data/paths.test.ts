import { describe, expect, it } from "vitest";
import { resolveDataPaths } from "../../src/data/paths.js";

describe("resolveDataPaths", () => {
  it("uses the macOS Application Support directory", () => {
    expect(resolveDataPaths({ platform: "darwin", home: "/Users/test", env: {} })).toEqual({
      dataDir: "/Users/test/Library/Application Support/palbreed",
      snapshotPath: "/Users/test/Library/Application Support/palbreed/snapshot.json",
    });
  });

  it("uses LOCALAPPDATA and Windows path semantics on any host", () => {
    expect(
      resolveDataPaths({
        platform: "win32",
        home: "C:\\Users\\test",
        env: { LOCALAPPDATA: "C:\\Local" },
      }),
    ).toEqual({
      dataDir: "C:\\Local\\palbreed",
      snapshotPath: "C:\\Local\\palbreed\\snapshot.json",
    });
  });

  it("uses XDG_DATA_HOME on Linux", () => {
    expect(
      resolveDataPaths({ platform: "linux", home: "/home/test", env: { XDG_DATA_HOME: "/data" } }),
    ).toEqual({ dataDir: "/data/palbreed", snapshotPath: "/data/palbreed/snapshot.json" });
  });

  it("trims absolute environment paths before joining", () => {
    expect(
      resolveDataPaths({
        platform: "win32",
        home: "C:\\Users\\test",
        env: { LOCALAPPDATA: "  C:\\Local  " },
      }).dataDir,
    ).toBe("C:\\Local\\palbreed");
    expect(
      resolveDataPaths({
        platform: "linux",
        home: "/home/test",
        env: { XDG_DATA_HOME: "  /data  " },
      }).dataDir,
    ).toBe("/data/palbreed");
  });

  it.each(["\\root-relative", "/root-relative"]) (
    "rejects win32 root-relative LOCALAPPDATA %s",
    (localAppData) => {
      expect(
        resolveDataPaths({
          platform: "win32",
          home: "C:\\Users\\test",
          env: { LOCALAPPDATA: localAppData },
        }).dataDir,
      ).toBe("C:\\Users\\test\\AppData\\Local\\palbreed");
    },
  );

  it("accepts a win32 UNC LOCALAPPDATA path", () => {
    expect(
      resolveDataPaths({
        platform: "win32",
        home: "C:\\Users\\test",
        env: { LOCALAPPDATA: "\\\\server\\share\\Local" },
      }).dataDir,
    ).toBe("\\\\server\\share\\Local\\palbreed");
  });

  it.each([
    ["linux", { XDG_DATA_HOME: "" }, "/home/test/.local/share/palbreed"],
    ["linux", { XDG_DATA_HOME: "relative/data" }, "/home/test/.local/share/palbreed"],
    ["linux", {}, "/home/test/.local/share/palbreed"],
    ["win32", { LOCALAPPDATA: "" }, "C:\\Users\\test\\AppData\\Local\\palbreed"],
    ["win32", { LOCALAPPDATA: "relative\\data" }, "C:\\Users\\test\\AppData\\Local\\palbreed"],
    ["win32", {}, "C:\\Users\\test\\AppData\\Local\\palbreed"],
  ] as const)("falls back from missing or empty environment values on %s", (platform, env, dataDir) => {
    expect(resolveDataPaths({ platform, home: platform === "win32" ? "C:\\Users\\test" : "/home/test", env }).dataDir).toBe(dataDir);
  });
});
