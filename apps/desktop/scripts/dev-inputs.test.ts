import { expect, it } from "vitest"
import { desktopInputChange } from "./dev-inputs"

it.each([
  "internal/server/contracts.gen.json",
  "internal/server/testdata/application.gen.json",
  "internal/server/server_test.go",
  "src/runtime/feed.test.ts",
  "tsconfig.tsbuildinfo",
  "dist/newsnext-server",
  "node_modules/package/index.js",
  "internal\\contracts\\hello.gen.go",
])("ignores generated and test changes: %s", (path) => {
  expect(desktopInputChange("../daemon", path)).toBeUndefined()
})

it.each([
  ["../daemon", "internal/server/feeds.go"],
  ["../daemon", "src/runtime/feed.ts"],
  ["../daemon", "go.mod"],
  ["../cli", "main.go"],
  ["../../packages/source-engine/src", "core/loaders/html.ts"],
])("prepares the runtime for %s/%s", (root, path) => {
  expect(desktopInputChange(root, path)).toBe("runtime")
})

it.each([
  ["scripts", "pre-build.ts"],
  ["src/native", "macos/webview.mm"],
  ["../../packages/ui/src/assets/brand", "icon.svg"],
  ["src/assets/tray.svg", ""],
])("prepares native assets for %s/%s", (root, path) => {
  expect(desktopInputChange(root, path)).toBe("full")
})
