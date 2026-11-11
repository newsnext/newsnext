import { createLintConfig } from "../../scripts/eslint-base.mjs"

export default createLintConfig({
  ignores: ["**/.build-*/**"],
  rules: {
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
})
