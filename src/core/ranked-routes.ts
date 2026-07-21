import { PalbreedError } from "../domain/errors.js";
import type { PalRecord, PalSnapshot } from "../domain/model.js";
import type { BreedingEdge, PartnerVariant } from "./graph.js";
import type { ShortestDagResult } from "./path-count.js";
import { PriorityQueue } from "./priority-queue.js";

export interface RouteScore {
  nonPreferredPartners: number;
  genderRestrictions: number;
  legendaryPartners: number;
  difficulty: number;
}

export interface RouteStep {
  carrierId: string;
  childId: string;
  recommendedPartner: PartnerVariant;
  partnerOptions: PartnerVariant[];
}

export interface RankedRoute {
  carrierPath: string[];
  steps: RouteStep[];
  score: RouteScore;
}

export interface PathQueryResult {
  from: PalRecord;
  to: PalRecord;
  generations: number;
  totalRoutes: bigint;
  returnedRoutes: number;
  truncated: boolean;
  routes: RankedRoute[];
}

export interface FindRankedRoutesInput {
  dag: ShortestDagResult;
  snapshot: PalSnapshot;
  fromId?: string;
  toId?: string;
  preferredPartnerIds: ReadonlySet<string>;
  avoidLegendary: boolean;
  limit: number;
}

const ZERO_SCORE: RouteScore = {
  nonPreferredPartners: 0,
  genderRestrictions: 0,
  legendaryPartners: 0,
  difficulty: 0,
};

export function compareScore(left: RouteScore, right: RouteScore): number {
  return (
    left.nonPreferredPartners - right.nonPreferredPartners ||
    left.genderRestrictions - right.genderRestrictions ||
    left.legendaryPartners - right.legendaryPartners ||
    left.difficulty - right.difficulty
  );
}

export function addScore(left: RouteScore, right: RouteScore): RouteScore {
  return {
    nonPreferredPartners: left.nonPreferredPartners + right.nonPreferredPartners,
    genderRestrictions: left.genderRestrictions + right.genderRestrictions,
    legendaryPartners: left.legendaryPartners + right.legendaryPartners,
    difficulty: left.difficulty + right.difficulty,
  };
}

function compareText(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

function compareTextSequence(left: readonly string[], right: readonly string[]): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const comparison = compareText(left[index]!, right[index]!);
    if (comparison !== 0) {
      return comparison;
    }
  }
  return left.length - right.length;
}

function routeKey(route: RankedRoute): string {
  return JSON.stringify(route.carrierPath);
}

function compareRoutes(left: RankedRoute, right: RankedRoute): number {
  return (
    compareScore(left.score, right.score) ||
    compareTextSequence(left.carrierPath, right.carrierPath)
  );
}

function comparePartners(left: PartnerVariant, right: PartnerVariant): number {
  return compareTextSequence(
    [left.partnerId, left.carrierGender ?? "", left.partnerGender ?? ""],
    [right.partnerId, right.carrierGender ?? "", right.partnerGender ?? ""],
  );
}

function scorePartner(
  partner: PartnerVariant,
  palById: ReadonlyMap<string, PalRecord>,
  preferredPartnerIds: ReadonlySet<string>,
  avoidLegendary: boolean,
): RouteScore {
  const pal = palById.get(partner.partnerId);
  if (pal === undefined) {
    throw new PalbreedError("INTERNAL_ERROR", `Unknown partner ID in breeding edge: ${partner.partnerId}`, {
      partnerId: partner.partnerId,
    });
  }

  return {
    nonPreferredPartners: preferredPartnerIds.has(partner.partnerId) ? 0 : 1,
    genderRestrictions:
      partner.carrierGender === undefined && partner.partnerGender === undefined ? 0 : 1,
    legendaryPartners: avoidLegendary && pal.tags.includes("legendary") ? 1 : 0,
    difficulty: pal.difficulty,
  };
}

