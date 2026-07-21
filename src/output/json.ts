import type { PathQueryResult, RankedRoute, RouteScore } from "../core/ranked-routes.js";
import { PalbreedError } from "../domain/errors.js";
import type { Gender, PalRecord, PalSnapshot, ProvenanceKind } from "../domain/model.js";

export interface SnapshotOutputContext {
  snapshot: PalSnapshot;
  source: "bundled" | "local";
  warnings?: readonly string[];
}

export interface PublicPal {
  id: string;
  names: { zhCN: string; enUS: string };
}

export interface PublicPartner extends PublicPal {
  carrierGender?: Gender;
  partnerGender?: Gender;
}

export interface SuccessOutputV1 {
  schemaVersion: 1;
  ok: true;
  gameVersion: string;
  dataVersion: string;
  provenance: ProvenanceKind[];
  dataSource: "bundled" | "local";
  from: PublicPal;
  to: PublicPal;
  shortestGenerations: number;
  totalRoutes: string;
  returnedRoutes: number;
  truncated: boolean;
  routes: Array<{
    carrierPath: string[];
    score: RouteScore;
    steps: Array<{
      carrier: PublicPal;
      child: PublicPal;
      recommendedPartner: PublicPartner;
      partnerOptions: PublicPartner[];
    }>;
  }>;
  warnings: string[];
}

export interface ErrorOutputV1 {
  schemaVersion: 1;
  ok: false;
  error: {
    code: PalbreedError["code"];
    message: string;
    details: JsonValue;
  };
}

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export function serializeSuccess(
  result: PathQueryResult,
  context: SnapshotOutputContext,
): SuccessOutputV1 {
  const palById = new Map(context.snapshot.pals.map((pal) => [pal.id, pal]));

  return {
    schemaVersion: 1,
    ok: true,
    gameVersion: context.snapshot.gameVersion,
    dataVersion: context.snapshot.dataVersion,
    provenance: context.snapshot.provenance.map(({ kind }) => kind),
    dataSource: context.source,
    from: publicPal(result.from),
    to: publicPal(result.to),
    shortestGenerations: result.generations,
    totalRoutes: result.totalRoutes.toString(10),
    returnedRoutes: result.returnedRoutes,
    truncated: result.truncated,
    routes: result.routes.map((route) => publicRoute(route, palById)),
    warnings: [...(context.warnings ?? [])],
  };
}

export function serializeError(error: PalbreedError): ErrorOutputV1 {
  return {
    schemaVersion: 1,
    ok: false,
    error: {
      code: error.code,
      message: error.message,
      details: normalizeJsonValue(error.details),
    },
  };
}

function normalizeJsonValue(value: unknown, active = new WeakSet<object>()): JsonValue {
  try {
    return normalizeJsonValueUnchecked(value, active);
  } catch {
    return null;
  }
}

function normalizeJsonValueUnchecked(value: unknown, active: WeakSet<object>): JsonValue {
  if (value === null) {
    return null;
  }

  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      return Number.isFinite(value) ? value : null;
    case "bigint":
      return value.toString(10);
    case "undefined":
    case "function":
    case "symbol":
      return null;
    case "object":
      break;
  }

  if (active.has(value)) {
    return null;
  }
  if (Array.isArray(value)) {
    active.add(value);
    try {
      return Array.from({ length: value.length }, (_, index) =>
        normalizeJsonValue(readProperty(value, index), active),
      );
    } finally {
      active.delete(value);
    }
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }

  active.add(value);
  try {
    const output: { [key: string]: JsonValue } = {};
    for (const key of Object.keys(value).sort()) {
      Object.defineProperty(output, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: normalizeJsonValue(readProperty(value, key), active),
      });
    }
    return output;
  } finally {
    active.delete(value);
  }
}

function readProperty(object: object, key: string | number): unknown {
  try {
    return Reflect.get(object, key);
  } catch {
    return undefined;
  }
}

function publicRoute(
  route: RankedRoute,
  palById: ReadonlyMap<string, PalRecord>,
): SuccessOutputV1["routes"][number] {
  return {
    carrierPath: [...route.carrierPath],
    score: { ...route.score },
    steps: route.steps.map((step) => ({
      carrier: publicPal(requirePal(step.carrierId, palById)),
      child: publicPal(requirePal(step.childId, palById)),
      recommendedPartner: publicPartner(step.recommendedPartner, palById),
      partnerOptions: step.partnerOptions.map((partner) => publicPartner(partner, palById)),
    })),
  };
}

function publicPartner(
  partner: RankedRoute["steps"][number]["recommendedPartner"],
  palById: ReadonlyMap<string, PalRecord>,
): PublicPartner {
  return {
    ...publicPal(requirePal(partner.partnerId, palById)),
    ...(partner.carrierGender === undefined ? {} : { carrierGender: partner.carrierGender }),
    ...(partner.partnerGender === undefined ? {} : { partnerGender: partner.partnerGender }),
  };
}

function publicPal(pal: PalRecord): PublicPal {
  return { id: pal.id, names: { ...pal.names } };
}

function requirePal(id: string, palById: ReadonlyMap<string, PalRecord>): PalRecord {
  const pal = palById.get(id);
  if (pal === undefined) {
    throw new PalbreedError("INTERNAL_ERROR", `Unknown Pal ID in route output: ${id}`, { id });
  }
  return pal;
}
