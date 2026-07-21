import { homedir } from "node:os";
import { getDataStatus, loadSnapshot } from "../data/load.js";
import { resolveDataPaths } from "../data/paths.js";
import {
  resolveUpdateManifestUrl,
  updateSnapshot as performSnapshotUpdate,
} from "../data/update.js";
import { runCli, type CliIo } from "./program.js";

const io: CliIo = {
  writeStdout(text) {
    process.stdout.write(text);
  },
  writeStderr(text) {
    process.stderr.write(text);
  },
};

const dataPaths = resolveDataPaths({
  platform: process.platform,
  home: homedir(),
  env: process.env,
});

void runCli(process.argv.slice(2), io, {
  loadSnapshot,
  async getDataStatus() {
    return getDataStatus(await loadSnapshot());
  },
  async updateSnapshot() {
    return performSnapshotUpdate({
      manifestUrl: resolveUpdateManifestUrl(),
      dataDir: dataPaths.dataDir,
      fetchImpl: fetch,
    });
  },
}).then((exitCode) => {
  process.exitCode = exitCode;
});
