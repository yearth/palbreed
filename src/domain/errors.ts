export type PalbreedErrorCode =
  | "INVALID_ARGUMENT"
  | "UNKNOWN_PAL_NAME"
  | "AMBIGUOUS_PAL_NAME"
  | "NO_ROUTE_WITH_CONSTRAINTS"
  | "DATA_UNAVAILABLE"
  | "DATA_INCOMPATIBLE"
  | "UPDATE_FAILED"
  | "INTERNAL_ERROR";

export class PalbreedError extends Error {
  constructor(
    public readonly code: PalbreedErrorCode,
    message: string,
    public readonly details: unknown,
  ) {
    super(message);
    this.name = "PalbreedError";
  }
}
