import type { Server } from "node:http"
import type { InsightCatalogEntry, WorkspaceLiveCard } from "../vendor/native-protocol.ts"
import type { Catalog } from "./catalog.ts"
import type { Config } from "./config.ts"
import type { Database } from "./database/index.ts"
import type { Search } from "./database/search.ts"
import type { Json, JsonObject } from "./identity.ts"
import type { Context } from "./rpc.ts"
import type { Runtime } from "./runtime.ts"
import type { InsightExecutionResult } from "./tasks/messages.ts"
import type { Workers } from "./workers.ts"
import { Buffer } from "node:buffer"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join } from "node:path"
import { localAssetPath } from "./config.ts"
import { directories, exists, fileHash, readBounded, readJson, safeFile, validId } from "./files.ts"
import { canonicalJson, fingerprint } from "./identity.ts"
import { record, validateManifest } from "./validation.ts"
import { scopedCards } from "./workspace.ts"

interface Manifest { params: JsonObject, title: string, color: string, width: number, height: number, view?: JsonObject, custom: boolean, data: { hasScript: boolean, queries: Record<string, JsonObject> }, refresh: { intervalMs: number, staleTimeMs: number } }
export function windowMs(value: string): number {
  const matched = /^(\d+)([hd])$/.exec(value)
  if (!matched) throw new Error("Invalid history window")
  const duration = Number(matched[1]) * (matched[2] === "h" ? 3600000 : 86400000)
  if (!Number.isSafeInteger(duration)) throw new Error("History window is too large")
  return duration
}
function normalizeQuery(value: Json): JsonObject {
  const q = record(value)
  if (q.type === "file") return { type: "file", path: q.path! }
  const base = { ...q, keyword: q.keyword ?? null, deduplicateBy: q.deduplicateBy ?? null, direction: q.direction ?? "desc", limit: q.limit ?? 80, window: q.window ?? null }
  return q.type === "latest" ? { ...base, orderBy: q.orderBy ?? "publishedAt" } : { ...base, boardIds: q.boardIds ?? [], cardIds: q.cardIds ?? [], from: q.from ?? null, to: q.to ?? null, searchIn: q.searchIn ?? "title" }
}
function resolveParams(definitions: JsonObject, overrides: JsonObject): JsonObject {
  const result: JsonObject = Object.create(null)
  for (const name of Object.keys(overrides)) {
    if (!Object.hasOwn(definitions, name)) throw new Error(`Unknown Insight parameter: ${name}`)
  }
  for (const [name, raw] of Object.entries(definitions)) {
    const definition = record(raw)
    const value = Object.hasOwn(overrides, name) ? overrides[name] : definition.default
    const options = Array.isArray(definition.values) ? definition.values.map(option => record(option).value) : []
    const option = (value: Json | undefined) => value !== undefined && options.some(option => canonicalJson(option!) === canonicalJson(value))
    const valid = definition.type === "text" || definition.type === "url"
      ? typeof value === "string"
      : definition.type === "switch"
        ? typeof value === "boolean"
        : definition.type === "number"
          ? typeof value === "number" && Number.isFinite(value) && (typeof definition.min !== "number" || value >= definition.min) && (typeof definition.max !== "number" || value <= definition.max)
          : definition.type === "select" ? typeof value === "string" && option(value) : definition.type === "multiselect" ? Array.isArray(value) && value.every(value => typeof value === "string" && option(value)) : false
    if (!valid || value === undefined) throw new Error(`Invalid Insight parameter: ${name}`)
    result[name] = value
  }
  return result
}
function materialize(value: unknown): JsonObject {
  const result = record(value)
  if (!Array.isArray(result.items) || result.items.length > 500) throw new Error("Insight data must contain at most 500 items")
  return { ...result, items: result.items.map(value => ({ value })) }
}
export class Insights {
  readonly config: Config
  readonly catalog: Catalog
  readonly runtime: Runtime
  readonly database: Database
  readonly workers: Workers
  entries: InsightCatalogEntry[] = []
  url = ""
  private server?: Server
  private locations = new Map<string, string>()
  private running = new Map<string, Promise<unknown>>()
  private dependencies = new Map<string, JsonObject>()
  constructor(config: Config, catalog: Catalog, runtime: Runtime, database: Database, workers: Workers) {
    this.config = config
    this.catalog = catalog
    this.runtime = runtime
    this.database = database
    this.workers = workers
  }

