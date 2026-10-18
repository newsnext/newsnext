import type { Runtime } from "../src/runtime.ts"
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { Catalog } from "../src/catalog.ts"
import { configFor } from "../src/config.ts"
import { Logs } from "../src/logs.ts"
import { eventually, write } from "./helpers.ts"

async function withCatalog(run: (catalog: Catalog, root: string, execute: ReturnType<typeof vi.fn>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "newsnext-catalog-"))
  const execute = vi.fn(async (input: { entry: string }) => ({ provider: { title: await readFile(input.entry, "utf8") }, dependencies: [join(root, "helper.mjs")] }))
  const logs = new Logs(join(root, "logs"))
  const catalog = new Catalog(configFor(join(root, "history.db"), "unused", { root }), { execute } as unknown as Runtime, logs)
  try {
    await run(catalog, root, execute)
  } finally {
    await catalog.close()
    await logs.close()
    await rm(root, { recursive: true, force: true })
  }
}

it("discovers, updates and removes Sources without polling, including atomic saves", async () => {
  await withCatalog(async (catalog, root) => {
    await catalog.refresh()
    await catalog.start()
    const entry = join(root, "sources/feed.json")
    await write(entry, { title: "First" })
    await eventually(() => catalog.providers.has("feed"))
    const first = catalog.providers.get("feed")!.revision
    await write(join(root, "sources/feed.tmp"), { title: "Second" })
    await rename(join(root, "sources/feed.tmp"), entry)
    await eventually(() => catalog.providers.get("feed")?.revision !== first)
    expect(catalog.providers.get("feed")!.wire).toEqual({ kind: "declarative", provider: { title: "Second" } })
    await rm(entry)
    await eventually(() => !catalog.providers.has("feed"))
    expect(catalog.providers.size).toBe(0)
  })
})

it("invalidates shared dependencies only when their content changes", async () => {
  await withCatalog(async (catalog, root, execute) => {
    await write(join(root, "helper.mjs"), "original")
    await write(join(root, "sources/one.mjs"), "one")
    await write(join(root, "sources/two.mjs"), "two")
    await write(join(root, "sources/other.json"), { title: "Other" })
    await catalog.refresh()
    await catalog.start()
    expect(execute).toHaveBeenCalledTimes(2)
    const one = catalog.providers.get("one")!.revision
    const other = catalog.providers.get("other")
    const refreshed = new Promise<void>(resolve => catalog.once("refresh", resolve))
    await writeFile(join(root, "helper.mjs"), "original")
    await refreshed
    expect(execute).toHaveBeenCalledTimes(2)
    await writeFile(join(root, "helper.mjs"), "changed!")
    await eventually(() => catalog.providers.get("one")?.revision !== one)
    expect(execute).toHaveBeenCalledTimes(4)
    expect(catalog.providers.get("other")).toBe(other)
    const revision = catalog.providers.get("one")!.revision
    await write(join(root, "package.json"), { type: "module" })
    await eventually(() => catalog.providers.get("one")?.revision !== revision)
    expect(execute).toHaveBeenCalledTimes(6)
  })
})

it("processes edits arriving while a refresh is in progress", async () => {
  await withCatalog(async (catalog, root, execute) => {
    const entry = join(root, "sources/one.mjs")
    await write(join(root, "helper.mjs"), "original")
    await write(entry, "initial")
    await catalog.refresh()
    await catalog.start()
    let release!: () => void
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    execute.mockImplementationOnce(async () => {
      const title = await readFile(entry, "utf8")
      entered()
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return { provider: { title }, dependencies: [join(root, "helper.mjs")] }
    })
    await writeFile(entry, "first change")
    await started
    await writeFile(entry, "second change")
    // Keep the load in progress until the watcher has queued the second edit.
    await new Promise(resolve => setTimeout(resolve, 300))
    release()
    await eventually(() => (catalog.providers.get("one")?.wire.provider as { title?: string } | undefined)?.title === "second change")
    expect(execute).toHaveBeenCalledTimes(3)
  })
})

it("recovers a failed Source when its external dependency is repaired", async () => {
  await withCatalog(async (catalog, root, execute) => {
    const helper = join(root, "helper.mjs")
    execute.mockImplementation(async (input: { entry: string }) => {
      if (await readFile(helper, "utf8") === "broken") throw new Error("Invalid dependency")
      return { provider: { title: await readFile(input.entry, "utf8") }, dependencies: [helper] }
    })
    await write(helper, "valid")
    await write(join(root, "sources/one.mjs"), "one")
    await catalog.refresh()
    await catalog.start()
    await writeFile(helper, "broken")
    await eventually(() => !catalog.providers.has("one"))
    await writeFile(helper, "repaired")
    await eventually(() => catalog.providers.has("one"))
    expect(catalog.providers.get("one")!.wire.provider).toEqual({ title: "one" })
  })
})

it("lists plugin Sources even when a local Provider overrides them", async () => {
  await withCatalog(async (catalog, root, execute) => {
    await write(join(root, "plugins/sample/plugin.json"), { name: "Sample" })
    await write(join(root, "plugins/sample/sources/one.mjs"), "plugin")
    await write(join(root, "sources/one.mjs"), "local")
    await catalog.refresh()
    expect(catalog.providers.get("one")!.wire.provider).toEqual({ title: "local" })
    expect(await catalog.plugins()).toEqual([{ id: "sample", name: "Sample", actions: [], insights: [], sources: ["one"] }])
    expect(execute).toHaveBeenCalledTimes(2)
  })
})
