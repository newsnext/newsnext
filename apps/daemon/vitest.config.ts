import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    env: { NEWSNEXT_WEB_PORT: "0" },
    restoreMocks: true,
    expect: { requireAssertions: true },
    include: ["test/**/*.test.ts"],
  },
})
