import { createLintConfig } from "./scripts/eslint-base.mjs"

export default createLintConfig(
  {
    react: false,
    jsx: true,
    ignores: [
      "**/.cache/**",
      "**/.wrangler/**",
      "**/.mygo/**",
      "apps/desktop/.generated/**",
      "apps/desktop/internal/control/control.gen.ts",
      "apps/web/src/lib/mygo.gen.ts",
      "apps/web/src/lib/locales.ts",
      "apps/desktop/build/**",
      "apps/desktop/artifacts/**",
      "apps/cli/internal/contracts/*.gen.json",
      "apps/extension/.wxt/**",
      "apps/landing/src/routeTree.gen.ts",
      "packages/sdk/src/schemas/compiled/*.gen.ts",
      "public/**",
    ],
  },
  {
    name: "newsnext/command-line-scripts",
    files: [
      "scripts/**/*.ts",
      "apps/desktop/scripts/**/*.ts",
      "packages/ui/scripts/**/*.ts",
    ],
    rules: {
      "no-console": "off",
    },
  },
  {
    name: "newsnext/esm-top-level-await",
    files: [
      "**/*.{test,spec}.{js,ts,tsx}",
      "scripts/**/*.ts",
    ],
    rules: {
      "antfu/no-top-level-await": "off",
    },
  },
  {
    name: "newsnext/daemon-runtime-boundaries",
    files: ["apps/daemon/src/runtime/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          regex: "(?:^|/)packages/|^@newsnext/tooling(/|$)|(?:^|/)(dev|scripts)/",
          message: "Runtime bridges use public package exports and must not import development tooling.",
        }],
      }],
    },
  },
  {
    name: "newsnext/browser-execution-boundaries",
    files: ["apps/web/src/**/*.{ts,tsx}", "apps/extension/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          regex: "^@newsnext/(application/actions(/.*)?|source-engine/(source(/.*)?|types|feed/resolver|loaders/(html|json|shared))|sdk/source)$",
          allowTypeImports: true,
          message: "Feed execution and Action handlers belong to the daemon. Use daemon RPC and portable model/validation helpers in browser code.",
        }],
      }],
    },
  },
  {
    name: "newsnext/shared-foundation-boundaries",
    files: ["packages/shared/src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          regex: "^@newsnext/|^node:|(?:^|/)apps/",
          message: "Shared foundations must stay browser-safe and independent of NewsNext domain models and runtimes.",
        }],
      }],
    },
  },
  {
    name: "newsnext/sdk-dependency-boundaries",
    files: ["packages/sdk/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          regex: "^@newsnext/(source-engine|internal-contracts|application|daemon|cli|desktop|web|extension)(/|$)|(?:^|/)apps/",
          message: "SDK modules own host contracts and must not import private application implementations.",
        }],
      }],
    },
  },
  {
    name: "newsnext/browser-data-boundaries",
    files: ["packages/sdk/src/models/**/*.ts", "packages/sdk/src/schemas/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-syntax": ["error", {
        selector: "ImportDeclaration[source.value=/^node:/]",
        message: "Browser models and schema helpers must not import Node host capabilities.",
      }],
    },
  },
)
