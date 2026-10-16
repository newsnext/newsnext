import type { Config } from "./config.ts"
import type { HistoryRequest, RetainedLoad } from "./database/history.ts"
import type { Json, JsonObject } from "./identity.ts"
import type { Context } from "./rpc.ts"
import { Buffer } from "node:buffer"
import process from "node:process"
import { extensionCommandSchema, nativeMethods } from "../vendor/native-protocol.ts"
import { AppService } from "./app-service.ts"
import { Catalog } from "./catalog.ts"
import { Collection } from "./collection.ts"
import { bundledSourcesPath, CAPABILITIES, DAEMON_VERSION, PROTOCOL_VERSION } from "./config.ts"
import { Database } from "./database/index.ts"
import { AppError, errorInfo, invalid } from "./errors.ts"
import { createId } from "./identity.ts"
import { Insights } from "./insights.ts"
import { executeLocalSourceContext } from "./local-source-runner.ts"
import { Logs } from "./logs.ts"
import { Registries } from "./registries.ts"
import { Runtime } from "./runtime.ts"
import { boolean, object, parse, parseNative, record, retainedSchema, shape, str, strings, uint } from "./validation.ts"
import { Workers } from "./workers.ts"
import { scopedCards } from "./workspace.ts"

const timeout = { type: "integer", minimum: 1, maximum: 600000 }
const historySchema = { oneOf: [
  shape({ type: { const: "datasets" }, cursor: str, limit: uint, workerId: str, providerId: str, sourceId: str, sourceVersion: uint }, ["type"]),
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
  readonly workers: Workers
  readonly catalog: Catalog
  readonly insights: Insights
  readonly collection: Collection
  readonly registries: Registries
  readonly startedAt = Date.now()
  webUrl = ""
  private background = new Set<Promise<unknown>>()
  private closed = false
  private constructor(config: Config, database: Database) {
    this.config = config
    this.registries = new Registries(config)
    this.database = database
    this.logs = new Logs(config.logs)
    this.workers = new Workers(this.logs)
    this.runtime = new Runtime((method, params, context) => this.call(method, params, context))
    this.catalog = new Catalog(config, this.runtime, this.logs, bundledSourcesPath)
    this.insights = new Insights(config, this.catalog, this.runtime, database, this.workers)
    this.collection = new Collection(database, this.workers, this.logs)
    this.app = new AppService(this)
    this.workers.hostLoad = (id, snapshot, signal) => this.app.loadCard(id, snapshot, signal, false)
    this.workers.available = () => true
    this.catalog.on("refresh", () => this.track(this.insights.refresh()))
    this.logs.on("entries", entries => this.workers.notify("logsChanged", { entries }, client => client.logsSubscribed))
  }

  static async create(config: Config) {
    const db = await Database.open(config.database, { readonly: config.readonly, create: config.create })
    const application = new Application(config, db)
    try {
      await application.catalog.refresh()
      await application.app.start()
      await application.insights.refresh()
      await application.collection.start()
      await application.catalog.start()
      application.logs.write("info", "newsnext::daemon", "Desktop service ready")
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

  private retain(workerId: string, value: unknown) {
    const load = parse<RetainedLoad>("Retained load", retainedSchema, value)
    this.track(this.database.retain(workerId, load))
  }

  private timeout(value: number | undefined) {
    return value ?? 60000
  }

  async call(method: string, input: unknown = {}, context: Context = {}): Promise<unknown> {
    try {
      return await this.dispatch(method, input, context)
    } catch (error) {
      if (error instanceof AppError) throw error
      const code = method.startsWith("insights.") ? "INSIGHT_DATA_FAILED" : method.startsWith("plugins.") ? "PLUGIN_FAILED" : method.startsWith("localActions.") || method === "actions.runDirectory" ? "ACTION_FAILED" : method.startsWith("history.") || method.startsWith("cache.") ? this.database.readonly && /read.only/i.test(String(error)) ? "DATABASE_READ_ONLY" : "DATABASE_ERROR" : "SDK_REQUEST_FAILED"
      throw new AppError(code, errorInfo(error).message)
    }
  }

  private async dispatch(method: string, input: unknown = {}, context: Context = {}): Promise<unknown> {
    context.signal?.throwIfAborted()
    if (this.closed) throw new AppError("DAEMON_STOPPING", "Daemon is stopping")
    if (method.startsWith("app.")) return this.app.call(method, record(input), context.signal)
    switch (method) {
      case "worker.badge": case "worker.popup": {
        const client = this.workers.require(context)
        const params = parse<{ tabId: number, url: string, title?: string }>(method, shape({ tabId: uint, url: str, title: str }, ["tabId", "url"]), input)
        if (method === "worker.badge") return this.app.radarCount(params)
        if (!this.app.issueEmbed) throw new Error("Web server is unavailable")
        return this.app.issueEmbed({ workerId: client.worker.id, ...params })
      }
      case "registry.manage": {
        const params = parse<{ operation: string, name?: string, url?: string, ref?: string }>(method, shape({ operation: { enum: ["list", "add", "update", "remove"] }, name: str, url: str, ref: str }, ["operation"]), input)
        if (["add", "remove"].includes(params.operation) && !params.name) invalid("Registry name is required")
        if (params.operation === "add" && !params.url) invalid("Registry URL is required")
        const result = await this.registries.run(params.operation, params)
        if (!this.closed && params.operation !== "list") {
          await this.catalog.refresh()
        }
        return result
      }
      case "status": { parse("status", shape({}), input)
        return { capabilities: CAPABILITIES, daemonVersion: DAEMON_VERSION, pid: process.pid, protocolVersion: PROTOCOL_VERSION, startedAt: this.startedAt, workers: [...this.workers.clients.values()].map(client => client.worker).sort((a, b) => a.id.localeCompare(b.id)), workspace: this.workers.snapshot(), webUrl: this.webUrl, localSources: this.catalog.localSources() } }
      case "stop": case "restart": { parse(method, shape({}), input)
        return null }
      case "history.query": return this.database.query(parse<HistoryRequest>(method, historySchema, input))
      case "cache.getMany": { const params = parse<{ namespace: string, keys: string[] }>(method, shape({ namespace: str, keys: strings }, ["namespace", "keys"]), input)
        return this.database.getCache(params.namespace, params.keys) }
      case "cache.putMany": { const params = parse<{ namespace: string, entries: { key: string, value: Json }[], ttlMs?: number }>(method, shape({ namespace: str, entries: { type: "array", items: shape({ key: str, value: {} }, ["key", "value"]) }, ttlMs: uint }, ["namespace", "entries"]), input)
        return this.database.putCache(params.namespace, params.entries, params.ttlMs) }
      case "javascript.eval": { const params = parse<{ script: string, timeoutMs?: number, pretty?: boolean }>(method, shape({ script: str, timeoutMs: timeout, pretty: boolean }, ["script"]), input)
        if (!params.script.trim() || Buffer.byteLength(params.script) > 1024 * 1024) invalid("Eval script must be nonempty and <= 1 MiB")
        return this.runtime.execute({ kind: "eval", script: params.script, pretty: params.pretty ?? false }, this.timeout(params.timeoutMs), context) }
      case "actions.execute": { const params = parse<{ workerId?: string, request: import("../vendor/native-protocol.ts").ExtensionCommand, timeoutMs?: number }>(method, shape({ workerId: str, request: extensionCommandSchema, timeoutMs: timeout }, ["request"]), input)
        if (params.request.type === "action.execute" || params.request.type === "action.list") {
          const data = params.request.type === "action.list" ? this.app.actionDescriptors() : await this.app.action(params.request.name, params.request.input, context.signal)
          return { worker: { id: "daemon", browser: "daemon", extensionVersion: DAEMON_VERSION }, result: { ok: true, data } }
        }
        throw new Error("Browser workers only execute fetch and Radar requests") }
      case "localSources.context": {
        const params = parse<{ workerId: string, executionId: string, operation: JsonObject }>(method, shape({ workerId: str, executionId: str, operation: object }, ["workerId", "executionId", "operation"]), input)
        if (params.workerId === "daemon" && context.taskDepth) return executeLocalSourceContext(params.executionId, params.operation)
        if (context.workerId && params.workerId !== context.workerId) throw new AppError("SOURCE_FAILED", "Source context belongs to another Worker")
        const result = await this.workers.execute({ type: "source.context", id: createId(), executionId: params.executionId, operation: params.operation }, params.workerId, { signal: context.signal })
        if (!result.result.ok) throw new AppError(result.result.error.code, result.result.error.message)
        return result.result.data
      }
      case "localSourceLoad": {
        const client = this.workers.require(context)
        const params = parseNative(nativeMethods.localSourceLoad.params, input)
        const [providerId, sourceKey] = params.sourceId.split(":")
        const provider = this.catalog.providers.get(providerId ?? "")
        if (!provider?.entry || !sourceKey || !record(record(provider.wire.provider).sources)[sourceKey]) throw new AppError("SOURCE_FAILED", "Local JavaScript Source not found")
        if (params.revision !== provider.revision) throw new AppError("SOURCE_FAILED", "Local Source definition changed; retry with the current catalog")
        return this.runtime.execute({ kind: "source", entry: provider.entry, revision: provider.revision, hashes: Object.fromEntries(provider.hashes), providerId, sourceKey, params: params.params, secrets: params.secrets, workerId: client.worker.id, executionId: params.executionId }, 60000, context)
      }
      case "localSourceCall": {
        const client = this.workers.require(context)
        const params = parseNative(nativeMethods.localSourceCall.params, input)
        return this.runtime.callSource(params.executionId, client.worker.id, params.call)
      }
      case "localSourceCancel": {
        const client = this.workers.require(context)
        const params = parseNative(nativeMethods.localSourceCancel.params, input)
        this.runtime.cancelSource(params.executionId, client.worker.id)
        return null
      }
      case "liveCardSnapshotGet": { this.workers.require(context)
        const params = parseNative(nativeMethods.liveCardSnapshotGet.params, input)
        const { workerId, data } = await this.workers.load(params.cardId, params.snapshotOnly, { signal: context.signal })
        if (!params.snapshotOnly && data != null && !this.database.readonly) {
          try {
            this.retain(workerId, data)
          } catch (error) {
            this.logs.write("warn", "newsnext::history", `Manual load was not retained: ${String(error)}`)
          }
        }
        return data }
      case "liveCardObserved": { const client = this.workers.require(context)
        const params = parseNative(nativeMethods.liveCardObserved.params, input)
        if (this.workers.card(params.cardId).workerId !== client.worker.id) throw new AppError("LIVE_CARD_FAILED", "Only the LiveCard's Loader can report its observations")
        if (!this.database.readonly) this.retain(client.worker.id, params.result)
        return null }
      case "rankingPositionsGet": { this.workers.require(context)
        const params = parseNative(nativeMethods.rankingPositionsGet.params, input)
        return this.database.rankingPositions(this.workers.card(params.cardId), params.sourceVersion, record(params.params), params.url, Math.max(0, Date.now() - 86400000)) }
      case "collectionStatusGet": { parse(method, shape({}), input)
        this.workers.require(context)
        return this.collection.status() }
      case "collectionStatusSubscribe": { const params = parseNative(nativeMethods.collectionStatusSubscribe.params, input)
        this.workers.require(context).collectionSubscribed = params.enabled
        if (params.enabled) await context.peer?.notify("collectionStatusChanged", { status: await this.collection.status() })
        return null }
      case "logsGet": { parse(method, shape({}), input)
        this.workers.require(context)
        return this.logs.list() }
      case "logsSubscribe": { const params = parseNative(nativeMethods.logsSubscribe.params, input)
        this.workers.require(context).logsSubscribed = params.enabled
        return null }
      case "logsSetLevel": { const params = parseNative(nativeMethods.logsSetLevel.params, input)
        this.workers.require(context)
        this.logs.level = params.level
        return null }
      case "logsFollow": { parse(method, shape({}), input)
        if (!context.peer) throw new Error("logsFollow requires IPC")
        const peer = context.peer
        const listener = (entries: unknown) => {
          void peer.notify("logsChanged", { entries }).catch(() => peer.destroy())
        }
        this.logs.on("entries", listener)
        peer.once("closed", () => this.logs.off("entries", listener))
        return { pid: process.pid, entries: this.logs.list() } }
      case "history.search": {
        const params = parse<{ keyword: string, boardIds?: string[], cardIds?: string[], direction?: string, searchIn?: string, deduplicateBy?: string, from?: number, to?: number, limit?: number, cursor?: string }>(method, shape({ keyword: { type: "string" }, boardIds: strings, cardIds: strings, direction: { enum: ["asc", "desc"] }, searchIn: { enum: ["title", "fullText"] }, deduplicateBy: str, from: uint, to: uint, limit: { type: "integer", minimum: 1, maximum: 250 }, cursor: { type: "string", pattern: "^\\d+$" } }, ["keyword"]), input)
        if (params.from !== undefined && params.to !== undefined && params.from > params.to) invalid("from must not exceed to")
        if (!this.workers.workspace) throw new AppError("WORKSPACE_UNAVAILABLE", "Workspace is unavailable")
        const cards = scopedCards(this.workers.workspace, params.boardIds, params.cardIds)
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
      case "insights.validate": { const params = parse<{ insightId?: string, run?: boolean, params?: JsonObject }>(method, shape({ insightId: str, run: boolean, params: object }), input)
        const locations = await this.insights.allLocations()
        const result = []
        for (const [id, directory] of locations) {
          if (!params.insightId || id === params.insightId) {
            try {
              const manifest = await this.insights.manifest(directory)
              result.push({ id, valid: true, ...(params.run ? { data: await this.insights.data(id, [], params.params ?? {}, context, true) } : {}), title: manifest.title })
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
    this.workers.close()
    await this.registries.close()
    await this.catalog.close()
    await this.runtime.close()
    await this.insights.close()
    await Promise.allSettled([...this.background])
    await this.database.close()
    await this.logs.close()
  }
}
