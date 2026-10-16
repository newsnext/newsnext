import type { FSWatcher } from "chokidar"
import type { Config } from "./config.ts"
import type { Json, JsonObject } from "./identity.ts"
import type { Logs } from "./logs.ts"
import type { Context } from "./rpc.ts"
import type { Runtime } from "./runtime.ts"
import { EventEmitter, once } from "node:events"
import { mkdir, readdir } from "node:fs/promises"
import { basename, dirname, extname, join } from "node:path"
import { watch } from "chokidar"
import { directories, exists, fileHash, readJson, safeFile, validId } from "./files.ts"
import { fingerprint } from "./identity.ts"
import { registriesRoot, registrySourceRoots } from "./registries.ts"
import { record, validateManifest, validateSchema } from "./validation.ts"

export interface Provider { wire: JsonObject, entry?: string, revision: string, hashes: Map<string, string | null> }
export interface Action { name: string, description: string, inputSchema: JsonObject, outputSchema: JsonObject, kind: "command", pluginId?: string, pluginName?: string, directory: string }
interface PluginRoot { directory: string, name: string, sources: string[] }
export class Catalog extends EventEmitter {
  readonly config: Config
  readonly runtime: Runtime
  readonly logs: Logs
  readonly bundledSources?: string
  providers = new Map<string, Provider>()
  private sourceCache = new Map<string, Provider>()
  private activeSourcePaths = new Set<string>()
  private refreshing?: Promise<void>
  private timer?: NodeJS.Timeout
  private watcher?: FSWatcher
  private dependencyWatcher?: FSWatcher
  private dependencies = new Map<string, Set<string>>()
  private changedPaths = new Set<string>()
  private loadingChanges?: Set<string>
  private dirtySources = new Set<string>()
  private closed = false
  pluginRoots = new Map<string, PluginRoot>()

  constructor(config: Config, runtime: Runtime, logs: Logs, bundledSources?: string) {
    super()
    this.config = config
    this.runtime = runtime
    this.logs = logs
    this.bundledSources = bundledSources
  }

  localSources() {
    return Object.fromEntries([...this.providers].sort(([a], [b]) => a.localeCompare(b)).map(([id, provider]) => [id, provider.wire]))
  }

  async refresh(changed?: Set<string>) {
    while (this.refreshing) await this.refreshing
    if (this.closed) return
    this.refreshing = this.reload(changed).finally(() => {
      this.refreshing = undefined
    })
    return this.refreshing
  }

  private async reload(changed?: Set<string>) {
    for (const entry of this.dirtySources) this.sourceCache.delete(entry)
    this.dirtySources.clear()
    // Files shared by several Providers are read once per refresh. Watch events
    // are hints: identical content must not invalidate a module's revision.
    for (const file of changed ?? this.dependencies.keys()) {
      if (!this.dependencies.has(file)) continue
      const hash = await fileHash(file)
      for (const entry of this.dependencies.get(file)!) {
        const cached = this.sourceCache.get(entry)
        if (cached && cached.hashes.get(file) !== hash) this.sourceCache.delete(entry)
      }
    }
    const old = fingerprint("catalog", this.localSources())
    this.activeSourcePaths.clear()
    const roots = new Map<string, PluginRoot>()
    for (const id of await directories(this.config.plugins)) {
      try {
        const manifest = await readJson(join(this.config.plugins, id, "plugin.json"))
        await validateManifest("plugin", manifest)
        roots.set(id, { directory: join(this.config.plugins, id), name: String(record(manifest).name), sources: [] })
      } catch (error) {
        this.logs.write("warn", "newsnext::plugins", `Skipping plugin ${id}: ${String(error)}`)
      }
    }
    this.pluginRoots = roots
    const next = new Map<string, Provider>()
    for (const root of roots.values()) {
      const providers = await this.loadProviders(join(root.directory, "sources"))
      root.sources = [...providers.keys()]
      for (const [id, provider] of providers) {
        if (!next.has(id)) next.set(id, provider)
      }
    }
    for (const base of await registrySourceRoots(this.config)) {
      for (const [id, provider] of await this.loadProviders(base)) {
        if (!next.has(id)) next.set(id, provider)
      }
    }
    if (this.bundledSources) {
      for (const [id, provider] of await this.loadProviders(this.bundledSources)) {
        if (!next.has(id)) next.set(id, provider)
      }
    }
    for (const [id, provider] of await this.loadProviders(this.config.sources)) next.set(id, provider)
    this.providers = next
    for (const path of this.sourceCache.keys()) {
      if (!this.activeSourcePaths.has(path)) this.sourceCache.delete(path)
    }
    this.syncDependencies()
    if (fingerprint("catalog", this.localSources()) !== old) this.emit("sources", this.localSources())
    this.emit("refresh")
  }

