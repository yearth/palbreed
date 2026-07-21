import { breedOutcomes } from "./breeding.js";
import type { Gender, PalSnapshot } from "../domain/model.js";

export interface BreedingGraphFilters {
  excludedPartnerIds: ReadonlySet<string>;
  excludedPartnerTags: ReadonlySet<string>;
}

export interface PartnerVariant {
  partnerId: string;
  carrierGender?: Gender;
  partnerGender?: Gender;
}

export interface BreedingEdge {
  carrierId: string;
  childId: string;
  partners: PartnerVariant[];
}

export interface BreedingGraph {
  outgoing: ReadonlyMap<string, readonly BreedingEdge[]>;
  incoming: ReadonlyMap<string, readonly BreedingEdge[]>;
}

function comparePartnerVariants(left: PartnerVariant, right: PartnerVariant): number {
  return (
    left.partnerId.localeCompare(right.partnerId) ||
    (left.carrierGender ?? "").localeCompare(right.carrierGender ?? "") ||
    (left.partnerGender ?? "").localeCompare(right.partnerGender ?? "")
  );
}

function compareEdges(left: BreedingEdge, right: BreedingEdge): number {
  return left.carrierId.localeCompare(right.carrierId) || left.childId.localeCompare(right.childId);
}

function variantKey(variant: PartnerVariant): string {
  return [variant.partnerId, variant.carrierGender ?? "", variant.partnerGender ?? ""].join("\u0000");
}

function isExcludedPartner(
  partnerId: string,
  partnerTags: readonly string[],
  filters: BreedingGraphFilters,
): boolean {
  return (
    filters.excludedPartnerIds.has(partnerId) ||
    partnerTags.some((tag) => filters.excludedPartnerTags.has(tag))
  );
}

export function buildBreedingGraph(
  snapshot: PalSnapshot,
  filters: BreedingGraphFilters,
): BreedingGraph {
  const pals = [...snapshot.pals].sort((left, right) => left.id.localeCompare(right.id));
  const outgoing = new Map<string, readonly BreedingEdge[]>();
  const incomingByChild = new Map<string, BreedingEdge[]>();

  for (const carrier of pals) {
    const variantsByChild = new Map<string, Map<string, PartnerVariant>>();

    for (const partner of pals) {
      if (isExcludedPartner(partner.id, partner.tags, filters)) {
        continue;
      }

      for (const outcome of breedOutcomes(carrier.id, partner.id, snapshot)) {
        const variants = variantsByChild.get(outcome.childId) ?? new Map<string, PartnerVariant>();
        const variant: PartnerVariant = {
          partnerId: partner.id,
          ...(outcome.carrierGender === undefined
            ? {}
            : { carrierGender: outcome.carrierGender }),
          ...(outcome.partnerGender === undefined
            ? {}
            : { partnerGender: outcome.partnerGender }),
        };
        variants.set(variantKey(variant), variant);
        variantsByChild.set(outcome.childId, variants);
      }
    }

    const edges = [...variantsByChild.entries()]
      .map(([childId, variants]): BreedingEdge => ({
        carrierId: carrier.id,
        childId,
        partners: [...variants.values()].sort(comparePartnerVariants),
      }))
      .sort(compareEdges);

    if (edges.length === 0) {
      continue;
    }

    outgoing.set(carrier.id, edges);
    for (const edge of edges) {
      const incoming = incomingByChild.get(edge.childId) ?? [];
      incoming.push(edge);
      incomingByChild.set(edge.childId, incoming);
    }
  }

  const incoming = new Map<string, readonly BreedingEdge[]>(
    [...incomingByChild.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([childId, edges]) => [childId, edges.sort(compareEdges)]),
  );

  return { outgoing, incoming };
}
