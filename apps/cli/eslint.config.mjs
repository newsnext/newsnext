import antfu from "@antfu/eslint-config"

export default antfu({
  lessOpinionated: true,
  markdown: false,
  ignores: ["internal/contracts/*.gen.json"],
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
})
