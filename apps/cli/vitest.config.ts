import { readFile } from "node:fs/promises"
import { defineConfig } from "vitest/config"

export default defineConfig({
  plugins: [{
    name: "sql-text",
    async load(id) {
      if (id.endsWith(".sql")) return `export default ${JSON.stringify(await readFile(id, "utf8"))}`
    },
  }],
  test: {
    // Fixtures rebuild the same daemon executable.
    fileParallelism: false,
    env: { NEWSNEXT_WEB_PORT: "0" },
    restoreMocks: true,
    expect: { requireAssertions: true },
    include: ["test/**/*.test.ts"],
  },
})
