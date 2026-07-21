import { PalbreedError } from "../domain/errors.js";
import type { BreedingEdge, BreedingGraph } from "./graph.js";

export interface ShortestDagResult {
  generations: number;
  totalRoutes: bigint;
  distanceToTarget: ReadonlyMap<string, number>;
  outgoing: ReadonlyMap<string, readonly BreedingEdge[]>;
}

export function buildShortestDag(
  graph: BreedingGraph,
  fromId: string,
  toId: string,
): ShortestDagResult {
  if (fromId === toId) {
    return {
      generations: 0,
      totalRoutes: 1n,
      distanceToTarget: new Map([[toId, 0]]),
      outgoing: new Map(),
    };
  }

  const distanceToTarget = findDistancesToTarget(graph, toId);
  const generations = distanceToTarget.get(fromId);
  if (generations === undefined) {
    throw new PalbreedError(
      "NO_ROUTE_WITH_CONSTRAINTS",
      `No route from ${fromId} to ${toId} with the current constraints`,
      { fromId, toId },
    );
  }

  const outgoing = buildDistanceReducingOutgoing(graph, distanceToTarget);
  const routeCounts = countRoutes(distanceToTarget, outgoing, toId);

  return {
    generations,
    totalRoutes: routeCounts.get(fromId) ?? 0n,
    distanceToTarget,
    outgoing,
  };
}

function findDistancesToTarget(graph: BreedingGraph, toId: string): Map<string, number> {
  const distanceToTarget = new Map<string, number>([[toId, 0]]);
  const queue = [toId];

  for (let index = 0; index < queue.length; index += 1) {
    const childId = queue[index]!;
    const childDistance = distanceToTarget.get(childId)!;
    for (const edge of graph.incoming.get(childId) ?? []) {
      if (!distanceToTarget.has(edge.carrierId)) {
        distanceToTarget.set(edge.carrierId, childDistance + 1);
        queue.push(edge.carrierId);
      }
    }
  }

  return distanceToTarget;
}

function buildDistanceReducingOutgoing(
  graph: BreedingGraph,
  distanceToTarget: ReadonlyMap<string, number>,
): Map<string, readonly BreedingEdge[]> {
  const outgoing = new Map<string, readonly BreedingEdge[]>();

  for (const [carrierId, carrierDistance] of distanceToTarget) {
    const edges = (graph.outgoing.get(carrierId) ?? []).filter(
      (edge) => distanceToTarget.get(edge.childId) === carrierDistance - 1,
    );
    if (edges.length > 0) {
      outgoing.set(carrierId, edges);
    }
  }

  return outgoing;
}

function countRoutes(
  distanceToTarget: ReadonlyMap<string, number>,
  outgoing: ReadonlyMap<string, readonly BreedingEdge[]>,
  toId: string,
): Map<string, bigint> {
  const routeCounts = new Map<string, bigint>([[toId, 1n]]);
  const nodes = [...distanceToTarget.entries()].sort(
    ([, leftDistance], [, rightDistance]) => leftDistance - rightDistance,
  );

  for (const [carrierId] of nodes) {
    if (carrierId === toId) {
      continue;
    }
    const count = (outgoing.get(carrierId) ?? []).reduce(
      (total, edge) => total + (routeCounts.get(edge.childId) ?? 0n),
      0n,
    );
    routeCounts.set(carrierId, count);
  }

  return routeCounts;
}
