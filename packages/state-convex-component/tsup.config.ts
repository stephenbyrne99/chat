import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "component/convex.config": "src/component/convex.config.ts",
    "component/schema": "src/component/schema.ts",
    "component/state": "src/component/state.ts",
  },
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  external: ["convex", "convex/server", "convex/values"],
});
