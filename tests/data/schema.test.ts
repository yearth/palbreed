import { describe, expect, it } from "vitest";
import { PalSnapshotSchema } from "../../src/data/schema.js";
import { minimalSnapshot } from "../fixtures/minimal-snapshot.js";

describe("PalSnapshotSchema", () => {
  it("accepts a versioned minimal snapshot", () => {
    expect(PalSnapshotSchema.parse(minimalSnapshot).pals).toHaveLength(3);
  });

  it("rejects duplicate pal ids", () => {
    const duplicate = {
      ...minimalSnapshot,
      pals: [minimalSnapshot.pals[0], minimalSnapshot.pals[0]],
    };

    expect(() => PalSnapshotSchema.parse(duplicate)).toThrow(/duplicate pal id/i);
  });

  it("rejects a schema version other than 1", () => {
    const unsupportedVersion = { ...minimalSnapshot, schemaVersion: 2 };

    expect(() => PalSnapshotSchema.parse(unsupportedVersion)).toThrow(/expected 1/i);
  });

  it("rejects a special combination with a missing parent", () => {
    const missingParent = {
      ...minimalSnapshot,
      specialCombinations: [
        { parentA: "missing-parent", parentB: "cattiva", child: "chikipi" },
      ],
    };

    expect(() => PalSnapshotSchema.parse(missingParent)).toThrow(
      /unknown pal reference: missing-parent/i,
    );
  });

  it("rejects a special combination with a missing child", () => {
    const missingChild = {
      ...minimalSnapshot,
      specialCombinations: [
        { parentA: "lamball", parentB: "cattiva", child: "missing-child" },
      ],
    };

    expect(() => PalSnapshotSchema.parse(missingChild)).toThrow(
      /unknown pal reference: missing-child/i,
    );
  });
});
