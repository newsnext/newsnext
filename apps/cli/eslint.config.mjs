import { createLintConfig } from "../../scripts/eslint-base.mjs"

export default createLintConfig({
  ignores: ["**/.build-*/**", "internal/contracts/*.gen.json"],
  rules: {
    "no-console": "off",
    "antfu/no-top-level-await": "off",
  },
})
