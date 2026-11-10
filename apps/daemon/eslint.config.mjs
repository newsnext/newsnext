import antfu from "@antfu/eslint-config"
import semanticNames from "../../scripts/eslint-semantic-names.mjs"

export default antfu({
  lessOpinionated: true,
  markdown: false,
  ignores: ["**/.build-*/**"],
  stylistic: {
    quotes: "double",
  },
  rules: {
    "antfu/curly": "error",
    "curly": "off",
    "style/brace-style": ["error", "1tbs"],
    "unused-imports/no-unused-vars": "warn",
    "no-console": "off",
    "antfu/no-top-level-await": "off",
  },
}, {
  name: "newsnext/daemon-runtime-boundaries",
  files: ["src/runtime/**/*.ts"],
  rules: {
    "no-restricted-imports": ["error", {
      patterns: [{
        regex: "(?:^|/)packages/|^@newsnext/daemon/(dev|build)(/|$)|(?:^|/)dev/",
        message: "Runtime bridges use public package exports and must not import development tooling.",
      }],
    }],
  },
}, semanticNames)
