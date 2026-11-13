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
  }, {
    files: ["**/*.json", "**/*.jsonc", "**/*.json5"],
    rules: {
      "jsonc/object-curly-newline": ["error", { multiline: true, minProperties: 4, consistent: true }],
      "jsonc/object-property-newline": ["error", { allowAllPropertiesOnSameLine: true }],
      "jsonc/array-bracket-newline": ["error", "consistent"],
      "jsonc/array-element-newline": ["error", "consistent"],
    },
  }, ...configs, semanticNames)
}
