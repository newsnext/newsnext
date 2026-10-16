import { readFile } from "node:fs/promises"
import process from "node:process"
import { defineConfig } from "vitest/config"

export default defineConfig({
  plugins: [{
    name: "sql-text",
    async load(id) {
      if (id.endsWith(".sql")) return `export default ${JSON.stringify(await readFile(id, "utf8"))}`
    },
  }],
  test: {
    env: { NEWSNEXT_WEB_PORT: "0", NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --experimental-import-text`.trim() },
    restoreMocks: true,
    expect: { requireAssertions: true },
    include: ["test/**/*.test.ts"],
  },
})
