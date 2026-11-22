import { defineConfig } from "taze"

export default defineConfig({
  exclude: [
    // Keep parser internals aligned with the versions used by Cheerio.
    "domhandler",
    "entities",
  ],
})
