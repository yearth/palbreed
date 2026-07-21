import { PalbreedError } from "../domain/errors.js";
import type { PalRecord } from "../domain/model.js";

export function normalizePalName(input: string): string {
  return input.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export function resolvePalName(input: string, pals: PalRecord[]): PalRecord {
  const normalizedInput = normalizePalName(input);
  if (normalizedInput === "") {
    throw new PalbreedError("UNKNOWN_PAL_NAME", `Unknown Pal name: ${input}`, {
      input,
      suggestions: [],
    });
  }

  const exactId = pals.filter((pal) => normalizePalName(pal.id) === normalizedInput);
  const exactName = pals.filter(
    (pal) =>
      normalizePalName(pal.names.zhCN) === normalizedInput ||
      normalizePalName(pal.names.enUS) === normalizedInput,
  );
  const exactAlias = pals.filter((pal) =>
    pal.aliases.some((alias) => normalizePalName(alias) === normalizedInput),
  );

  for (const matches of [exactId, exactName, exactAlias]) {
    const resolved = resolveMatches(matches, input);
    if (resolved !== undefined) {
      return resolved;
    }
  }

  const fuzzyMatches = pals.filter((pal) =>
    matchingNames(pal).some((name) => name.includes(normalizedInput)),
  );
  const resolved = resolveMatches(fuzzyMatches, input);
  if (resolved !== undefined) {
    return resolved;
  }

  throw new PalbreedError("UNKNOWN_PAL_NAME", `Unknown Pal name: ${input}`, {
    input,
    suggestions: suggestPalNames(normalizedInput, pals),
  });
}

function matchingNames(pal: PalRecord): string[] {
  return [pal.id, pal.names.zhCN, pal.names.enUS, ...pal.aliases].map(normalizePalName);
}

function suggestPalNames(
  normalizedInput: string,
  pals: PalRecord[],
): Array<{ id: string; zhCN: string; enUS: string }> {
  const inputLength = [...normalizedInput].length;
  const maximumDistance =
    inputLength <= 3
      ? 1
      : inputLength === 4
        ? 2
        : Math.min(4, Math.max(2, Math.floor(inputLength / 3)));
  const candidates = new Map<string, { pal: PalRecord; distance: number }>();

  for (const pal of pals) {
    const distance = Math.min(
      ...matchingNames(pal).map((name) => editDistance(normalizedInput, name)),
    );
    const existing = candidates.get(pal.id);
    if (distance <= maximumDistance && (existing === undefined || distance < existing.distance)) {
      candidates.set(pal.id, { pal, distance });
    }
  }

  return [...candidates.values()]
    .sort((left, right) =>
      left.distance !== right.distance
        ? left.distance - right.distance
        : left.pal.id < right.pal.id
          ? -1
          : left.pal.id > right.pal.id
            ? 1
            : 0,
    )
    .slice(0, 3)
    .map(({ pal }) => ({ id: pal.id, zhCN: pal.names.zhCN, enUS: pal.names.enUS }));
}

function editDistance(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  let previous = Array.from({ length: rightPoints.length + 1 }, (_, index) => index);

  for (let leftIndex = 0; leftIndex < leftPoints.length; leftIndex += 1) {
    const current = [leftIndex + 1];
    for (let rightIndex = 0; rightIndex < rightPoints.length; rightIndex += 1) {
      current.push(
        Math.min(
          current[rightIndex]! + 1,
          previous[rightIndex + 1]! + 1,
          previous[rightIndex]! + (leftPoints[leftIndex] === rightPoints[rightIndex] ? 0 : 1),
        ),
      );
    }
    previous = current;
  }

  return previous[rightPoints.length]!;
}

function resolveMatches(matches: PalRecord[], input: string): PalRecord | undefined {
  const uniqueMatches = new Map(matches.map((pal) => [pal.id, pal]));
  if (uniqueMatches.size === 0) {
    return undefined;
  }
  if (uniqueMatches.size === 1) {
    return uniqueMatches.values().next().value!;
  }

  throw new PalbreedError("AMBIGUOUS_PAL_NAME", `Ambiguous Pal name: ${input}`, {
    input,
    candidates: [...uniqueMatches.values()]
      .map((pal) => ({ id: pal.id, zhCN: pal.names.zhCN, enUS: pal.names.enUS }))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
  });
}