  private async loadProviders(root: string) {
    const result = new Map<string, Provider>()
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return result
      throw error
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const id = entry.isDirectory() ? entry.name : basename(entry.name, extname(entry.name))
      if (!validId(id)) continue
      let path = join(root, entry.name)
      if (entry.isDirectory()) {
        const candidate = [join(path, "index.js"), join(path, "index.mjs")]
        if (await exists(candidate[0]!)) path = candidate[0]!
        else if (await exists(candidate[1]!)) path = candidate[1]!
        else continue
      } else if (!entry.isFile() || ![".js", ".mjs", ".json"].includes(extname(path))) {
        continue
      }
      this.activeSourcePaths.add(path)
      try {
        let cached = this.sourceCache.get(path)
        if (cached) {
          result.set(id, cached)
          continue
        }
        const changes = new Set<string>()
        this.loadingChanges = changes
        if (extname(path) === ".json") {
          // Source semantics are validated by the extension's shared Provider resolver.
          const provider = await readJson(path)
          const hash = await fileHash(path)
          cached = { wire: { kind: "declarative", provider: provider as Json }, revision: hash!, hashes: new Map([[path, hash]]) }
        } else {
          const loaded = await this.runtime.execute({ kind: "catalog", entry: path, providerId: id }, 15000) as { provider: JsonObject, dependencies: string[] }
          const files = new Set([path, ...loaded.dependencies])
          for (const file of [...files]) {
            for (let parent = dirname(file); ; parent = dirname(parent)) {
              files.add(join(parent, "package.json"))
              if (dirname(parent) === parent) break
            }
          }
          const hashes = new Map<string, string | null>()
          for (const file of files) hashes.set(file, await fileHash(file))
          const revision = fingerprint("source-module", Object.fromEntries(hashes))
          cached = { wire: { kind: "module", provider: loaded.provider, revision }, entry: path, revision, hashes }
        }
        this.sourceCache.set(path, cached)
        // A save during import may precede the final hash read. In that case the
        // descriptor and hash can describe different versions: load it again.
        if ([...changes].some(file => cached.hashes.has(file))) this.dirtySources.add(path)
        result.set(id, cached)
      } catch (error) {
        this.sourceCache.delete(path)
        this.logs.write("warn", "newsnext::sources", `Skipping Source ${id}: ${String(error)}`)
      } finally {
        this.loadingChanges = undefined
      }
    }
    return result
  }

  async action(directory: string, name: string): Promise<Action> {
    if (!validId(basename(directory))) throw new Error("Invalid Action directory name")
    const manifest = await readJson(await safeFile(directory, "action.json"))
    await validateManifest("action", manifest)
    await safeFile(directory, "index.mjs")
    const value = record(manifest)
    return { name, description: String(value.description), inputSchema: record(value.inputSchema), outputSchema: record(value.outputSchema), kind: "command", directory }
  }

  async actions(plugin = false) {
    const result: Action[] = []
    const roots = plugin ? [...this.pluginRoots].map(([id, root]) => ({ root: join(root.directory, "actions"), pluginId: id, pluginName: root.name })) : [{ root: this.config.actions, pluginId: undefined, pluginName: undefined }]
    for (const root of roots) {
      for (const name of await directories(root.root)) {
        try {
          const action = await this.action(join(root.root, name), root.pluginId ? `${root.pluginId}.${name}` : name)
          result.push({ ...action, ...(root.pluginId ? { pluginId: root.pluginId, pluginName: root.pluginName } : {}) })
        } catch (error) {
          this.logs.write("warn", "newsnext::actions", `Skipping Action ${name}: ${String(error)}`)
        }
      }
    }
    return result
  }

  async executeAction(name: string, input: JsonObject, plugin: boolean, timeoutMs: number, context: Context = {}) {
    if (plugin) {
      const parts = name.split(".")
      if (parts.length !== 2 || !parts.every(validId)) throw new Error("Action name must be '<plugin>.<action>'")
      const root = this.pluginRoots.get(parts[0]!)
      if (!root) throw new Error(`Unknown plugin ${parts[0]}`)
      return this.executeDirectory(join(root.directory, "actions", parts[1]!), input, timeoutMs, context)
    }
    if (!validId(name)) throw new Error("Invalid Action name")
    return this.executeDirectory(join(this.config.actions, name), input, timeoutMs, context)
  }

  async executeDirectory(directory: string, input: JsonObject, timeoutMs: number, context: Context = {}) {
    const action = await this.action(directory, basename(directory))
    validateSchema(action.inputSchema, input, "inputSchema")
    const entry = await safeFile(directory, "index.mjs")
    const revision = await fileHash(entry)
    const output = await this.runtime.execute({ kind: "plugin", entry, revision, input, action: action.name }, timeoutMs, context)
    validateSchema(action.outputSchema, output, "outputSchema")
    return output
  }

  async plugins() {
    const result = []
    const discoveredActions = await this.actions(true)
    for (const [id, plugin] of this.pluginRoots) {
      const actions = discoveredActions.filter(action => action.pluginId === id).map(action => action.name.slice(id.length + 1))
      const insights = await directories(join(plugin.directory, "insights"))
      result.push({ id, name: plugin.name, actions, insights, sources: plugin.sources })
    }
    return result
  }

  private syncDependencies() {
    const next = new Map<string, Set<string>>()
    for (const [entry, provider] of this.sourceCache) {
      for (const file of provider.hashes.keys()) {
        if (!next.has(file)) next.set(file, new Set())
        next.get(file)!.add(entry)
      }
    }
    // Keep known imports watched after a failed reload so fixing an external
    // dependency can recover the Source without a manual catalog reload.
    for (const [file, entries] of this.dependencies) {
      for (const entry of entries) {
        if (!this.activeSourcePaths.has(entry) || this.sourceCache.has(entry)) continue
        if (!next.has(file)) next.set(file, new Set())
        next.get(file)!.add(entry)
      }
    }
    const removed = [...this.dependencies.keys()].filter(file => !next.has(file))
    const added = [...next.keys()].filter(file => !this.dependencies.has(file))
    void this.dependencyWatcher?.unwatch(removed)
    this.dependencyWatcher?.add(added)
    this.dependencies = next
  }

  private schedule(path: string) {
    if (this.closed) return
    this.changedPaths.add(path)
    this.loadingChanges?.add(path)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const changed = this.changedPaths
      this.changedPaths = new Set()
      void this.refresh(changed).catch(error => this.logs.write("warn", "newsnext::catalog", String(error)))
    }, 150)
    this.timer.unref()
  }

  async start() {
    if (this.watcher || this.closed) return
    const roots = [this.config.sources, this.config.plugins, this.config.actions, this.config.insights, registriesRoot(this.config)]
    // Establish watches before the first files can be added to an empty setup.
    await Promise.all(roots.map(root => mkdir(root, { recursive: true })))
    this.watcher = watch([...roots, ...(this.bundledSources ? [this.bundledSources] : [])], {
      ignored: /(?:^|\/)(?:node_modules|\.git)(?:\/|$)/,
    })
    // Exact dependency paths include imports outside the configuration roots and
    // package.json files that do not exist yet. Never watch their entire trees.
    this.dependencyWatcher = watch([...this.dependencies.keys()], { ignoreInitial: true })
    for (const watcher of [this.watcher, this.dependencyWatcher]) {
      watcher.on("all", (_event, path) => this.schedule(path))
      watcher.on("error", error => this.logs.write("warn", "newsnext::catalog", String(error)))
    }
    const initialWatchers = this.dependencies.size ? [this.watcher, this.dependencyWatcher] : [this.watcher]
    await Promise.all(initialWatchers.map(watcher => once(watcher, "ready")))
    // Reconcile edits between the initial load and watcher registration.
    clearTimeout(this.timer)
    this.changedPaths.clear()
    await this.refresh()
  }

  async close() {
    this.closed = true
    clearTimeout(this.timer)
    await Promise.all([this.watcher?.close(), this.dependencyWatcher?.close()])
    if (this.refreshing) await this.refreshing
    this.removeAllListeners()
  }
}
