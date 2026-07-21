import path from "node:path";

export interface DataPaths {
  dataDir: string;
  snapshotPath: string;
}

export interface ResolveDataPathsOptions {
  platform: NodeJS.Platform;
  home: string;
  env: Readonly<Record<string, string | undefined>>;
}

export function resolveDataPaths(options: ResolveDataPathsOptions): DataPaths {
  const pathImpl = options.platform === "win32" ? path.win32 : path.posix;
  let dataDir: string;

  if (options.platform === "darwin") {
    dataDir = pathImpl.join(options.home, "Library", "Application Support", "palbreed");
  } else if (options.platform === "win32") {
    const localAppData = absoluteEnvironmentPath(options.env.LOCALAPPDATA, pathImpl, true);
    dataDir = pathImpl.join(
      localAppData ?? pathImpl.join(options.home, "AppData", "Local"),
      "palbreed",
    );
  } else {
    const xdgDataHome = absoluteEnvironmentPath(options.env.XDG_DATA_HOME, pathImpl);
    dataDir = pathImpl.join(xdgDataHome ?? pathImpl.join(options.home, ".local", "share"), "palbreed");
  }

  return { dataDir, snapshotPath: pathImpl.join(dataDir, "snapshot.json") };
}

function absoluteEnvironmentPath(
  value: string | undefined,
  pathImpl: typeof path.posix,
  requireWindowsDriveOrUnc = false,
): string | undefined {
  const trimmed = value?.trim();
  const isWindowsAbsolute =
    /^[A-Za-z]:[\\/]/u.test(trimmed ?? "") ||
    /^[\\/]{2}[^\\/]+[\\/][^\\/]+/u.test(trimmed ?? "");
  return (
    trimmed === undefined ||
      trimmed === "" ||
      !pathImpl.isAbsolute(trimmed) ||
      (requireWindowsDriveOrUnc && !isWindowsAbsolute)
  )
    ? undefined
    : trimmed;
}
