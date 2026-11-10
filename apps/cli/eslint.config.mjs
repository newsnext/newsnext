import antfu from "@antfu/eslint-config"
import semanticNames from "../../scripts/eslint-semantic-names.mjs"

export default antfu({
  lessOpinionated: true,
  markdown: false,
  ignores: ["**/.build-*/**", "src/internal/contracts/*.gen.json"],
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
}, semanticNames)
