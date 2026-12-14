import { readdirSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

const src = path.resolve(import.meta.dirname, "src");

// Imports are relative to src (baseUrl in tsconfig.json), e.g. "utils/job.util"
const modules = readdirSync(src).map((name) => path.parse(name).name);

export default defineConfig({
  resolve: {
    alias: modules.map((name) => ({
      find: new RegExp(`^${name}(?=/|$)`),
      replacement: path.join(src, name),
    })),
  },
  test: {
    setupFiles: ["src/__tests__/vitest.setup.ts"],
    testTimeout: 50_000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.integration.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["src/**/*.integration.test.ts"],
        },
      },
    ],
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/__tests__/**", "src/migrations/**", "src/**/*.d.ts"],
      reporter: ["text-summary", "html", "json-summary"],
    },
  },
});
