import { createLintConfig } from "../../scripts/eslint-base.mjs"

export default createLintConfig({
  ignores: ["**/.cache/**", "internal/contracts/*.gen.json"],
  rules: {
    "no-console": "off",
    "antfu/no-top-level-await": "off",
  },
})