function recommendPartner(
  edge: BreedingEdge,
  palById: ReadonlyMap<string, PalRecord>,
  preferredPartnerIds: ReadonlySet<string>,
  avoidLegendary: boolean,
): { partner: PartnerVariant; score: RouteScore } {
  const ranked = edge.partners
    .map((partner) => ({
      partner,
      score: scorePartner(partner, palById, preferredPartnerIds, avoidLegendary),
    }))
    .sort(
      (left, right) =>
        compareScore(left.score, right.score) ||
        comparePartners(left.partner, right.partner),
    );
  const recommendation = ranked[0];
  if (recommendation === undefined) {
    throw new PalbreedError("INTERNAL_ERROR", "Breeding edge has no partner options", {
      carrierId: edge.carrierId,
      childId: edge.childId,
    });
  }
  return recommendation;
}

export function findRankedRoutes(input: FindRankedRoutesInput): PathQueryResult {
  const palById = new Map(input.snapshot.pals.map((pal) => [pal.id, pal]));
  const fromId = input.fromId ?? uniqueNodeAtDistance(input.dag, input.dag.generations, "source");
  const toId = input.toId ?? uniqueNodeAtDistance(input.dag, 0, "target");
  const from = palById.get(fromId);
  const to = palById.get(toId);
  if (from === undefined || to === undefined) {
    throw new PalbreedError("INVALID_ARGUMENT", "Route endpoints must exist in the snapshot", {
      fromId,
      toId,
    });
  }

  const suffixLimit = input.limit + 1;
  const suffixes = new Map<string, RankedRoute[]>([
    [toId, [{ carrierPath: [toId], steps: [], score: ZERO_SCORE }]],
  ]);
  const nodes = [...input.dag.distanceToTarget.entries()].sort(
    ([leftId, leftDistance], [rightId, rightDistance]) =>
      leftDistance - rightDistance || compareText(leftId, rightId),
  );

  for (const [carrierId] of nodes) {
    if (carrierId === toId) {
      continue;
    }

    const uniqueCandidates = new Map<string, RankedRoute>();
    for (const edge of input.dag.outgoing.get(carrierId) ?? []) {
      const recommendation = recommendPartner(
        edge,
        palById,
        input.preferredPartnerIds,
        input.avoidLegendary,
      );
      const step: RouteStep = {
        carrierId: edge.carrierId,
        childId: edge.childId,
        recommendedPartner: recommendation.partner,
        partnerOptions: [...edge.partners],
      };

      for (const childSuffix of suffixes.get(edge.childId) ?? []) {
        const candidate: RankedRoute = {
          carrierPath: [carrierId, ...childSuffix.carrierPath],
          steps: [step, ...childSuffix.steps],
          score: addScore(recommendation.score, childSuffix.score),
        };
        const key = routeKey(candidate);
        const previous = uniqueCandidates.get(key);
        if (previous === undefined || compareRoutes(candidate, previous) < 0) {
          uniqueCandidates.set(key, candidate);
        }
      }
    }

    const queue = new PriorityQueue(compareRoutes, suffixLimit);
    for (const candidate of uniqueCandidates.values()) {
      queue.push(candidate);
    }
    suffixes.set(carrierId, queue.toSortedArray());
  }

  const routes = (suffixes.get(fromId) ?? []).slice(0, input.limit);
  return {
    from,
    to,
    generations: input.dag.generations,
    totalRoutes: input.dag.totalRoutes,
    returnedRoutes: routes.length,
    truncated: input.dag.totalRoutes > BigInt(input.limit),
    routes,
  };
}

function uniqueNodeAtDistance(
  dag: ShortestDagResult,
  distance: number,
  endpoint: "source" | "target",
): string {
  const matches = [...dag.distanceToTarget.entries()]
    .filter(([, nodeDistance]) => nodeDistance === distance)
    .map(([nodeId]) => nodeId);
  if (matches.length !== 1) {
    throw new PalbreedError(
      "INVALID_ARGUMENT",
      `Ranked-route ${endpoint} must be provided when the DAG does not identify it uniquely`,
      { endpoint, distance, candidates: matches.sort() },
    );
  }
  return matches[0]!;
}
