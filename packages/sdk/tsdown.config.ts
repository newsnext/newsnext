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
    "schemas/index": "src/schemas/index.ts",
    "action/index": "src/action/index.ts",
    "action/client": "src/action/client.ts",
  },
  platform: "neutral",
  target: "es2023",
  dts: { eager: true },
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  deps: { neverBundle: [/^node:/], alwaysBundle: [/^@newsnext\/(?:shared|date-parser)(?:\/|$)/] },
})
