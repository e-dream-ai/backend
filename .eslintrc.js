module.exports = {
  env: {
    es2021: true,
    node: true,
  },
  extends: ["eslint:recommended", "plugin:@typescript-eslint/recommended"],
  parser: "@typescript-eslint/parser",
  parserOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
  },
  plugins: ["@typescript-eslint"],
  rules: {
    indent: [
      "error",
      2,
      { ignoredNodes: ["PropertyDefinition"], SwitchCase: 1 },
    ],
    "linebreak-style": ["error", "unix"],
    quotes: ["error", "double", { allowTemplateLiterals: true }],
    semi: ["error", "always"],
    "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    "no-restricted-syntax": [
      "error",
      {
        selector: "CallExpression[callee.property.name=/^findAndCount(By)?$/]",
        message:
          "Use findAndCountRecords from utils/find-and-count.util. Since TypeORM 1.0, findAndCount with a select counts distinct selected columns, not records.",
      },
    ],
  },
  overrides: [
    {
      files: ["*.ts"],
      parserOptions: {
        projectService: true,
        tsconfigRootDir: __dirname,
      },
      rules: {
        "@typescript-eslint/no-floating-promises": "error",
      },
    },
  ],
};
