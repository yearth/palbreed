import { Command, CommanderError, InvalidArgumentError } from "commander";
import { queryPath } from "../application/query-path.js";
import type { DataStatus, LoadedSnapshot } from "../data/load.js";
import type { UpdateResult } from "../data/update.js";
import { PalbreedError } from "../domain/errors.js";
import { serializeError, serializeSuccess } from "../output/json.js";
import { renderPathText } from "../output/text.js";

export type { LoadedSnapshot } from "../data/load.js";

export interface CliIo {
  writeStdout(text: string): void;
  writeStderr(text: string): void;
}

export interface CliServices {
  loadSnapshot(): Promise<LoadedSnapshot>;
  getDataStatus(): Promise<DataStatus>;
  updateSnapshot(): Promise<UpdateResult>;
}

interface PathOptions {
  limit: number;
  prefer?: string;
  exclude?: string;
  excludeTag: string[];
  avoidLegendary: boolean;
  json: boolean;
}

export async function runCli(
  argv: readonly string[],
  io: CliIo,
  services: CliServices,
): Promise<number> {
  const jsonMode = argv.includes("--json");
  const helpOption = argv.find((argument) => argument === "--help" || argument === "-h");
  if (jsonMode && helpOption !== undefined) {
    const error = new PalbreedError(
      "INVALID_ARGUMENT",
      "--json cannot be combined with --help or -h",
      { options: ["--json", helpOption] },
    );
    io.writeStdout(`${JSON.stringify(serializeError(error))}\n`);
    return 2;
  }
  const program = createProgram(io, services);
  const effectiveArgv =
    argv.length === 0
      ? ["--help"]
      : argv.length === 1 && argv[0] === "data"
        ? ["data", "--help"]
        : [...argv];

  try {
    await program.parseAsync(effectiveArgv, { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof CommanderError && error.exitCode === 0) {
      return 0;
    }

    const publicError = normalizeError(error);
    if (jsonMode) {
      io.writeStdout(`${JSON.stringify(serializeError(publicError))}\n`);
    } else {
      io.writeStderr(`${publicError.code}: ${publicError.message}\n`);
    }

    const exitCode = exitCodeFor(publicError.code);
    if (exitCode === 1 && process.env.PALBREED_DEBUG === "1") {
      io.writeStderr(`${debugDescription(error)}\n`);
    }
    return exitCode;
  }
}

function createProgram(io: CliIo, services: CliServices): Command {
  const program = new Command()
    .name("palbreed")
    .description("Find shortest Palworld breeding paths")
    .exitOverride()
    .configureOutput({
      writeOut: (text) => io.writeStdout(text),
      writeErr: () => {},
    });

  program
    .command("path")
    .description("Find shortest breeding paths between two Pal species")
    .argument("<from>", "source Pal name or ID")
    .argument("<to>", "target Pal name or ID")
    .option("--limit <count>", "number of routes to return (1..10)", parseLimit, 1)
    .option("--prefer <names>", "comma-separated preferred auxiliary partners")
    .option("--exclude <names>", "comma-separated excluded auxiliary partners")
    .option(
      "--exclude-tag <tags>",
      "comma-separated excluded auxiliary partner tags; may be repeated",
      collectCommaSeparated,
      [],
    )
    .option("--avoid-legendary", "softly avoid legendary auxiliary partners", false)
    .option("--json", "emit JSON schema v1", false)
    .action(async (from: string, to: string, options: PathOptions) => {
      const loaded = await services.loadSnapshot();
      const result = queryPath(
        {
          from,
          to,
          limit: options.limit,
          prefer: splitCommaSeparated(options.prefer),
          exclude: splitCommaSeparated(options.exclude),
          avoidLegendary: options.avoidLegendary,
          excludeTags: options.excludeTag,
        },
        loaded.snapshot,
      );

      if (options.json) {
        io.writeStdout(`${JSON.stringify(serializeSuccess(result, loaded))}\n`);
      } else {
        io.writeStdout(`${renderPathText(result, loaded.snapshot, loaded.warnings)}\n`);
      }
    });

  const data = program.command("data").description("Inspect or update Palbreed data");

  data
    .command("status")
    .description("Show the active offline data snapshot")
    .option("--json", "emit JSON schema v1", false)
    .action(async (options: { json: boolean }) => {
      const status = await services.getDataStatus();
      if (options.json) {
        io.writeStdout(`${JSON.stringify({ schemaVersion: 1, ok: true, data: status })}\n`);
      } else {
        io.writeStdout(`${renderDataStatus(status)}\n`);
      }
    });

  data
    .command("update")
    .description("Explicitly download and install a validated data update")
    .option("--json", "emit JSON schema v1", false)
    .action(async (options: { json: boolean }) => {
      const result = await services.updateSnapshot();
      if (options.json) {
        io.writeStdout(`${JSON.stringify({ schemaVersion: 1, ok: true, data: result })}\n`);
      } else {
        io.writeStdout(`${renderUpdateResult(result)}\n`);
      }
    });

  return program;
}

function renderDataStatus(status: DataStatus): string {
  return [
    `source: ${status.source}`,
    `schemaVersion: ${status.schemaVersion}`,
    `gameVersion: ${status.gameVersion}`,
    `dataVersion: ${status.dataVersion}`,
    `generatedAt: ${status.generatedAt}`,
    `path: ${status.path}`,
    `warnings: ${status.warnings.length === 0 ? "none" : status.warnings.join(", ")}`,
  ].join("\n");
}

function renderUpdateResult(result: UpdateResult): string {
  return [
    `fromVersion: ${result.fromVersion ?? "none"}`,
    `toVersion: ${result.toVersion}`,
    `changed: ${String(result.changed)}`,
  ].join("\n");
}

function parseLimit(value: string): number {
  if (!/^(?:[1-9]|10)$/u.test(value)) {
    throw new InvalidArgumentError("limit must be an integer from 1 to 10");
  }
  return Number(value);
}

function collectCommaSeparated(value: string, previous: string[]): string[] {
  return [...previous, ...splitCommaSeparated(value)];
}

function splitCommaSeparated(value: string | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function normalizeError(error: unknown): PalbreedError {
  if (error instanceof PalbreedError) {
    return error;
  }
  if (error instanceof CommanderError) {
    return new PalbreedError("INVALID_ARGUMENT", error.message, {
      commanderCode: error.code,
    });
  }
  return new PalbreedError("INTERNAL_ERROR", "Unexpected internal error", {});
}

function exitCodeFor(code: PalbreedError["code"]): number {
  switch (code) {
    case "INVALID_ARGUMENT":
    case "UNKNOWN_PAL_NAME":
    case "AMBIGUOUS_PAL_NAME":
      return 2;
    case "NO_ROUTE_WITH_CONSTRAINTS":
      return 3;
    case "DATA_UNAVAILABLE":
    case "DATA_INCOMPATIBLE":
      return 4;
    case "UPDATE_FAILED":
      return 5;
    case "INTERNAL_ERROR":
      return 1;
  }
}

function debugDescription(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? error.message;
  }
  return String(error);
}
