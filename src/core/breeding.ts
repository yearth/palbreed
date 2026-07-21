import type { Gender, PalRecord, PalSnapshot, SpecialCombination } from "../domain/model.js";

export interface BreedingOutcome {
  childId: string;
  carrierGender?: Gender;
  partnerGender?: Gender;
}

function compareText(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

function compareOrdinaryCandidates(
  left: PalRecord,
  right: PalRecord,
  targetRank: number,
): number {
  return (
    Math.abs(left.rank - targetRank) - Math.abs(right.rank - targetRank) ||
    right.duplicatePriority - left.duplicatePriority ||
    left.dexNo - right.dexNo ||
    compareText(left.dexSuffix, right.dexSuffix) ||
    left.tableIndex - right.tableIndex ||
    compareText(left.id, right.id)
  );
}

function specialOutcome(
  combination: SpecialCombination,
  reversed: boolean,
): BreedingOutcome {
  const carrierGender = reversed
    ? combination.parentBGender
    : combination.parentAGender;
  const partnerGender = reversed
    ? combination.parentAGender
    : combination.parentBGender;

  return {
    childId: combination.child,
    ...(carrierGender === undefined ? {} : { carrierGender }),
    ...(partnerGender === undefined ? {} : { partnerGender }),
  };
}

function compareOutcomes(left: BreedingOutcome, right: BreedingOutcome): number {
  return (
    compareText(left.childId, right.childId) ||
    compareText(left.carrierGender ?? "", right.carrierGender ?? "") ||
    compareText(left.partnerGender ?? "", right.partnerGender ?? "")
  );
}

export function breedOutcomes(
  carrierId: string,
  partnerId: string,
  snapshot: PalSnapshot,
): BreedingOutcome[] {
  const carrier = snapshot.pals.find((pal) => pal.id === carrierId);
  const partner = snapshot.pals.find((pal) => pal.id === partnerId);
  if (carrier === undefined || partner === undefined) {
    return [];
  }

  const specialOutcomes = snapshot.specialCombinations.flatMap((combination) => {
    if (combination.parentA === carrierId && combination.parentB === partnerId) {
      return [specialOutcome(combination, false)];
    }
    if (combination.parentA === partnerId && combination.parentB === carrierId) {
      return [specialOutcome(combination, true)];
    }
    return [];
  });
  if (specialOutcomes.length > 0) {
    return specialOutcomes.sort(compareOutcomes);
  }

  if (carrierId === partnerId) {
    return [{ childId: carrierId }];
  }

  const targetRank = Math.floor((carrier.rank + partner.rank + 1) / 2);
  let child: PalRecord | undefined;
  for (const candidate of snapshot.pals) {
    if (
      candidate.breedChild &&
      (child === undefined || compareOrdinaryCandidates(candidate, child, targetRank) < 0)
    ) {
      child = candidate;
    }
  }

  return child === undefined ? [] : [{ childId: child.id }];
}
