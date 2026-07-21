import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("runtime package contract", () => {
  it("declares the actual Node floor and has no write-file-atomic dependency", () => {
    const packagePath = fileURLToPath(new URL("../../package.json", import.meta.url));
    const packageJson = JSON.parse(readFileSync(packagePath, "utf8")) as {
      engines?: { node?: string };
      dependencies?: Record<string, string>;
    };

    expect(packageJson.engines?.node).toBe(">=22.12.0");
    expect(packageJson.dependencies).not.toHaveProperty("write-file-atomic");
  });
});
