// @ts-check
import eslint from "@eslint/js";
import tseslint from "@typescript-eslint/eslint-plugin";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";

export default defineConfig(
  globalIgnores(["dist", "coverage"]),
  eslint.configs.recommended,
  tseslint.configs["flat/recommended"],
  {
    languageOptions: {
      globals: {
        ...globals.es2021,
        ...globals.node,
      },
    },
    rules: {
      indent: [
        "error",
        2,
        { ignoredNodes: ["PropertyDefinition"], SwitchCase: 1 },
      ],
      "linebreak-style": ["error", "unix"],
      quotes: ["error", "double", { allowTemplateLiterals: true }],
      semi: ["error", "always"],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name=/^findAndCount(By)?$/]",
          message:
            "Use findAndCountRecords from utils/find-and-count.util. Since TypeORM 1.0, findAndCount with a select counts distinct selected columns, not records.",
        },
      ],
    },
  },
  {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
    },
  },
);
