import { cp, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { createCachedDevelopmentBuild, developmentInputFingerprint } from "./build-cache"

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "newsnext-development-cache-"))
  const application = join(root, "build/NewsNext Dev.app")
  const destination = join(root, "Applications/NewsNext Dev.app")
  let inputs = { native: "a".repeat(64), runtime: "b".repeat(64) }
  let revision = 0
  const options = {
    application,
    destination,
    cache: join(root, "cache.json"),
    inputs: () => inputs,
    build: vi.fn(async () => {
      await mkdir(application, { recursive: true })
      await writeFile(join(application, "payload"), String(++revision))
    }),
    verify: vi.fn(async () => {}),
    install: vi.fn(async () => {
      await rm(destination, { recursive: true, force: true })
      await cp(application, destination, { recursive: true })
      return "installed-executable"
    }),
    log: vi.fn(),
  }
  return { root, options, create: () => createCachedDevelopmentBuild(options), setInputs: (next: typeof inputs) => inputs = next, cleanup: () => rm(root, { recursive: true, force: true }) }
}

describe("development build reuse", () => {
  it("skips building, signing and installation after restarting with unchanged inputs", async () => {
    const f = await fixture()
    try {
      const first = f.create()
      await first.install(await first.prepare())
      f.options.build.mockClear()
      f.options.install.mockClear()
      const restarted = f.create()
      await restarted.install(await restarted.prepare())
      expect(f.options.build).not.toHaveBeenCalled()
      expect(f.options.install).not.toHaveBeenCalled()
      expect(f.options.verify).toHaveBeenCalledWith(f.options.destination)
    } finally {
      await f.cleanup()
    }
  })

  it("updates only the runtime until native inputs change", async () => {
    const f = await fixture()
    try {
      const build = f.create()
      await build.prepare()
      f.setInputs({ native: "a".repeat(64), runtime: "c".repeat(64) })
      await build.prepare()
      f.setInputs({ native: "d".repeat(64), runtime: "c".repeat(64) })
      await build.prepare()
      expect(f.options.build.mock.calls).toEqual([["full"], ["runtime"], ["full"]])
    } finally {
      await f.cleanup()
    }
  })

  it("rebuilds a changed or invalid signed artifact and repairs a changed installation", async () => {
    const f = await fixture()
    try {
      const build = f.create()
      await build.install(await build.prepare())
      await writeFile(join(f.options.destination, "payload"), "changed")
      await build.install(await build.prepare())
      expect(f.options.build).toHaveBeenCalledTimes(1)
      expect(f.options.install).toHaveBeenCalledTimes(2)
      await writeFile(join(f.options.application, "payload"), "changed")
      await build.prepare()
      expect(f.options.build).toHaveBeenCalledTimes(2)
      f.options.verify.mockRejectedValueOnce(new Error("signature expired"))
      await build.prepare()
      expect(f.options.build).toHaveBeenCalledTimes(3)
    } finally {
      await f.cleanup()
    }
  })

  it("never records a failed build as reusable", async () => {
    const f = await fixture()
    try {
      const build = f.create()
      await build.prepare()
      const previous = await readFile(f.options.cache, "utf8")
      f.setInputs({ native: "d".repeat(64), runtime: "b".repeat(64) })
      f.options.build.mockRejectedValueOnce(new Error("build failure"))
      await expect(build.prepare()).rejects.toThrow("build failure")
      await expect(build.install(f.options.application)).rejects.toThrow("Prepare")
      expect(await readFile(f.options.cache, "utf8")).toBe(previous)
      await build.prepare()
      expect(f.options.build).toHaveBeenCalledTimes(3)
    } finally {
      await f.cleanup()
    }
  })
  it.each(["null", "{broken", "{\"version\":99}"])("rebuilds instead of trusting an invalid cache: %s", async (contents) => {
    const f = await fixture()
    try {
      await writeFile(f.options.cache, contents)
      await f.create().prepare()
      expect(f.options.build).toHaveBeenCalledExactlyOnceWith("full")
    } finally {
      await f.cleanup()
    }
  })
})

it("fingerprints content and membership while ignoring generated files, tests and unchanged timestamps", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-input-fingerprint-"))
  try {
    await mkdir(join(root, "src"))
    await mkdir(join(root, "runtime"))
    await writeFile(join(root, "src/main.go"), "native")
    await writeFile(join(root, "runtime/server.go"), "runtime")
    const read = (context = "toolchain") => developmentInputFingerprint(root, context, ["src", "runtime"])
    const initial = read()
    await utimes(join(root, "src/main.go"), new Date(), new Date())
    await writeFile(join(root, "src/main_test.go"), "test")
    await writeFile(join(root, "src/main.gen.go"), "generated")
    expect(read()).toEqual(initial)
    await writeFile(join(root, "runtime/server.go"), "changed")
    expect(read().native).toBe(initial.native)
    expect(read().runtime).not.toBe(initial.runtime)
    await rename(join(root, "src/main.go"), join(root, "src/renamed.go"))
    expect(read().native).not.toBe(initial.native)
    expect(read("new compiler").native).not.toBe(read().native)
    expect(read("new compiler").runtime).toBe(read().runtime)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
