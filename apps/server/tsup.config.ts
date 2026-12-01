import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/worker.ts", "src/scripts/*.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // 共享包以源码形式打进产物，其余依赖运行时从 node_modules 加载
  noExternal: ["@lingda/shared"],
});
