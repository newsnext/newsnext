import antfu from "@antfu/eslint-config"
import semanticNames from "./scripts/eslint-semantic-names.mjs"

export default antfu(
  {
    react: false,
    jsx: true,
    lessOpinionated: true,
    markdown: false,
    stylistic: {
      quotes: "double",
    },
    ignores: [
      "**/.build-*/**",
      "**/.wrangler/**",
      "**/.mygo/**",
      "apps/desktop/.generated/**",
      "apps/desktop/src/control.gen.ts",
      "apps/web/src/lib/mygo.gen.ts",
      "apps/web/src/lib/locales.ts",
      "apps/desktop/build/**",
      "apps/desktop/artifacts/**",
      "apps/cli/**",
      "apps/daemon/**",
      "apps/extension/.wxt/**",
      "apps/landing/src/routeTree.gen.ts",
      "packages/sdk/src/schemas/compiled/*.gen.ts",
      "public/**",
    ],
    rules: {
      "antfu/curly": "error",
      "curly": "off",
      "style/brace-style": ["error", "1tbs"],
      "unused-imports/no-unused-vars": "warn",
    },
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
          message: "The public SDK must remain independent of private application runtimes and protocols.",
        }],
      }],
    },
  },
  {
    name: "newsnext/portable-sdk-boundaries",
    files: ["packages/sdk/src/models/**/*.ts", "packages/sdk/src/schemas/**/*.ts", "packages/sdk/src/source/transforms.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-syntax": ["error", {
        selector: "ImportDeclaration[source.value=/^node:/]",
        message: "Portable SDK models, schemas and transforms must not import Node host capabilities.",
      }],
    },
  },

  semanticNames,
)
