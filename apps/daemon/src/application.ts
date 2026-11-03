import type { DiscoveredRssFeed } from "@newsnext/application/radar/rss"
import type { ActionListOptions } from "@newsnext/sdk"
import type { Config } from "./config.ts"
import type { HistoryRequest } from "./database/history.ts"
import type { Json, JsonObject } from "./identity.ts"
import type { Context } from "./rpc.ts"
import { Buffer } from "node:buffer"
import process from "node:process"
import { FeedLoginRequiredError } from "@newsnext/sdk/source"
import { FeedRuntimeError } from "@newsnext/source-engine/request"
import { AppService } from "./app-service.ts"
import { BrowserConnections } from "./browsers.ts"
import { Catalog } from "./catalog.ts"
import { Collection } from "./collection.ts"
import { CAPABILITIES, DAEMON_VERSION, PROTOCOL_VERSION } from "./config.ts"
import { Database } from "./database/index.ts"
import { AppError, errorInfo, invalid } from "./errors.ts"
import { Insights } from "./insights.ts"
import { createLocalFeedRunner } from "./local-source-runner.ts"
import { Logs } from "./logs.ts"
import { Runtime } from "./runtime.ts"
import { boolean, object, parse, record, shape, str, strings, uint } from "./validation.ts"

const timeout = { type: "integer", minimum: 1, maximum: 600000 }
const pageFeedsSchema = { type: "array", maxItems: 64, items: shape({ url: { type: "string", maxLength: 8192 }, title: { type: "string", maxLength: 500 }, icon: { type: "string", maxLength: 8192 } }, ["url"]) }
const historySchema = { oneOf: [
  shape({ type: { const: "datasets" }, cursor: str, limit: uint, historyScopeId: str, sourceId: str, feedId: str, feedVersion: uint }, ["type"]),
  shape({ type: { const: "observations" }, datasetId: str, cursor: uint, from: uint, to: uint, limit: uint }, ["type", "datasetId"]),
  shape({ type: { const: "get" }, datasetId: str, observedAt: uint }, ["type", "datasetId", "observedAt"]),
  shape({ type: { const: "compare" }, datasetId: str, before: uint, after: uint }, ["type", "datasetId", "before", "after"]),
] }
export class Application {
  readonly app: AppService
  readonly config: Config
  readonly database: Database
  readonly runtime: Runtime
  readonly logs: Logs
  readonly browsers: BrowserConnections
  readonly catalog: Catalog
  readonly localSources: ReturnType<typeof createLocalFeedRunner>
  readonly insights: Insights
  readonly collection: Collection
  readonly startedAt = Date.now()
  webUrl = ""
  private background = new Set<Promise<unknown>>()
  private closed = false
  private constructor(config: Config, database: Database) {
    this.config = config
    this.database = database
    this.logs = new Logs(config.logs)
    this.browsers = new BrowserConnections(config, this.logs)
    this.runtime = new Runtime((method, params, context) => this.call(method, params, context))
    this.catalog = new Catalog(config, this.runtime, this.logs)
    this.localSources = createLocalFeedRunner(this)
    this.app = new AppService(this)
    this.insights = new Insights(config, this.catalog, this.runtime, database, this.app)
    this.collection = new Collection(database, this.app, this.browsers, this.logs, (id, signal) => this.app.loadCard(id, signal, false).then(state => state.snapshot))
    this.catalog.on("refresh", () => this.track(this.insights.refresh()))
  }

  static async create(config: Config) {
    const started = performance.now()
    let previous = started
    const timings: string[] = []
    const record = (phase: string) => {
      const now = performance.now()
      timings.push(`${phase}=${(now - previous).toFixed(1)}ms`)
      previous = now
    }
    const db = await Database.open(config.database, { readonly: config.readonly, create: config.create })
    record("database")
    const application = new Application(config, db)
    try {
      await application.browsers.start()
      record("browsers")
      await application.catalog.refresh()
      record("sources")
      await application.app.start()
      record("workspace")
      await application.insights.refresh()
      record("insights")
      await application.collection.start()
      record("collection")
      await application.catalog.start()
      record("watchers")
      application.logs.write("info", "newsnext::startup", `Application ready in ${(performance.now() - started).toFixed(1)}ms: ${timings.join(", ")}`)
      return application
    } catch (error) {
      await application.close()
      throw error
    }
  }

  track(promise: Promise<unknown>) {
    this.background.add(promise)
    void promise.catch(error => this.logs.write("warn", "newsnext::daemon", String(error))).finally(() => this.background.delete(promise))
  }

  private timeout(value: number | undefined) {
    return value ?? 60000
  }

