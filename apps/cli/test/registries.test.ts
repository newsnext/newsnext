import { execFile } from "node:child_process"
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { expect, it } from "vitest"
import { configFor } from "../src/config.ts"
import { OFFICIAL_REGISTRY_URL, Registries, registriesRoot } from "../src/registries.ts"
import { write } from "./helpers.ts"

const execute = promisify(execFile)
async function fixture(run: (manager: Registries, root: string, repository: string, runtime: string) => Promise<void>) {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-registry-"))
  const root = join(temporary, "config")
  const repository = join(temporary, "registry")
  const config = configFor(join(root, "history.db"), "unused", { root })
  const manager = new Registries(config)
  try {
    await write(join(root, "registries.json"), { registries: {}, sources: {} })
    await write(join(repository, "sources/feed.json"), { title: "Feed", color: "slate", sources: { latest: { loader: { type: "rss", url: "https://example.com/feed" } } } })
    await run(manager, root, repository, registriesRoot(config))
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
async function git(root: string, ...args: string[]) {
  return execute("git", ["-C", root, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com" } })
}

it("preconfigures the official registry without a network request and preserves explicit removal", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-official-registry-"))
  const manager = new Registries(configFor(join(root, "history.db"), "unused", { root }))
  try {
    expect(await manager.run("list", {})).toEqual([{ name: "official", url: OFFICIAL_REGISTRY_URL }])
    await expect(readFile(join(root, "registries.json"))).rejects.toThrow()
    await manager.run("remove", { name: "official" })
    expect(await manager.run("list", {})).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("registers all Sources, copies their helpers and reconciles additions and removals", async () => {
  await fixture(async (manager, root, repository, runtime) => {
    await manager.run("add", { name: "official", url: repository })
    const alias = join(root, "../alias")
    await symlink(root, alias, "junction")
    const linked = new Registries(configFor(join(alias, "history.db"), "unused", { root: alias }))
    await linked.run("update", { name: "official" })
    expect(await readFile(join(runtime, "official/sources/feed.json"), "utf8")).toContain("Feed")
    expect(await manager.run("list", { name: "official" })).toMatchObject({ sources: [{ id: "feed", path: "sources/feed.json" }] })
    await write(join(repository, "sources/next/index.mjs"), "import { title } from './helper.mjs'; export default { title, sources: {} }")
    await write(join(repository, "sources/next/helper.mjs"), "export const title = 'Next'")
    await rm(join(repository, "sources/feed.json"))
    await manager.run("update", {})
    await expect(readFile(join(runtime, "official/sources/feed.json"))).rejects.toThrow()
    expect(await readFile(join(runtime, "official/sources/next/helper.mjs"), "utf8")).toContain("Next")
    await manager.run("remove", { name: "official" })
    expect(JSON.parse(await readFile(join(root, "registries.json"), "utf8"))).toEqual({ registries: {}, sources: {} })
  })
})

it("requires a sources directory and discovers Providers without catalog metadata", async () => {
  await fixture(async (manager, root, repository, runtime) => {
    const invalid = join(repository, "../invalid")
    await write(join(invalid, "catalog.json"), { sources: {} })
    await expect(manager.run("add", { name: "invalid", url: invalid })).rejects.toThrow("must contain a sources/ directory")
    await write(join(invalid, "sources"), "not a directory")
    await expect(manager.run("add", { name: "invalid", url: invalid })).rejects.toThrow("must contain a sources/ directory")
    await rm(join(invalid, "sources"))
    await mkdir(join(invalid, "sources"))
    expect(await manager.run("add", { name: "empty", url: invalid })).toMatchObject({ sources: [] })

    await write(join(repository, "catalog.json"), "invalid JSON, deliberately ignored")
    await write(join(repository, "outside.json"), { title: "Outside", sources: {} })
    await write(join(repository, "sources/feed.test.js"), "throw new Error('not a Provider')")
    await write(join(repository, "sources/README.md"), "Source documentation")
    await manager.run("add", { name: "official", url: repository })
    expect(await manager.run("list", { name: "official" })).toMatchObject({ sources: [{ id: "feed", path: "sources/feed.json" }] })
    const state = JSON.parse(await readFile(join(root, "registries.json"), "utf8"))
    expect(Object.keys(state.sources)).toEqual(["feed"])
    expect(await readFile(join(runtime, "official/sources/feed.json"), "utf8")).toContain("Feed")
    await expect(readFile(join(runtime, "official/sources/outside.json"))).rejects.toThrow()
  })
})

it("keeps active Sources unchanged when an update fails or managed content was edited", async () => {
  await fixture(async (manager, root, repository, runtime) => {
    await manager.run("add", { name: "official", url: repository })
    const before = await readFile(join(root, "registries.json"), "utf8")
    await rm(join(repository, "sources"), { recursive: true })
    await expect(manager.run("update", {})).rejects.toThrow("must contain a sources/ directory")
    expect(await readFile(join(root, "registries.json"), "utf8")).toBe(before)
    expect(await readFile(join(runtime, "official/sources/feed.json"), "utf8")).toContain("Feed")
    await write(join(repository, "sources/feed.json"), { title: "Feed", sources: {} })
    await write(join(runtime, "official/sources/feed.json"), "local edits")
    await expect(manager.run("update", {})).rejects.toThrow("changed locally")
    expect(await readFile(join(runtime, "official/sources/feed.json"), "utf8")).toBe("local edits")
    expect(await readFile(join(root, "registries.json"), "utf8")).toBe(before)
  })
})

it("rejects symbolic links and duplicate Provider IDs within or across registries", async () => {
  await fixture(async (manager, root, repository) => {
    await manager.run("add", { name: "first", url: repository })
    await expect(manager.run("add", { name: "second", url: repository })).rejects.toThrow("already supplied")
    await write(join(repository, "sources/feed.mjs"), "export default { title: 'Duplicate', sources: {} }")
    await expect(manager.run("update", { name: "first" })).rejects.toThrow("Duplicate Provider ID")
    await rm(join(repository, "sources/feed.mjs"))
    await write(join(root, "secret.json"), { title: "Outside", sources: {} })
    await symlink(join(root, "secret.json"), join(repository, "sources/escape.json"), "file")
    await expect(manager.run("update", { name: "first" })).rejects.toThrow("symbolic links")
    await rm(join(repository, "sources/escape.json"))
    await write(join(repository, "sources/nested/index.mjs"), "export default { title: 'Nested', sources: {} }")
    await symlink(join(root, "secret.json"), join(repository, "sources/nested/helper.json"), "file")
    await expect(manager.run("update", { name: "first" })).rejects.toThrow("symbolic links")
    expect(await readFile(join(registriesRoot(manager.config), "first/sources/feed.json"), "utf8")).toContain("Feed")
    const state = JSON.parse(await readFile(join(root, "registries.json"), "utf8"))
    expect(Object.keys(state.registries)).toEqual(["first"])
  })
})

it("groups each registry's Sources together and preserves other registries during updates and removal", async () => {
  await fixture(async (manager, root, repository, runtime) => {
    const second = join(repository, "../second")
    await cp(repository, second, { recursive: true })
    await rm(join(second, "sources/feed.json"))
    await write(join(second, "sources/other.json"), { title: "Second", sources: {} })
    await manager.run("add", { name: "first", url: repository })
    await manager.run("add", { name: "second", url: second })
    expect(await readFile(join(runtime, "first/sources/feed.json"), "utf8")).toContain("Feed")
    const untouched = await readFile(join(runtime, "second/sources/other.json"), "utf8")
    await write(join(repository, "sources/feed.json"), { title: "Updated", sources: {} })
    await manager.run("update", { name: "first" })
    expect(await readFile(join(runtime, "second/sources/other.json"), "utf8")).toBe(untouched)
    await manager.run("remove", { name: "first" })
    expect(await readFile(join(runtime, "second/sources/other.json"), "utf8")).toBe(untouched)
    const state = JSON.parse(await readFile(join(root, "registries.json"), "utf8"))
    expect(state.sources.other.path).toBe("second/sources/other.json")
    await expect(readFile(join(runtime, "first/sources/feed.json"))).rejects.toThrow()
  })
})

it("refreshes Git registries and restores missing runtime content from persisted configuration", async () => {
  await fixture(async (manager, root, repository, runtime) => {
    await git(repository, "init", "-b", "main")
    await git(repository, "add", ".")
    await git(repository, "commit", "-m", "test: initial registry")
    await manager.run("add", { name: "git", url: pathToFileURL(repository).href, ref: "main" })
    await write(join(repository, "sources/feed.json"), { title: "Updated", color: "slate", sources: {} })
    await git(repository, "add", ".")
    await git(repository, "commit", "-m", "test: update source")
    await manager.run("update", { name: "git" })
    expect(await readFile(join(runtime, "git/sources/feed.json"), "utf8")).toContain("Updated")
    expect(await readFile(join(runtime, "git/checkout/sources/feed.json"), "utf8")).toContain("Updated")
    await rm(join(root, "runtime"), { recursive: true })
    await manager.run("update", {})
    expect(await readFile(join(runtime, "git/sources/feed.json"), "utf8")).toContain("Updated")
    await rm(join(repository, "sources"), { recursive: true })
    await git(repository, "add", ".")
    await git(repository, "commit", "-m", "test: remove required sources directory")
    await expect(manager.run("update", { name: "git" })).rejects.toThrow("must contain a sources/ directory")
    expect(await readFile(join(runtime, "git/sources/feed.json"), "utf8")).toContain("Updated")
    await writeFile(join(root, "registries.json"), JSON.stringify({ registries: { git: { url: repository } }, sources: { feed: { registry: "git", path: ".", digest: "x" } } }))
    await expect(manager.run("list", {})).rejects.toThrow("Invalid registered Source path")
  })
})
