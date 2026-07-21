import { defineConfig } from "tsup";

export default defineConfig({
  entry: { palbreed: "src/cli/index.ts" },
  format: ["esm"],
  sourcemap: true,
  clean: true,
  banner: { js: "#!/usr/bin/env node" },
});
