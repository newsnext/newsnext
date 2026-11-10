import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { desktopInputChange, desktopInputRoots, macOSDesktopInputRoots, watchDesktopInput } from "./watched-inputs"

it.each([
  "internal/server/contracts.gen.json",
  "internal/server/testdata/application.gen.json",
  "internal/server/server_test.go",
  "src/runtime/source-executor.test.ts",
  "tsconfig.tsbuildinfo",
  "dist/newsnext-server",
  ".build/debug/WidgetData",
  ".swiftpm/xcode/package.xcworkspace/contents.xcworkspacedata",
  "Tests/WidgetDataTests.swift",
  "node_modules/package/index.js",
  "internal\\contracts\\hello.gen.go",
  "coverage/report.json",
  ".generated/runtime.js",
  ".cache/build.json",
  "artifacts/server",
  "build/server",
  ".DS_Store",
  "internal/server/.DS_Store",
  "internal/server/feeds.go~",
  "internal/server/.feeds.go.swp",
  "internal/server/feeds.go.tmp",
  "debug.log",
])("ignores generated and test changes: %s", (path) => {
  expect(desktopInputChange("../daemon", path)).toBeUndefined()
})

it.each([
  ["../daemon", "internal/server/feeds.go"],
  ["../daemon", "src/runtime/source-executor.ts"],
  ["../daemon", "go.mod"],
  ["../cli", "src/main.go"],
  ["../../packages/source-engine/src", "loaders/html.ts"],
])("prepares the runtime for %s/%s", (root, path) => {
  expect(desktopInputChange(root, path)).toBe("runtime")
})

it.each([
  ["src", "main.go"],
  ["src", "locales/zh-Hans.json"],
  ["go.mod", ""],
  ["go.sum", ""],
  ["mygo.config.ts", ""],
  ["scripts", "build/prepare.ts"],
  ["src/native", "macos/webview.mm"],
  ["widgetkit", "WidgetBridge.swift"],
  ["src/native", "macos/webview.h"],
  ["src/native", "macos"],
  ["../../packages/ui/src/assets/brand", "icon.svg"],
  ["src/assets/tray.svg", ""],
])("prepares native assets for %s/%s", (root, path) => {
  expect(desktopInputChange(root, path)).toBe("full")
})

it("watches the signed macOS shell and its build inputs without duplicate source roots", () => {
  expect(macOSDesktopInputRoots).toEqual(expect.arrayContaining(["src", "go.mod", "go.sum", "mygo.config.ts", "package.json", "widgetkit", "../daemon"]))
  expect(macOSDesktopInputRoots.some(root => root.startsWith("src/"))).toBe(false)
  expect(new Set(macOSDesktopInputRoots).size).toBe(macOSDesktopInputRoots.length)
  expect(desktopInputChange("../../packages/internal-contracts/src", "environment.ts")).toBe("full")
  expect(desktopInputChange("../../packages/shared/src", "theme.ts")).toBe("full")
  expect(desktopInputChange("src", "widgets_darwin.go")).toBe("full")
  expect(desktopInputChange("widgetkit", "Tests/WidgetDataTests.swift")).toBeUndefined()
})

it.each([
  ["scripts", "verify/script-runtime.ts"],
  ["scripts", "verify"],
  ["../daemon", "dev/ipc-client.ts"],
  ["../daemon", "dev"],
  ["../cli", "dev"],
])("ignores tooling outside the packaged runtime: %s/%s", (root, path) => {
  expect(desktopInputChange(root, path)).toBeUndefined()
})

it.each([
  ["../web/public/insights", "newsnext.js"],
  ["../../skills/newsnext-sdk", "references/sdk.md"],
])("watches copied runtime resources in %s", (root, path) => {
  expect(desktopInputRoots).toContain(root)
  expect(desktopInputChange(root, path)).toBe("runtime")
})

it("ignores asset-copy directory notifications and still rebuilds for file changes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-desktop-inputs-"))
  const assets = join(directory, "daemon/assets")
  const changed = vi.fn()
  await mkdir(assets, { recursive: true })
  await writeFile(join(assets, "existing.txt"), "original")
  await mkdir(join(directory, "incoming"))
  await writeFile(join(directory, "incoming/imported.txt"), "imported")
  const watcher = watchDesktopInput(directory, "daemon", changed)
  try {
    await cp(assets, join(directory, "copied"), { recursive: true })
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(changed).not.toHaveBeenCalled()

    await writeFile(join(assets, "existing.txt"), "original")
    await mkdir(join(assets, "coverage"))
    await writeFile(join(assets, "coverage/report.json"), "generated")
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(changed).not.toHaveBeenCalled()

    for (const change of [
      () => writeFile(join(assets, "existing.txt"), "updated"),
      async () => {
        await mkdir(join(assets, "nested"))
        await writeFile(join(assets, "nested/new.txt"), "new")
      },
      () => rename(join(assets, "nested"), join(assets, "renamed")),
      () => rm(join(assets, "renamed"), { recursive: true }),
      () => rename(join(directory, "incoming"), join(assets, "imported")),
    ]) {
      changed.mockClear()
      await change()
      await vi.waitFor(() => expect(changed).toHaveBeenCalledWith("runtime"))
    }

    await new Promise(resolve => setTimeout(resolve, 500))
    changed.mockClear()
    await cp(assets, join(directory, "updated-copy"), { recursive: true })
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(changed).not.toHaveBeenCalled()
  } finally {
    watcher.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it("keeps watching a single native asset through atomic saves and recreation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-desktop-inputs-"))
  const changed = vi.fn()
  await mkdir(join(directory, "src/assets"), { recursive: true })
  await writeFile(join(directory, "src/assets/tray.svg"), "original")
  const watcher = watchDesktopInput(directory, "src/assets/tray.svg", changed)
  try {
    await new Promise(resolve => setTimeout(resolve, 100))
    await writeFile(join(directory, "src/assets/tray.svg"), "updated")
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith("full"))

    await new Promise(resolve => setTimeout(resolve, 100))
    changed.mockClear()
    await writeFile(join(directory, "src/assets/replacement.svg"), "replacement")
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(changed).not.toHaveBeenCalled()

    for (const change of [
      () => rename(join(directory, "src/assets/replacement.svg"), join(directory, "src/assets/tray.svg")),
      () => writeFile(join(directory, "src/assets/tray.svg"), "edited after replacement"),
      () => rm(join(directory, "src/assets/tray.svg")),
      () => writeFile(join(directory, "src/assets/tray.svg"), "recreated"),
    ]) {
      await new Promise(resolve => setTimeout(resolve, 100))
      changed.mockClear()
      await change()
      await vi.waitFor(() => expect(changed).toHaveBeenCalledWith("full"))
    }
  } finally {
    watcher.close()
    await rm(directory, { recursive: true, force: true })
  }
})