  async call(method: string, input: unknown = {}, context: Context = {}): Promise<unknown> {
    try {
      return await this.dispatch(method, input, context)
    } catch (error) {
      if (error instanceof AppError || error instanceof FeedRuntimeError || error instanceof FeedLoginRequiredError) throw error
      const code = method.startsWith("insights.") ? "INSIGHT_DATA_FAILED" : method.startsWith("plugins.") ? "PLUGIN_FAILED" : method.startsWith("localActions.") || method === "actions.runDirectory" ? "ACTION_FAILED" : method.startsWith("history.") || method.startsWith("cache.") ? this.database.readonly && /read.only/i.test(String(error)) ? "DATABASE_READ_ONLY" : "DATABASE_ERROR" : "SDK_REQUEST_FAILED"
      throw new AppError(code, errorInfo(error).message)
    }
  }

  private async dispatch(method: string, input: unknown = {}, context: Context = {}): Promise<unknown> {
    context.signal?.throwIfAborted()
    if (this.closed) throw new AppError("DAEMON_STOPPING", "Daemon is stopping")
    if (method.startsWith("app.")) return this.app.call(method, record(input), context.signal)
    switch (method) {
      case "browser.badge": {
        this.browsers.require(context)
        const params = parse<{ tabId: number, url: string, title?: string, pageFeeds: DiscoveredRssFeed[] }>(method, shape({ tabId: uint, url: str, title: str, pageFeeds: pageFeedsSchema }, ["tabId", "url", "pageFeeds"]), input)
        return this.app.radarCount(params)
      }
      case "browser.openRadar": {
        const client = this.browsers.require(context)
        const params = parse<{ tabId: number, url: string, title?: string }>(method, shape({ tabId: uint, url: str, title: str }, ["tabId", "url"]), input)
        if (!this.app.openRadar) throw new Error("Radar window is unavailable")
        await this.app.openRadar({ browserId: client.browser.id, tabId: params.tabId, url: params.url, title: params.title })
        return null
      }
      case "status": { parse("status", shape({}), input)
        return { capabilities: CAPABILITIES, daemonVersion: DAEMON_VERSION, pid: process.pid, protocolVersion: PROTOCOL_VERSION, startedAt: this.startedAt, ...this.browsers.status(), webUrl: this.webUrl, sourceCount: this.catalog.sourceCount, paths: { config: this.config.root, database: this.config.database, sources: this.config.sources, insights: this.config.insights, actions: this.config.actions, plugins: this.config.plugins, logs: this.config.logs } } }
      case "stop": { parse(method, shape({}), input)
        return null }
      case "history.query": return this.database.query(parse<HistoryRequest>(method, historySchema, input))
      case "cache.getMany": { const params = parse<{ namespace: string, keys: string[] }>(method, shape({ namespace: str, keys: strings }, ["namespace", "keys"]), input)
        return this.database.getCache(params.namespace, params.keys) }
      case "cache.putMany": { const params = parse<{ namespace: string, entries: { key: string, value: Json }[], ttlMs?: number }>(method, shape({ namespace: str, entries: { type: "array", items: shape({ key: str, value: {} }, ["key", "value"]) }, ttlMs: uint }, ["namespace", "entries"]), input)
        return this.database.putCache(params.namespace, params.entries, params.ttlMs) }
      case "javascript.eval": { const params = parse<{ script: string, timeoutMs?: number, pretty?: boolean }>(method, shape({ script: str, timeoutMs: timeout, pretty: boolean }, ["script"]), input)
        if (!params.script.trim() || Buffer.byteLength(params.script) > 1024 * 1024) invalid("Eval script must be nonempty and <= 1 MiB")
        return this.runtime.execute({ kind: "eval", script: params.script, pretty: params.pretty ?? false }, this.timeout(params.timeoutMs), context) }
      case "actions.list": { const filter = parse<Pick<ActionListOptions, "name" | "prefix">>(method, shape({ name: str, prefix: str }), input)
        return this.app.actionDescriptors(filter) }
      case "actions.execute": { const params = parse<{ name: string, input: JsonObject }>(method, shape({ name: str, input: object }, ["name", "input"]), input)
        return this.app.action(params.name, params.input, context.signal) }
      case "localSources.context": {
        const params = parse<{ executionId: string, operation: JsonObject }>(method, shape({ executionId: str, operation: object }, ["executionId", "operation"]), input)
        if (!context.taskDepth) throw new AppError("FEED_FAILED", "Feed context requires a daemon task")
        return this.localSources.executeLocalFeedContext(params.executionId, params.operation)
      }
      case "logsFollow": { const params = parse<{ limit: number, follow: boolean }>(method, shape({ limit: { type: "integer", minimum: 0, maximum: 500 }, follow: boolean }, ["limit", "follow"]), input)
        if (!context.peer) throw new Error("logsFollow requires IPC")
        if (params.follow) {
          const peer = context.peer
          const listener = (entries: unknown) => {
            void peer.notify("logsChanged", { entries }).catch(() => peer.destroy())
          }
          this.logs.on("entries", listener)
          peer.once("closed", () => this.logs.off("entries", listener))
        }
        return { pid: process.pid, entries: this.logs.list(params.limit) } }
      case "history.search": {
        const params = parse<{ keyword: string, boardIds?: string[], cardIds?: string[], direction?: string, searchIn?: string, deduplicateBy?: string, from?: number, to?: number, limit?: number, cursor?: string }>(method, shape({ keyword: { type: "string" }, boardIds: strings, cardIds: strings, direction: { enum: ["asc", "desc"] }, searchIn: { enum: ["title", "fullText"] }, deduplicateBy: str, from: uint, to: uint, limit: { type: "integer", minimum: 1, maximum: 250 }, cursor: { type: "string", pattern: "^\\d+$" } }, ["keyword"]), input)
        if (params.from !== undefined && params.to !== undefined && params.from > params.to) invalid("from must not exceed to")
        const cards = this.app.scopedCards(params.boardIds, params.cardIds)
        const limit = params.limit ?? 50
        const offset = Number(params.cursor ?? 0)
        if (!Number.isSafeInteger(offset) || offset > 0xFFFFFFFF) invalid("Invalid search cursor")
        const result = await this.database.search(cards, { keyword: params.keyword, fullText: params.searchIn === "fullText", deduplicateBy: params.deduplicateBy ?? "url", descending: params.direction !== "asc", from: params.from, to: params.to, limit: limit + 1, offset })
        const hasMore = result.items.length > limit
        return { items: result.items.slice(0, limit), hasMore, ...(hasMore ? { nextCursor: String(offset + limit) } : {}) }
      }
      case "plugins.list": { parse(method, shape({}), input)
        return this.catalog.plugins() }
      case "plugins.actions": case "localActions.list": { parse(method, shape({}), input)
        return (await this.catalog.actions(method === "plugins.actions")).map(({ directory: _directory, ...action }) => action) }
      case "plugins.execute": case "localActions.execute": { const params = parse<{ name: string, input: JsonObject, timeoutMs?: number }>(method, shape({ name: str, input: object, timeoutMs: timeout }, ["name", "input"]), input)
        return this.catalog.executeAction(params.name, params.input, method === "plugins.execute", this.timeout(params.timeoutMs), context) }
      case "actions.runDirectory": { const params = parse<{ directory: string, input: JsonObject, timeoutMs?: number }>(method, shape({ directory: str, input: object, timeoutMs: timeout }, ["directory", "input"]), input)
        return this.catalog.executeDirectory(params.directory, params.input, this.timeout(params.timeoutMs), context) }
      case "insights.data": case "insights.readSnapshot": { const params = parse<{ insightId: string, cardIds?: string[], params?: JsonObject }>(method, shape({ insightId: str, cardIds: strings, params: object }, ["insightId"]), input)
        return method === "insights.data" ? this.insights.data(params.insightId, params.cardIds ?? [], params.params ?? {}, context) : this.insights.readSnapshot(params.insightId, params.cardIds ?? [], params.params ?? {}) }
      case "insights.list": { parse(method, shape({}), input)
        const result = []
        for (const [id, directory] of await this.insights.allLocations()) {
          try {
            const manifest = await this.insights.manifest(directory)
            result.push({ id, directory, title: manifest.title, valid: true })
          } catch (error) {
            result.push({ id, directory, valid: false, error: String(error) })
          }
        }
        return result }
      case "insights.validate": { const params = parse<{ insightId?: string }>(method, shape({ insightId: str }), input)
        const locations = await this.insights.allLocations()
        const result = []
        for (const [id, directory] of locations) {
          if (!params.insightId || id === params.insightId) {
            try {
              const manifest = await this.insights.manifest(directory)
              result.push({ id, valid: true, title: manifest.title })
            } catch (error) {
              result.push({ id, valid: false, error: errorInfo(error).message })
            }
          }
        }
        if (params.insightId && !result.length) throw new Error(`Unknown Insight ${params.insightId}`)
        return result }
      case "insights.create": { const params = parse<{ insightId: string, preset?: string, force?: boolean }>(method, shape({ insightId: str, preset: str, force: boolean }, ["insightId"]), input)
        return this.insights.create(params.insightId, params.preset, params.force) }
      case "catalog.reload": { parse(method, shape({}), input)
        await this.catalog.refresh()
        await this.insights.refresh()
        return null }
      default: throw new AppError("METHOD_NOT_FOUND", `Unknown method '${method}'`, -32601)
    }
  }

  async close() {
    if (this.closed) return
    this.closed = true
    await this.collection.close()
    await this.app.close()
    await this.browsers.close()
    await this.catalog.close()
    await this.runtime.close()
    await this.insights.close()
    await Promise.allSettled([...this.background])
    await this.database.close()
    await this.logs.close()
  }
}
