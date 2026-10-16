import type { Config } from "./config.ts"
import { execFile } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises"
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path"
import process from "node:process"
import { promisify } from "node:util"
import { directories, exists, readJson, safeFile, validId } from "./files.ts"
import { record } from "./validation.ts"

const execute = promisify(execFile)
export const OFFICIAL_REGISTRY_URL = "https://github.com/newsnext/registry"
interface Registry { url: string, ref?: string, revision?: string }
interface RegisteredSource { registry: string, path: string, digest: string }
interface State { registries: Record<string, Registry>, sources: Record<string, RegisteredSource> }
interface SourceEntry { id: string, path: string }
interface Snapshot { root: string, registry: Registry, sources: SourceEntry[], stage?: string }

export function registriesRoot(config: Config): string {
  return join(config.root, "runtime", "registries")
}
export async function registrySourceRoots(config: Config): Promise<string[]> {
  const root = registriesRoot(config)
  return (await directories(root)).map(name => join(root, name, "sources"))
}
function assertId(id: string): void {
  if (!validId(id)) throw new Error(`Invalid registry or Source ID '${id}'`)
}
function isRemote(url: string): boolean {
  return /^(?:https?:\/\/|ssh:\/\/|file:\/\/|git@)/.test(url)
}

/** Serialized by the daemon, which already owns this configuration's writer lock. */
export class Registries {
  private queue: Promise<unknown> = Promise.resolve()
  readonly config: Config
  constructor(config: Config) {
    this.config = config
  }

  async close(): Promise<void> {
    await this.queue
  }

  private async state(): Promise<State> {
    const file = join(this.config.root, "registries.json")
    if (!await exists(file)) {
      return {
        registries: Object.assign(Object.create(null), { official: { url: OFFICIAL_REGISTRY_URL } }),
        sources: Object.create(null),
      }
    }
    const value = record(await readJson(file))
    const registries: Record<string, Registry> = Object.create(null)
    const sources: Record<string, RegisteredSource> = Object.create(null)
    for (const [id, raw] of Object.entries(record(value.registries))) {
      assertId(id)
      const item = record(raw)
      if (typeof item.url !== "string" || !item.url || (item.ref !== undefined && typeof item.ref !== "string")) throw new Error(`Invalid registry '${id}'`)
      registries[id] = { url: item.url, ...(typeof item.ref === "string" ? { ref: item.ref } : {}), ...(typeof item.revision === "string" ? { revision: item.revision } : {}) }
    }
    for (const [id, raw] of Object.entries(record(value.sources))) {
      assertId(id)
      const item = record(raw)
      if (typeof item.registry !== "string" || !Object.hasOwn(registries, item.registry) || typeof item.path !== "string" || typeof item.digest !== "string") throw new Error(`Invalid registered Source '${id}'`)
      const prefix = `${item.registry}/sources/${id}`
      if (![prefix, ...[".json", ".js", ".mjs"].map(extension => `${prefix}${extension}`)].includes(item.path)) throw new Error("Invalid registered Source path")
      sources[id] = { registry: item.registry, path: item.path, digest: item.digest }
    }
    return { registries, sources }
  }

  async run(operation: string, params: { name?: string, url?: string, ref?: string }): Promise<unknown> {
    const pending = this.queue.then(async () => {
      const state = await this.state()
      if (operation === "list") {
        if (params.name) {
          const snapshot = await this.current(state, params.name)
          return { name: params.name, ...snapshot.registry, sources: snapshot.sources }
        }
        return Object.entries(state.registries).map(([name, registry]) => ({ name, ...registry }))
      }
      if (this.config.readonly) throw new Error("Registry changes are disabled in read-only mode")
      if (operation === "add") return this.add(state, params.name!, params.url!, params.ref)
      if (operation === "update") return this.update(state, params.name)
      if (operation === "remove") {
        const name = params.name!
        this.registry(state, name)
        const stage = await this.stageRegistries()
        try {
          await this.removeSources(state, name, stage)
          await rm(join(stage, name), { recursive: true, force: true })
          delete state.registries[name]
          await this.commit(state, stage)
          return { removed: name }
        } finally {
          await rm(stage, { recursive: true, force: true })
        }
      }
      throw new Error(`Unknown registry operation '${operation}'`)
    })
    this.queue = pending.catch(() => {})
    return pending
  }

  private cache(name: string): string {
    return join(registriesRoot(this.config), name, "checkout")
  }

