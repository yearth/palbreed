import { buildBreedingGraph } from "../core/graph.js";
import { resolvePalName } from "../core/names.js";
import { buildShortestDag } from "../core/path-count.js";
import { findRankedRoutes } from "../core/ranked-routes.js";
import type { PathQueryResult } from "../core/ranked-routes.js";
import { PalbreedError } from "../domain/errors.js";
import type { PalSnapshot } from "../domain/model.js";

export type { PathQueryResult } from "../core/ranked-routes.js";

export interface PathQueryRequest {
  from: string;
  to: string;
  limit: number;
  prefer: string[];
  exclude: string[];
  avoidLegendary: boolean;
  excludeTags: string[];
}

export function queryPath(request: PathQueryRequest, snapshot: PalSnapshot): PathQueryResult {
  if (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > 10) {
    throw new PalbreedError("INVALID_ARGUMENT", "limit must be an integer from 1 to 10", {
      argument: "limit",
      value: request.limit,
      minimum: 1,
      maximum: 10,
    });
  }

  const from = resolvePalName(request.from, snapshot.pals);
  const to = resolvePalName(request.to, snapshot.pals);
  const preferredPartnerIds = new Set(
    request.prefer.map((name) => resolvePalName(name, snapshot.pals).id),
  );
  const excludedPartnerIds = new Set(
    request.exclude.map((name) => resolvePalName(name, snapshot.pals).id),
  );
  const excludedPartnerTags = new Set(request.excludeTags);
  const constraints = {
    excludedPartnerIds: [...excludedPartnerIds].sort(),
    excludedTags: [...excludedPartnerTags].sort(),
  };
  const graph = buildBreedingGraph(snapshot, {
    excludedPartnerIds,
    excludedPartnerTags,
  });

  try {
    const dag = buildShortestDag(graph, from.id, to.id);
    return findRankedRoutes({
      dag,
      snapshot,
      fromId: from.id,
      toId: to.id,
      preferredPartnerIds,
      avoidLegendary: request.avoidLegendary,
      limit: request.limit,
    });
  } catch (error) {
    if (error instanceof PalbreedError && error.code === "NO_ROUTE_WITH_CONSTRAINTS") {
      throw new PalbreedError(error.code, error.message, {
        fromId: from.id,
        toId: to.id,
        constraints,
      });
    }
    throw error;
  }
}