  async start() {
    const server = createServer({ maxHeaderSize: 16 * 1024, requestTimeout: 10000, headersTimeout: 10000 }, (req, res) => {
      void (async () => {
        res.setHeader("Access-Control-Allow-Origin", "*")
        res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        res.setHeader("Cache-Control", "no-store")
        if (req.method === "OPTIONS") {
          res.writeHead(204).end()
          return
        }
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.writeHead(405).end()
          return
        }
        const path = decodeURIComponent((req.url ?? "").split("?")[0]!)
        let body: Buffer, type: string
        if (path === "/insights/newsnext.css" || path === "/insights/newsnext.js") {
          body = await readBounded(localAssetPath(`insights/${path.endsWith(".css") ? "newsnext.css" : "newsnext.js"}`))
          type = path.endsWith(".css") ? "text/css" : "text/javascript"
        } else {
          const match = /^\/insights\/([\w-]+)\/(.+)$/.exec(path)
          if (!match || !this.locations.has(match[1]!)) {
            res.writeHead(404).end()
            return
          }
          const file = await safeFile(this.locations.get(match[1]!)!, match[2]!)
          body = await readBounded(file)
          type = ({ ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" } as Record<string, string>)[extname(file)] ?? "application/octet-stream"
          if (type === "text/html") {
            let html = body.toString("utf8")
            if (!/href=["'](?:\/insights\/|\.\.\/)newsnext\.css["']/.test(html)) html = html.replace(/(<head\b[^>]*>)/i, "$1<link rel=\"stylesheet\" href=\"/insights/newsnext.css\">")
            body = Buffer.from(html)
          }
        }
        res.writeHead(200, { "Content-Type": `${type}${type.startsWith("text/") || type === "application/json" ? "; charset=utf-8" : ""}`, "Content-Length": body.length })
        res.end(req.method === "HEAD" ? undefined : body)
      })().catch(() => {
        if (!res.headersSent) res.writeHead(404)
        res.end()
      })
    })
    this.server = server
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", resolve)
    })
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Insight server did not bind")
    this.url = `http://127.0.0.1:${address.port}`
    await this.refresh()
  }

  async allLocations() {
    const locations = new Map<string, string>()
    for (const id of await directories(this.config.insights)) locations.set(id, join(this.config.insights, id))
    for (const root of this.catalog.pluginRoots.values()) {
      for (const id of await directories(join(root.directory, "insights"))) {
        if (!locations.has(id)) {
          locations.set(id, join(root.directory, "insights", id))
        }
      }
    }
    return new Map([...locations].sort(([a], [b]) => a.localeCompare(b)))
  }

  async manifest(directory: string, dataOnly = false): Promise<Manifest> {
    const raw = record(await readJson(await safeFile(directory, "insight.json")))
    await validateManifest("insight", dataOnly ? Object.fromEntries(["params", "data", "refresh"].filter(key => Object.hasOwn(raw, key)).map(key => [key, raw[key]])) : raw)
    const data = record(raw.data ?? {})
    const queries = record(data.queries ?? {})
    const refresh = record(raw.refresh ?? {})
    const hasScript = await exists(join(directory, "data.mjs"))
    if (hasScript) await safeFile(directory, "data.mjs")
    const view = raw.view == null ? undefined : record(raw.view)
    const custom = !view && await exists(join(directory, "index.html"))
    if (custom) await safeFile(directory, "index.html")
    if (!dataOnly && (view || custom) && !String(raw.title ?? "").trim()) throw new Error("Renderable Insight requires a title")
    if (!dataOnly && view && !validId(String(view.query))) throw new Error("Invalid Insight view query")
    if (!dataOnly && view && !hasScript && !Object.hasOwn(queries, String(view.query))) throw new Error("UI query must reference a declared data query")
    const normalized: Record<string, JsonObject> = Object.create(null)
    for (const [name, query] of Object.entries(queries)) {
      if (!validId(name)) throw new Error("Invalid Insight query name")
      normalized[name] = normalizeQuery(query)
    }
    return { params: record(raw.params ?? {}), title: String(raw.title ?? ""), color: String(raw.color ?? "slate"), width: Number(raw.width ?? 2), height: Number(raw.height ?? 2), view, custom, data: { hasScript, queries: normalized }, refresh: { intervalMs: Number(refresh.intervalMs ?? 300000), staleTimeMs: Number(refresh.staleTimeMs ?? 120000) } }
  }

  private async inputs(directory: string, manifest: Manifest, dependencies: JsonObject = {}) {
    const declared = new Set<string>()
    for (const query of Object.values(manifest.data.queries)) {
      if (query.type === "file") declared.add(await safeFile(directory, String(query.path)))
    }
    if (manifest.data.hasScript) declared.add(await safeFile(directory, "data.mjs"))
    const paths = new Set([...declared, ...Object.keys(dependencies)])
    const files = Object.fromEntries(await Promise.all([...paths].sort().map(async path => [path, await fileHash(path)])))
    return { files, declared: Object.fromEntries([...declared].map(path => [path, files[path]!])) }
  }

  private async unchanged(inputs: JsonObject) {
    const current = await Promise.all(Object.entries(inputs).map(async ([path, hash]) => await fileHash(path) === hash))
    return current.every(Boolean)
  }

  async refresh() {
    const locations = await this.allLocations()
    const entries: InsightCatalogEntry[] = []
    for (const [id, directory] of locations) {
      try {
        const manifest = await this.manifest(directory)
        if (!manifest.view && !manifest.custom) continue
        const { files } = await this.inputs(directory, manifest, this.dependencies.get(directory))
        const dataRevision = fingerprint("insight-data", [manifest.data, manifest.params, files])
        const viewRevision = manifest.custom ? fingerprint("insight-view", [...await readBounded(await safeFile(directory, "index.html"))]) : fingerprint("insight-view", manifest.view!)
        const dataFiles = [...new Set([...Object.values(manifest.data.queries).filter(q => q.type === "file").map(q => String(q.path)), ...(manifest.data.hasScript ? ["data.mjs"] : [])])].sort()
        entries.push({ id, title: manifest.title, color: manifest.color, width: manifest.width, height: manifest.height, minWidth: 2, minHeight: 1, params: manifest.params, dataRevision, dataFiles, viewRevision, hasData: Object.keys(manifest.data.queries).length > 0 || manifest.data.hasScript, refreshIntervalMs: manifest.refresh.intervalMs, ...(manifest.custom ? { url: `${this.url}/insights/${id}/index.html` } : { view: manifest.view }) })
      } catch (error) {
        this.catalog.logs.write("warn", "newsnext::insights", `Skipping Insight ${id}: ${String(error)}`)
      }
    }
    const activeDirectories = new Set(locations.values())
    for (const directory of this.dependencies.keys()) {
      if (!activeDirectories.has(directory)) this.dependencies.delete(directory)
    }
    this.locations = locations
    if (canonicalJson(entries as unknown as Json) !== canonicalJson(this.entries as unknown as Json)) {
      this.entries = entries
      this.workers.notify("insightCatalogChanged", { insights: entries })
    }
  }

  private async plan(id: string, cardIds: string[], overrides: JsonObject) {
    if (!validId(id)) throw new Error("Invalid Insight ID")
    const directory = (await this.allLocations()).get(id)
    if (!directory) throw new Error(`Unknown Insight: ${id}`)
    const manifest = await this.manifest(directory, true)
    const params = resolveParams(manifest.params, overrides)
    cardIds = [...new Set(cardIds)].sort()
    const cards = cardIds.map(id => this.workers.card(id))
    const scopes: Record<string, WorkspaceLiveCard[]> = Object.create(null)
    for (const [name, query] of Object.entries(manifest.data.queries)) {
      if (query.type !== "file") {
        const boardIds = query.boardIds as string[] | undefined
        const explicit = query.cardIds as string[] | undefined
        scopes[name] = query.type === "search" && ((boardIds?.length ?? 0) || (explicit?.length ?? 0)) ? scopedCards(this.workers.snapshot(), boardIds, explicit) : cards
      }
    }
    // File changes invalidate computation without moving the previous snapshot.
    const manifestKey = fingerprint("insight-data", [manifest.data, manifest.params])
    const scopeKey = fingerprint("insight-scope", [scopes as unknown as Json, cardIds, params])
    return { id, directory, manifest, params, cardIds, scopes, key: `${id}:${manifestKey}:${scopeKey}` }
  }

  async readSnapshot(id: string, cardIds: string[], params: JsonObject) {
    const plan = await this.plan(id, cardIds, params)
    const snapshot = (await this.database.getCache("insight-snapshot:", [plan.key], true)).entries[plan.key]
    return snapshot ? { queries: snapshot.value, errors: [], refreshedAt: snapshot.createdAt } : null
  }

  async data(id: string, cardIds: string[], params: JsonObject, context: Context = {}, validation = false) {
    const plan = await this.plan(id, cardIds, params)
    // Persist hashes beside the result so dependency checks survive daemon restarts.
    const inputsKey = `${plan.key}:inputs`
    const cache = validation ? undefined : await this.database.getCache("insight-snapshot:", [plan.key, inputsKey], true)
    const metadata = cache?.entries[inputsKey]
    const storedInputs = metadata ? record(metadata.value) : undefined
    let { files: inputs, declared: declaredInputs } = await this.inputs(plan.directory, plan.manifest, storedInputs ?? this.dependencies.get(plan.directory))
    const cached = cache?.entries[plan.key]
    if (cached && (cached.expiresAt === null || cached.expiresAt > Date.now()) && storedInputs && canonicalJson(storedInputs) === canonicalJson(inputs)) {
      this.dependencies.set(plan.directory, inputs)
      return { queries: cached.value, errors: [], refreshedAt: cached.createdAt }
    }
    const executionKey = `${plan.key}:${fingerprint("insight-inputs", inputs)}`
    if (!validation) {
      const active = this.running.get(executionKey)
      if (active) return active
    }
    const compute = async () => {
      inputs = { ...declaredInputs }
      const queries: JsonObject = Object.create(null)
      const now = Date.now()
      for (const [name, q] of Object.entries(plan.manifest.data.queries)) {
        if (q.type === "file") {
          queries[name] = materialize(await readJson(await safeFile(plan.directory, String(q.path))))
        } else {
          const search: Search = { keyword: typeof q.keyword === "string" ? q.keyword : undefined, fullText: q.searchIn === "fullText", deduplicateBy: q.type === "search" ? String(q.deduplicateBy ?? "url") : typeof q.deduplicateBy === "string" ? q.deduplicateBy : undefined, descending: q.direction !== "asc", limit: Number(q.limit), from: typeof q.window === "string" ? Math.max(0, now - windowMs(q.window)) : typeof q.from === "number" ? q.from : undefined, to: typeof q.to === "number" ? q.to : undefined }
          queries[name] = validation ? { items: [] } : await this.database.search(plan.scopes[name] ?? [], search)
        }
      }
      let output = queries
      if (plan.manifest.data.hasScript) {
        const entry = await safeFile(plan.directory, "data.mjs")
        const execution = await this.runtime.execute({ kind: "insight", entry, revision: await fileHash(entry), context: { queries, params: plan.params, cardIds: plan.cardIds, insightId: id } }, 55000, context) as InsightExecutionResult
        const result = record(execution.output)
        inputs = { ...declaredInputs, ...execution.dependencies }
        output = Object.create(null)
        for (const [name, value] of Object.entries(result)) {
          if (!validId(name)) throw new Error("Insight script returned an invalid query name")
          output[name] = value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, "items") ? materialize(value) : value
        }
      }
      if (validation) this.validateOutput(await this.manifest(plan.directory), output)
      const refreshedAt = Date.now()
      if (await this.unchanged(inputs)) {
        this.dependencies.set(plan.directory, inputs)
        if (!validation && !this.database.readonly) await this.database.putCache("insight-snapshot:", [{ key: plan.key, value: output }, { key: inputsKey, value: inputs }], 60000, refreshedAt)
      }
      return { queries: output, errors: [], refreshedAt }
    }
    const promise = compute()
    if (!validation) this.running.set(executionKey, promise)
    try {
      return await promise
    } finally {
      if (!validation && this.running.get(executionKey) === promise) this.running.delete(executionKey)
    }
  }

