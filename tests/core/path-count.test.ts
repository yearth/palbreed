import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { BreedingEdge, BreedingGraph } from "../../src/core/graph.js";
import { buildBreedingGraph } from "../../src/core/graph.js";
import { buildShortestDag } from "../../src/core/path-count.js";
import { PalSnapshotSchema } from "../../src/data/schema.js";

function edge(carrierId: string, childId: string): BreedingEdge {
  return { carrierId, childId, partners: [] };
}

function graphFromEdges(edges: readonly BreedingEdge[]): BreedingGraph {
  const outgoing = new Map<string, BreedingEdge[]>();
  const incoming = new Map<string, BreedingEdge[]>();

  for (const item of edges) {
    const carrierEdges = outgoing.get(item.carrierId) ?? [];
    carrierEdges.push(item);
    outgoing.set(item.carrierId, carrierEdges);

    const childEdges = incoming.get(item.childId) ?? [];
    childEdges.push(item);
    incoming.set(item.childId, childEdges);
  }

  return { outgoing, incoming };
}

const testGraph = graphFromEdges([
  edge("A", "B"),
  edge("A", "C"),
  edge("B", "D"),
  edge("B", "E"),
  edge("B", "A"),
  edge("C", "E"),
  edge("D", "Z"),
  edge("E", "Z"),
]);

function enumerateShortestPaths(
  graph: BreedingGraph,
  fromId: string,
  toId: string,
): { generations: number; totalRoutes: bigint } {
  let shortestGenerations = Number.POSITIVE_INFINITY;
  let totalRoutes = 0n;

  function visit(nodeId: string, generations: number, visited: Set<string>): void {
    if (nodeId === toId) {
      if (generations < shortestGenerations) {
        shortestGenerations = generations;
        totalRoutes = 1n;
      } else if (generations === shortestGenerations) {
        totalRoutes += 1n;
      }
      return;
    }

    for (const item of graph.outgoing.get(nodeId) ?? []) {
      if (visited.has(item.childId)) {
        continue;
      }
      visited.add(item.childId);
      visit(item.childId, generations + 1, visited);
      visited.delete(item.childId);
    }
  }

  visit(fromId, 0, new Set([fromId]));
  if (shortestGenerations === Number.POSITIVE_INFINITY) {
    throw new Error("no path");
  }
  return { generations: shortestGenerations, totalRoutes };
}

function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

describe("buildShortestDag", () => {
  it("keeps only shortest edges and counts the three shortest routes exactly", () => {
    const result = buildShortestDag(testGraph, "A", "Z");

    expect(result.generations).toBe(3);
    expect(result.totalRoutes).toBe(3n);
    expect(result.outgoing.get("A")?.every((item) => result.distanceToTarget.get(item.childId) === 2)).toBe(
      true,
    );
    for (const [carrierId, edges] of result.outgoing) {
      for (const item of edges) {
        expect(result.distanceToTarget.get(item.childId)).toBe(
          result.distanceToTarget.get(carrierId)! - 1,
        );
      }
    }
  });

  it("treats an identical start and target as one zero-generation route", () => {
    expect(buildShortestDag(testGraph, "Z", "Z")).toMatchObject({
      generations: 0,
      totalRoutes: 1n,
    });
  });

  it("throws a stable no-route error when the start cannot reach the target", () => {
    expect.assertions(1);
    try {
      buildShortestDag(testGraph, "X", "Z");
    } catch (error) {
      expect(error).toMatchObject({ code: "NO_ROUTE_WITH_CONSTRAINTS" });
    }
  });

  it("matches DFS enumeration across 20 fixed-seed small DAGs", () => {
    const random = createSeededRandom(0x5eed_cafe);

    for (let graphIndex = 0; graphIndex < 20; graphIndex += 1) {
      const nodeIds = Array.from({ length: 6 }, (_, index) => `N${index}`);
      const edges: BreedingEdge[] = [];

      for (let fromIndex = 0; fromIndex < nodeIds.length - 1; fromIndex += 1) {
        for (let toIndex = fromIndex + 1; toIndex < nodeIds.length; toIndex += 1) {
          if (random() < 0.45) {
            edges.push(edge(nodeIds[fromIndex]!, nodeIds[toIndex]!));
          }
        }
      }
      edges.push(edge("N0", "N1"), edge("N1", "N5"));

      const graph = graphFromEdges(edges);
      const result = buildShortestDag(graph, "N0", "N5");
      const expected = enumerateShortestPaths(graph, "N0", "N5");

      expect(result.generations, `graph ${graphIndex}`).toBe(expected.generations);
      expect(result.totalRoutes, `graph ${graphIndex}`).toBe(expected.totalRoutes);
    }
  });

  it("reproduces the approved PinkCat to Anubis HAR baseline", () => {
    const path = fileURLToPath(new URL("../../data/bundled/snapshot.json", import.meta.url));
    const snapshot = PalSnapshotSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    const graph = buildBreedingGraph(snapshot, {
      excludedPartnerIds: new Set(),
      excludedPartnerTags: new Set(),
    });

    expect(buildShortestDag(graph, "PinkCat", "Anubis")).toMatchObject({
      generations: 3,
      totalRoutes: 170n,
    });
  });
});
