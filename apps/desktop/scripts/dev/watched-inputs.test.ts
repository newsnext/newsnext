import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { desktopArtifactTasks, desktopInputRoots, isDesktopInput, watchDesktopInput } from "./watched-inputs"

it.each([
  "internal/server/contracts.gen.json",
  "internal/server/testdata/application-mutations.json",
  "internal/server/server_test.go",
  "src/runtime/source-executor.test.ts",
  "tsconfig.tsbuildinfo",
  "dist/newsnext-server",
  "dist-playground/assets/index.js",
  ".cache/build/dist-staging/prepared/assets/index.js",
  ".build/debug/WidgetData",
  ".cache/build/dist-probe/prepared/script-executor.js",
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
  "README.md",
  "docs/design.md",
])("ignores generated and test changes: %s", (path) => {
  expect(isDesktopInput("../daemon", path)).toBe(false)
})

it.each([
  ["../web", "src/lib/mygo.gen.ts"],
  ["../web", "src/lib/locales.ts"],
  ["../daemon", "internal/server/feeds.go"],
  ["../daemon", "src/runtime/source-executor.ts"],
  ["../daemon", "go.mod"],
  ["../cli", "cmd/newsnext/main.go"],
  ["../../packages/source-engine/src", "loaders/html.ts"],
])("includes runtime inputs at %s/%s", (root, path) => {
  expect(isDesktopInput(root, path)).toBe(true)
})

it.each([
  ["../../turbo.json", ""],
  ["../../scripts/check-runtime.ts", ""],
  ["scripts", "build/prepare.ts"],
  ["native", "macos/webview.mm"],
  ["native", "macos/webview.h"],
  ["native", "macos"],
  ["../../packages/ui/src/assets/brand", "icon.svg"],
  ["internal/app/assets/tray.svg", ""],
])("includes build inputs at %s/%s", (root, path) => {
  expect(isDesktopInput(root, path)).toBe(true)
})

it("leaves Go watching to MyGo and excludes the WidgetKit packaging project", () => {
  expect(desktopInputRoots).toEqual(expect.arrayContaining(["native", "reader", "../daemon", "../cli", "../../turbo.json"]))
  expect(desktopInputRoots).not.toContain("src")
  expect(desktopInputRoots).not.toContain("widgetkit")
  expect(new Set(desktopInputRoots).size).toBe(desktopInputRoots.length)
})

it.each([
  ["scripts", "verify/script-runtime.ts"],
  ["scripts", "widgetkit/build.ts"],
  ["scripts", "build/widget-library.ts"],
  ["scripts", "verify"],
  ["../daemon", "dev/ipc-client.ts"],
  ["../daemon", "dev"],
  ["../cli", "dev"],
])("ignores tooling outside the packaged runtime: %s/%s", (root, path) => {
  expect(isDesktopInput(root, path)).toBe(false)
})

it.each([
  ["../web", "public/widgets/newsnext.js"],
  ["../../skills/newsnext-sdk", "references/sdk.md"],
])("watches copied runtime resources in %s", (root, path) => {
  expect(desktopInputRoots).toContain(root)
  expect(isDesktopInput(root, path)).toBe(true)
})

it.each([
  ["../../packages/shared/src", ["index.ts"], ["@newsnext/daemon#build", "@newsnext/web#build"]],
  ["../../packages/ui/src", ["components/button.tsx"], ["@newsnext/web#build"]],
  ["native", ["macos/webview.mm"], ["@newsnext/desktop#build:native"]],
  ["reader", ["index.ts"], ["@newsnext/desktop#build:reader"]],
  ["../daemon", ["internal/server/feeds.go"], ["@newsnext/daemon#build"]],
  ["../cli", ["cmd/newsnext/main.go"], ["@newsnext/cli#build"]],
  ["../web", ["public/widgets/newsnext.js"], ["@newsnext/web#build"]],
  ["../../skills/newsnext-sdk", ["references/sdk.md"], ["@newsnext/cli#build"]],
  ["../../packages/internal-contracts/src", ["environment.ts"], ["@newsnext/daemon#build", "@newsnext/cli#build", "@newsnext/web#build"]],
  ["scripts", ["build/reader-bundle.ts"], ["@newsnext/desktop#build:reader"]],
  ["../../turbo.json", [""], ["@newsnext/desktop#artifacts"]],
])("rebuilds only the producers owning %s", (root, paths, tasks) => {
  expect(desktopArtifactTasks(root, paths)).toEqual(tasks)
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
      await vi.waitFor(() => expect(changed).toHaveBeenCalled())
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
  await mkdir(join(directory, "internal/app/assets"), { recursive: true })
  await writeFile(join(directory, "internal/app/assets/tray.svg"), "original")
  const watcher = watchDesktopInput(directory, "internal/app/assets/tray.svg", changed)
  try {
    await new Promise(resolve => setTimeout(resolve, 100))
    await writeFile(join(directory, "internal/app/assets/tray.svg"), "updated")
    await vi.waitFor(() => expect(changed).toHaveBeenCalled())

    await new Promise(resolve => setTimeout(resolve, 100))
    changed.mockClear()
    await writeFile(join(directory, "internal/app/assets/replacement.svg"), "replacement")
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(changed).not.toHaveBeenCalled()

    for (const change of [
      () => rename(join(directory, "internal/app/assets/replacement.svg"), join(directory, "internal/app/assets/tray.svg")),
      () => writeFile(join(directory, "internal/app/assets/tray.svg"), "edited after replacement"),
      () => rm(join(directory, "internal/app/assets/tray.svg")),
      () => writeFile(join(directory, "internal/app/assets/tray.svg"), "recreated"),
    ]) {
      await new Promise(resolve => setTimeout(resolve, 100))
      changed.mockClear()
      await change()
      await vi.waitFor(() => expect(changed).toHaveBeenCalled())
    }
  } finally {
    watcher.close()
    await rm(directory, { recursive: true, force: true })
  }
})