  private async stageCheckout(snapshot: Snapshot, name: string, stage: string): Promise<void> {
    if (!snapshot.stage) return
    const target = join(stage, name, "checkout")
    await mkdir(dirname(target), { recursive: true })
    await rm(target, { recursive: true, force: true })
    await rename(snapshot.root, target)
  }

  private async stage(): Promise<string> {
    const path = join(this.config.root, "runtime", `.registry-${randomUUID()}`)
    await mkdir(path, { recursive: true })
    return path
  }

  private async git(args: string[]): Promise<string> {
    const { stdout } = await execute("git", args, { timeout: 60000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, windowsHide: true })
    return stdout.trim()
  }

  private async snapshot(registry: Registry): Promise<Snapshot> {
    if (!isRemote(registry.url)) {
      if (registry.ref) throw new Error("--ref applies to Git URLs, not local directories")
      const root = await realpath(resolve(await realpath(this.config.root), registry.url))
      return { root, registry, sources: await this.sourceEntries(root) }
    }
    const stage = await this.stage()
    try {
      const root = join(stage, "checkout")
      await this.git(["clone", "--quiet", "--depth=1", ...(registry.ref ? ["--branch", registry.ref] : []), "--", registry.url, root])
      const sources = await this.sourceEntries(root)
      return { root, stage, sources, registry: { ...registry, revision: await this.git(["-C", root, "rev-parse", "HEAD"]) } }
    } catch (error) {
      await rm(stage, { recursive: true, force: true })
      throw error
    }
  }

  private async current(state: State, name: string): Promise<Snapshot> {
    const registry = this.registry(state, name)
    const root = isRemote(registry.url) ? this.cache(name) : resolve(await realpath(this.config.root), registry.url)
    if (!await exists(root)) throw new Error(`Registry '${name}' is unavailable; run registry update ${name}`)
    return { root, registry, sources: await this.sourceEntries(root) }
  }

