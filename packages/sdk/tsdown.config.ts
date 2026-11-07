import { defineConfig } from "tsdown"

export default defineConfig({
  entry: {
    "index": "src/index.ts",
    "runtime": "src/runtime.ts",
    "fetch": "src/fetch.ts",
    "analytics": "src/analytics.ts",
    "widget": "src/widget.ts",
    "models/index": "src/models/index.ts",
    "source/index": "src/source/index.ts",
    "source/transforms": "src/source/transforms.ts",
    "schemas/index": "src/schemas/index.ts",
    "actions/index": "src/actions/index.ts",
    "actions/client": "src/actions/client.ts",
  },
  platform: "neutral",
  target: "es2023",
  dts: { eager: true },
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  deps: { neverBundle: [/^node:/, /^lru-cache(?:\/|$)/], alwaysBundle: [/^@newsnext\/(?:shared|date-parser)(?:\/|$)/] },
})
