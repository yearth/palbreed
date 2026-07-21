export type Gender = "male" | "female";
export type ProvenanceKind = "game-extract" | "licensed-community" | "har-fallback";

export interface PalRecord {
  id: string;
  names: { zhCN: string; enUS: string };
  aliases: string[];
  dexNo: number;
  dexSuffix: string;
  rank: number;
  duplicatePriority: number;
  tableIndex: number;
  breedChild: boolean;
  tags: string[];
  difficulty: number;
}

export interface SpecialCombination {
  parentA: string;
  parentB: string;
  child: string;
  parentAGender?: Gender;
  parentBGender?: Gender;
}

export interface DataProvenance {
  kind: ProvenanceKind;
  sourceUrl: string;
  retrievedAt: string;
  note: string;
}

export interface PalSnapshot {
  schemaVersion: 1;
  gameVersion: string;
  dataVersion: string;
  generatedAt: string;
  pals: PalRecord[];
  specialCombinations: SpecialCombination[];
  provenance: DataProvenance[];
}