  validateOutput(manifest: Manifest, output: JsonObject) {
    if (!manifest.view) return
    const result = record(output[String(manifest.view.query)], "Insight view result")
    if (manifest.view.preset === "live-card" && result.items !== undefined) {
      if (!Array.isArray(result.items) || result.items.length > 500) throw new Error("LiveCard items must be an array with at most 500 entries")
      for (const item of result.items) {
        const raw = record(item)
        const value = record(raw.value ?? raw)
        if (typeof value.title !== "string" || !value.title.trim() || (value.url !== undefined && typeof value.url !== "string") || (value.publishedAt !== undefined && (typeof value.publishedAt !== "number" || !Number.isFinite(value.publishedAt)))) throw new Error("Invalid LiveCard item")
      }
    }
    if (manifest.view.preset === "word-cloud" && result.rows !== undefined) {
      if (!Array.isArray(result.rows)) throw new Error("Word cloud rows must be an array")
      for (const row of result.rows) {
        const value = record(row)
        const weight = value[String(manifest.view.value ?? "value")]
        const label = value[String(manifest.view.label ?? "label")]
        if (label == null || typeof label === "object" || typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) throw new Error("Invalid word cloud row")
      }
    }
  }

  async create(id: string, preset = "live-card", force = false) {
    if (!validId(id) || !["live-card", "data-only", "word-cloud", "custom"].includes(preset)) throw new Error("Invalid Insight ID or preset")
    const manifest: JsonObject = { title: id.split(/[-_]/).filter(Boolean).map(word => word[0]?.toUpperCase() + word.slice(1)).join(" ") || id, color: preset === "word-cloud" ? "teal" : "slate" }
    if (preset === "live-card" || preset === "data-only") {
      manifest.data = { queries: { feed: { type: "latest", limit: 30 } } }
      if (preset === "live-card") manifest.view = { preset: "live-card", query: "feed" }
    }
    if (preset === "word-cloud") manifest.view = { preset: "word-cloud", query: "observations" }
    const files: Record<string, string> = { "insight.json": `${JSON.stringify(manifest, null, 2)}\n` }
    if (preset === "word-cloud") files["data.mjs"] = await readFile(localAssetPath("insight-scaffolds/word-cloud-data.mjs"), "utf8")
    if (preset === "custom") {
      files["data.mjs"] = await readFile(localAssetPath("insight-scaffolds/custom-data.mjs"), "utf8")
      files["index.html"] = await readFile(localAssetPath("insight-scaffolds/custom-view.html"), "utf8")
    }
    const directory = join(this.config.insights, id)
    await mkdir(directory, { recursive: true })
    if (!force) {
      for (const name of Object.keys(files)) {
        if (await exists(join(directory, name))) throw new Error(`${name} already exists; use --force to overwrite`)
      }
    }
    for (const [name, content] of Object.entries(files)) await writeFile(join(directory, name), content, { flag: force ? "w" : "wx" })
    await this.refresh()
    return { id, directory, files: Object.keys(files) }
  }

  async close() {
    if (this.server) {
      this.server.closeAllConnections()
      await new Promise<void>(resolve => this.server!.close(() => resolve()))
    }
    await Promise.allSettled([...this.running.values()])
  }
}
