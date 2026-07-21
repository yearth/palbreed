import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { queryPath } from "../../src/application/query-path.js";
import { buildBreedingGraph } from "../../src/core/graph.js";
import { buildShortestDag } from "../../src/core/path-count.js";
import { findRankedRoutes } from "../../src/core/ranked-routes.js";
import { PalSnapshotSchema } from "../../src/data/schema.js";

function bundledSnapshot() {
  const path = fileURLToPath(new URL("../../data/bundled/snapshot.json", import.meta.url));
  return PalSnapshotSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

describe("maintainer HAR regression", () => {
  it("keeps the approved PinkCat to Anubis shortest-route baseline", () => {
    const snapshot = bundledSnapshot();
    const result = queryPath(
      {
        from: "捣蛋猫",
        to: "阿努比斯",
        limit: 10,
        prefer: [],
        exclude: [],
        avoidLegendary: false,
        excludeTags: [],
      },
      snapshot,
    );

    expect(result.generations).toBe(3);
    expect(result.totalRoutes).toBe(177n);
    expect(result.routes).toHaveLength(10);
    expect(result.returnedRoutes).toBe(10);
    expect(result.truncated).toBe(true);

    const graph = buildBreedingGraph(snapshot, {
      excludedPartnerIds: new Set(),
      excludedPartnerTags: new Set(),
    });
    const dag = buildShortestDag(graph, "PinkCat", "Anubis");
    const complete = findRankedRoutes({
      dag,
      snapshot,
      fromId: "PinkCat",
      toId: "Anubis",
      preferredPartnerIds: new Set(),
      avoidLegendary: false,
      limit: Number(dag.totalRoutes),
    });

    expect(complete.routes).toHaveLength(177);
    expect(
      complete.routes.some(
        (route) => route.carrierPath.join("/") === "PinkCat/BlueDragon/LanternButler/Anubis",
      ),
    ).toBe(true);
  });
});
