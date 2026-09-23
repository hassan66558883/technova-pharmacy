import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

/**
 * NestJS s'appuie sur les métadonnées de décorateurs (design:paramtypes) pour
 * l'injection ; esbuild ne les émet pas, swc oui. D'où le plugin.
 */
export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: "es6" },
      jsc: {
        target: "es2022",
        parser: { syntax: "typescript", decorators: true },
        transform: { decoratorMetadata: true, legacyDecorator: true },
      },
    }),
  ],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    // Les tests d'intégration partagent une base ; fichiers en séquence.
    fileParallelism: false,
    setupFiles: ["tests/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: "v8",
      include: ["src/core/**", "src/modules/**"],
      exclude: ["src/generated/**"],
      reporter: ["text", "html", "json-summary"],
    },
  },
});
