import antfu from "@antfu/eslint-config"
import eslintReact from "@eslint-react/eslint-plugin"
import reactHooks from "eslint-plugin-react-hooks"

export default antfu(
  {
    react: true,
    lessOpinionated: true,
    markdown: false,
    stylistic: {
      quotes: "double",
    },
    ignores: [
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
      "public/**",
      "packages/sdk/src/protocol/**",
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
  reactHooks.configs.flat["recommended-latest"],
  eslintReact.configs["disable-conflict-eslint-plugin-react-hooks"],
  {
    name: "newsnext/react-compiler-adoption",
    rules: {
      "react/refs": "warn",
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
          regex: "^@newsnext/(application/actions(/.*)?|source-engine/(source|definition|types)(/.*)?|sdk/source)$",
          allowTypeImports: true,
          message: "Feed execution and Action handlers belong to the daemon. Use daemon RPC and portable model/validation helpers in browser code.",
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
    name: "newsnext/react-refresh-boundaries",
    files: [
      "apps/web/src/components/card/card-back/fields.tsx",
      "apps/web/src/entrypoints/**/*.{ts,tsx}",
      "apps/web/src/pages/**/*.{ts,tsx}",
      "packages/ui/src/components/**/*.{ts,tsx}",
      "apps/landing/src/routes/**/*.{ts,tsx}",
    ],
    rules: {
      "react-refresh/only-export-components": "off",
    },
  },
)
