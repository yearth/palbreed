import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { queryPath } from "../../src/application/query-path.js";
import { PalSnapshotSchema } from "../../src/data/schema.js";

const snapshotPath = fileURLToPath(new URL("../../data/bundled/snapshot.json", import.meta.url));
const snapshot = PalSnapshotSchema.parse(JSON.parse(readFileSync(snapshotPath, "utf8")));

describe("installed query performance budget", () => {
  it("answers the preloaded PinkCat to Anubis core query within the regression budget", () => {
    const startedAt = performance.now();
    const result = queryPath({
      from: "捣蛋猫",
      to: "阿努比斯",
      limit: 10,
      prefer: [],
      exclude: [],
      avoidLegendary: false,
      excludeTags: [],
    }, snapshot);
    const elapsedMs = performance.now() - startedAt;

    expect(result).toMatchObject({ generations: 3, totalRoutes: 177n, returnedRoutes: 10 });
    expect(elapsedMs).toBeLessThan(2_000);
  });
});
