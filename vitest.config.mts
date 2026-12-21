import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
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
          setupFiles: ["src/__tests__/integration/setup.ts"],
          globalSetup: ["src/__tests__/integration/global-setup.ts"],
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