  private async sourceEntries(root: string): Promise<SourceEntry[]> {
    const directory = join(root, "sources")
    let info
    try {
      info = await lstat(directory)
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw new Error("Registry must contain a sources/ directory")
      throw error
    }
    if (!info.isDirectory()) throw new Error("Registry must contain a sources/ directory")
    const sources = new Map<string, SourceEntry>()
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      if (entry.name.startsWith(".") || /\.(?:test|spec)\.[cm]?js$/.test(entry.name)) continue
      if (entry.isSymbolicLink()) throw new Error("Registry Sources must not contain symbolic links")
      let path = `sources/${entry.name}`
      let id = entry.name
      if (entry.isDirectory()) {
        const modules = (await readdir(join(directory, entry.name), { withFileTypes: true }))
          .filter(file => file.isFile() && ["index.js", "index.mjs"].includes(file.name))
        if (modules.length !== 1) throw new Error(`Expected one Source entry in '${path}'`)
        path += `/${modules[0]!.name}`
      } else {
        if (!entry.isFile() || ![".json", ".js", ".mjs"].includes(extname(path))) continue
        id = basename(path, extname(path))
      }
      assertId(id)
      if (sources.has(id)) throw new Error(`Duplicate Provider ID '${id}'`)
      sources.set(id, { id, path })
    }
    return [...sources.values()]
  }

  private async add(state: State, name: string, url: string, ref?: string): Promise<unknown> {
    assertId(name)
    if (Object.hasOwn(state.registries, name)) throw new Error(`Registry '${name}' already exists`)
    await mkdir(this.config.root, { recursive: true })
    if (!isRemote(url)) url = relative(await realpath(this.config.root), await realpath(resolve(url))) || "."
    const stage = await this.stageRegistries()
    let snapshot: Snapshot | undefined
    try {
      snapshot = await this.snapshot({ url, ...(ref ? { ref } : {}) })
      state.registries[name] = snapshot.registry
      await this.addSources(state, name, snapshot, stage)
      await this.stageCheckout(snapshot, name, stage)
      await this.commit(state, stage)
      return { name, ...snapshot.registry, sources: snapshot.sources }
    } finally {
      await rm(stage, { recursive: true, force: true })
      if (snapshot?.stage) await rm(snapshot.stage, { recursive: true, force: true })
    }
  }

  private async copySource(snapshot: Snapshot, resource: SourceEntry, destination: string, registry: string): Promise<Omit<RegisteredSource, "registry">> {
    const entry = await safeFile(snapshot.root, resource.path)
    const nested = ["index.js", "index.mjs"].includes(basename(entry)) && basename(dirname(entry)) === resource.id
    const source = nested ? dirname(entry) : entry
    const path = `${registry}/sources/${resource.id}${nested ? "" : extname(entry)}`
    await mkdir(dirname(join(destination, path)), { recursive: true })
    await cp(source, join(destination, path), { recursive: true, errorOnExist: true, force: false })
    return { path, digest: await this.digest(join(destination, path)) }
  }

  private async digest(root: string): Promise<string> {
    const hash = createHash("sha256")
    const visit = async (path: string): Promise<void> => {
      const info = await lstat(path)
      if (info.isSymbolicLink()) throw new Error("Registry Sources must not contain symbolic links")
      hash.update(JSON.stringify(relative(root, path).split(sep).join("/")))
      if (info.isDirectory()) {
        hash.update("directory")
        for (const name of (await readdir(path)).sort()) await visit(join(path, name))
      } else if (info.isFile()) {
        hash.update("file").update(await readFile(path))
      } else {
        throw new Error("Registry Sources must contain only files and directories")
      }
    }
    await visit(root)
    return hash.digest("hex")
  }

  private async stageRegistries(): Promise<string> {
    const stage = await this.stage()
    try {
      const root = registriesRoot(this.config)
      if (await exists(root)) await cp(root, stage, { recursive: true })
      return stage
    } catch (error) {
      await rm(stage, { recursive: true, force: true })
      throw error
    }
  }

  private async verify(item: RegisteredSource): Promise<void> {
    const path = join(registriesRoot(this.config), item.path)
    if (await exists(path) && await this.digest(path) !== item.digest) throw new Error(`Managed Source '${item.path}' was changed locally; restore it before updating or removing its registry`)
  }

  private async removeSources(state: State, registry: string, stage: string): Promise<void> {
    for (const [id, item] of Object.entries(state.sources)) {
      if (item.registry !== registry) continue
      await this.verify(item)
      await rm(join(stage, item.path), { recursive: true, force: true })
      delete state.sources[id]
    }
  }

  private async addSources(state: State, registry: string, snapshot: Snapshot, stage: string): Promise<void> {
    for (const resource of snapshot.sources) {
      const { id } = resource
      if (Object.hasOwn(state.sources, id)) throw new Error(`Source '${id}' is already supplied by registry '${state.sources[id]!.registry}'`)
      state.sources[id] = { ...await this.copySource(snapshot, resource, stage, registry), registry }
    }
  }

  private async update(state: State, name?: string): Promise<unknown> {
    const names = name ? [name] : Object.keys(state.registries)
    const stage = await this.stageRegistries()
    const snapshots: Snapshot[] = []
    try {
      for (const id of names) await this.removeSources(state, id, stage)
      for (const id of names) {
        const current = this.registry(state, id)
        const snapshot = await this.snapshot(current)
        snapshots.push(snapshot)
        await this.addSources(state, id, snapshot, stage)
        await this.stageCheckout(snapshot, id, stage)
        state.registries[id] = snapshot.registry
      }
      await this.commit(state, stage)
      return { updated: names, sources: Object.keys(state.sources) }
    } finally {
      await rm(stage, { recursive: true, force: true })
      for (const snapshot of snapshots) {
        if (snapshot.stage) await rm(snapshot.stage, { recursive: true, force: true })
      }
    }
  }

  private registry(state: State, name: string): Registry {
    assertId(name)
    if (!Object.hasOwn(state.registries, name)) throw new Error(`Unknown registry '${name}'`)
    return state.registries[name]!
  }

  private async commit(state: State, stage: string): Promise<void> {
    const target = registriesRoot(this.config)
    const backup = `${target}.${randomUUID()}.old`
    let saved = false
    let activated = false
    const metadata = join(this.config.root, `.${randomUUID()}.json`)
    try {
      await mkdir(this.config.root, { recursive: true })
      await writeFile(metadata, `${JSON.stringify(state, null, 2)}\n`)
      if (await exists(target)) {
        await rename(target, backup)
        saved = true
      }
      await rename(stage, target)
      activated = true
      await rename(metadata, join(this.config.root, "registries.json"))
    } catch (error) {
      if (activated) await rm(target, { recursive: true, force: true })
      if (saved) await rename(backup, target)
      throw error
    } finally {
      await rm(metadata, { force: true })
    }
    if (saved) await rm(backup, { recursive: true, force: true })
  }
}
