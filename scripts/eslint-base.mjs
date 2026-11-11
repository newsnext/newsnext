import antfu from "@antfu/eslint-config"
import semanticNames from "./eslint-semantic-names.mjs"

export function createLintConfig(options = {}, ...configs) {
  return antfu({
    lessOpinionated: true,
    markdown: false,
    ...options,
    stylistic: { quotes: "double", ...options.stylistic },
    rules: {
      "antfu/curly": "error",
      "curly": "off",
      "style/brace-style": ["error", "1tbs"],
      "unused-imports/no-unused-vars": "warn",
      ...options.rules,
    },
  }, ...configs, semanticNames)
}
