import type { ApplicationActionContext } from "@newsnext/application/actions/application-actions"
import type { WebAccessSettings, WebAccessUpdate, WebPortCheck } from "@newsnext/application/web-settings"
import type { ApplicationData, ConnectedFetchInput, FeedFetchResult, FeedLoadResponse, ResolvedRadarSuggestion, RunDeveloperFeedInput, RunDeveloperFeedOutput } from "@newsnext/sdk/models"
import type { FeedLoaderContext } from "@newsnext/sdk/source"
import type { RuntimeFeed } from "@newsnext/source-engine/types"
import type { Application } from "./application.ts"
import type { FeedCatalog } from "./feed/catalog/index"
import type { Json } from "./identity.ts"
import { Buffer } from "node:buffer"
import { EventEmitter } from "node:events"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { applicationActionDefinitions } from "@newsnext/application/actions/application-actions"
import { createInitialApplicationData, ensureApplicationDataIntegrity, takeoverLiveCardMutation, toLiveCard } from "@newsnext/application/application/index"
import { toFeedLoadResult } from "@newsnext/application/feed/load-result"
import { createRadarMatcher } from "@newsnext/application/radar/matcher"
import { normalizeApplicationData } from "@newsnext/application/settings/persisted-data"
import { normalizePersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { actionContracts } from "@newsnext/sdk/actions"
import { FeedLoginRequiredError } from "@newsnext/sdk/source"
import { FEED_REQUEST_PROTECTION_MS } from "@newsnext/shared/constants"
import { assertNetworkCapability, createFeedFetch, resolveFeedMetadata } from "@newsnext/source-engine/core"
import { normalizeFeedParams } from "@newsnext/source-engine/request"
import { resolveSource } from "@newsnext/source-engine/source"
import Value from "typebox/value"
import { DAEMON_VERSION } from "./config.ts"
import { AppError } from "./errors.ts"
import { createFeedCatalog } from "./feed/catalog/index"
import { createId, fingerprint } from "./identity.ts"
import { imageRequestHeaders } from "./image-request.ts"
import { parseOpml } from "./opml.ts"
import { decodeFeedResponse } from "./source/local/index"
import { record } from "./validation.ts"
import { toNativeWorkspaceData } from "./workspace-data.ts"
import { validateWorkspace } from "./workspace.ts"

interface State {
  data: ApplicationData
  settings: ReturnType<typeof normalizePersistedSettings>
  revision: number
  secrets: Record<string, Record<string, string>>
}
const APPLICATION_KEY = "newsnext-application-data"
const SETTINGS_KEY = "newsnext-settings"
export class AppService extends EventEmitter {
  issueEmbed?: (context: {
    workerId: string
    tabId: number
    url: string
    title?: string
  }) => {
    url: string
  }

  webAccess?: { read: () => WebAccessSettings, update: (input: WebAccessUpdate) => Promise<WebAccessSettings>, checkPort: (port: unknown) => Promise<WebPortCheck> }

  readonly application: Application
  private state!: State
  private queue: Promise<unknown> = Promise.resolve()
  private catalog: FeedCatalog = {}
  private feedCatalog = createFeedCatalog(() => this.catalog)
  private loads = new Map<string, Promise<FeedLoadResponse>>()
  private controllers = new Map<string, AbortController>()
  private closing = new AbortController()
  private generation = 0
  private context: ApplicationActionContext
  constructor(application: Application) {
    super()
    this.application = application
    this.context = {
      data: async () => {
        await this.queue
        return structuredClone(this.state.data)
      },
      mutate: (operation, options) => this.mutate(async (state) => {
        const execution = operation(structuredClone(state.data), { createId, now: Date.now, workerId: "daemon" })
        state.data = execution.data
        if (options?.deletedBoardId === state.settings.general.defaultBoardId)
          state.settings.general.defaultBoardId = options?.targetBoardId ?? state.data.boardOrder[0]!
        return execution.result ?? {}
      }),
      replace: value => this.mutate(async (state) => {
        state.data = ensureApplicationDataIntegrity(normalizeApplicationData(value), { boardName: "My Board" })
        if (state.settings.general.defaultBoardId && !state.data.boards[state.settings.general.defaultBoardId])
          state.settings.general.defaultBoardId = state.data.boardOrder[0]!
        return state.data
      }),
      feed: feedId => this.feedCatalog.loadFeedDescriptor(feedId),
      feeds: () => this.feedCatalog.loadFeedDescriptors(),
      requireFeeds: async (ids) => {
        const sources = new Map((await this.feedCatalog.loadFeedDescriptors()).map(source => [source.id, source]))
        return ids.map((id) => {
          const source = sources.get(id)
          if (!source)
            throw new Error(`Unknown Feed '${id}'`)
          return source
        })
      },
    }
  }

  async start(): Promise<void> {
    try {
      this.state = JSON.parse(await readFile(join(this.application.config.root, "workspace.json"), "utf8")) as State
      this.state.data = ensureApplicationDataIntegrity(normalizeApplicationData(this.state.data), { boardName: "My Board" })
      this.state.settings = normalizePersistedSettings(this.state.settings)
      if (!Number.isSafeInteger(this.state.revision) || this.state.revision < 0)
        throw new Error("Invalid stored Workspace")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        throw error
      this.state = { data: createInitialApplicationData(), settings: normalizePersistedSettings(undefined), revision: 0, secrets: {} }
    }
    this.state.secrets ??= {}
    await this.persist(this.state)
    this.publishWorkspace()
    await this.refreshFeeds()
    this.application.insights.on("changed", () => this.emit("event", { name: "daemon.statusChanged", payload: {} }))
    this.application.catalog.on("sources", () => this.application.track(this.refreshFeeds()))
  }

  private async persist(state: State): Promise<void> {
    if (this.application.config.readonly)
      return
    const path = join(this.application.config.root, "workspace.json")
    await mkdir(this.application.config.root, { recursive: true })
    await writeFile(`${path}.tmp`, `${JSON.stringify(state)}\n`, { mode: 0o600 })
    await rename(`${path}.tmp`, path)
  }

  private publishWorkspace(): void {
    const data = this.state.data
    this.application.workers.workspace = validateWorkspace({ ...toNativeWorkspaceData(data), revision: this.state.revision, updatedAt: Date.now(), settings: JSON.stringify(this.state.settings) })
    this.application.workers.emit("changed")
    this.emit("event", { name: "state", payload: this.values() })
  }

  private mutate<T>(operation: (state: State) => Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      if (this.application.config.readonly)
        throw new Error("Workspace is read-only")
      const state = structuredClone(this.state)
      const result = await operation(state)
      state.revision++
      await this.persist(state)
      this.state = state
      this.publishWorkspace()
      return structuredClone(result)
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  values(): Record<string, unknown> {
    return { [APPLICATION_KEY]: this.state.data, [SETTINGS_KEY]: this.state.settings }
  }

  async image(input: string, signal: AbortSignal): Promise<{ type: string, body: Buffer }> {
    let url = new URL(input)
    const rules = Object.values(this.catalog).flatMap(source => source.requestRules ?? [])
    for (let redirects = 0; redirects <= 5; redirects++) {
      const headers = imageRequestHeaders(url, rules)
      const response = await globalThis.fetch(url, { headers, redirect: "manual", signal })
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel()
        const location = response.headers.get("location")
        if (!location)
          throw new Error("Image redirect has no location")
        url = new URL(location, url)
        continue
      }
      const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? ""
      const limit = 16 * 1024 * 1024
      if (!response.ok || !type.startsWith("image/") || Number(response.headers.get("content-length")) > limit) {
        await response.body?.cancel()
        throw new Error(`Image request failed (${response.status}) or is not a supported image`)
      }
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of response.body ?? []) {
        size += chunk.length
        if (size > limit)
          throw new Error("Image exceeds size limit")
        chunks.push(Buffer.from(chunk))
      }
      return { type, body: Buffer.concat(chunks) }
    }
    throw new Error("Too many image redirects")
  }

  async refreshFeeds(): Promise<void> {
    // Standalone and plugin Sources share discovery and callback execution.
    const feeds: FeedCatalog = {}
    for (const [sourceId, local] of this.application.catalog.sources) {
      try {
        let definition: unknown = local.wire.source
        let requiresSession: ((key: string) => boolean) | undefined
        if (local.entry) {
          const bound = this.application.localSources.bindLocalSource(definition)
          definition = bound.source
          requiresSession = bound.requiresSession
        }
        for (const [key, feed] of Object.entries(resolveSource(sourceId, definition).feeds)) {
          const id = `${sourceId}:${key}`
          feeds[id] = requiresSession?.(key) ? { ...feed, loader: this.application.localSources.createLocalFeedLoader(id, local.revision, feed.loader) } : feed
        }
      } catch (error) {
        this.application.logs.write("warn", "newsnext::sources", String(error))
      }
    }
    this.catalog = feeds
    this.emit("event", { name: "source.catalogChanged", payload: {} })
  }

  async fetch(request: Request, signal: AbortSignal, workerId = this.browserWorker()): Promise<Response> {
    if (!workerId)
      throw new AppError("WORKER_DISCONNECTED", "Connect a browser Worker to execute this fetch")
    const body = ["GET", "HEAD"].includes(request.method) ? undefined : Buffer.from(await request.arrayBuffer()).toString("base64")
    const result = await this.application.workers.execute({ name: "worker.fetch", input: { url: request.url, method: request.method, headers: [...request.headers], credentials: request.credentials, redirect: request.redirect, body } }, workerId, { signal, timeoutMs: 60000 })
    if (!result.result.ok)
      throw Object.assign(new Error(result.result.error.message), { code: result.result.error.code })
    return decodeFeedResponse(result.result.data as Parameters<typeof decodeFeedResponse>[0])
  }

  private browserWorker(): string | undefined {
    return [...this.application.workers.clients.values()].sort((a, b) => b.activeAt - a.activeAt || a.worker.id.localeCompare(b.worker.id))[0]?.worker.id
  }

  private async feedContext(feedId: string, feed: RuntimeFeed, sourceId: string, signal: AbortSignal, workerId: string | undefined, fetches?: FeedFetchResult[]): Promise<FeedLoaderContext> {
    const secretsKey = JSON.stringify([sourceId, workerId ?? "daemon"])
    if (feed.requestRules?.length) {
      if (!workerId)
        throw new Error("Connect this LiveCard's browser to configure Feed request rules")
      const rules = [...Object.values(this.catalog).flatMap(feed => feed.requestRules ?? []), ...feed.requestRules]
      const result = await this.application.workers.execute({ name: "worker.rules", input: { rules } }, workerId, { signal })
      if (!result.result.ok)
        throw new Error(result.result.error.message)
    }
    const definitions = feed.secrets ?? []
    const secrets = Object.fromEntries(Object.entries(this.state.secrets[secretsKey] ?? {}).filter(([key]) => definitions.some(secret => secret.key === key && secret.cache !== false)))
    const unresolved = definitions.filter(secret => !secrets[secret.key])
    if (unresolved.length) {
      if (!workerId)
        throw new Error("Connect a browser Worker to resolve Feed secrets")
      const result = await this.application.workers.execute({ name: "worker.secrets", input: { definitions: unresolved } }, workerId, { signal })
      if (!result.result.ok)
        throw new Error(result.result.error.message)
      Object.assign(secrets, result.result.data)
    }
    const missing = definitions.find(secret => secret.required !== false && !secrets[secret.key])
    if (missing)
      throw new FeedLoginRequiredError(missing.origin)
    const updateSecrets = async (updates: Record<string, string | undefined>): Promise<void> => {
      const cacheable = new Set(definitions.filter(secret => secret.cache !== false).map(secret => secret.key))
      const entries = Object.entries(updates).filter((entry): entry is [
        string,
        string,
      ] => cacheable.has(entry[0]) && typeof entry[1] === "string")
      if (!entries.length || this.application.config.readonly)
        return
      await this.mutate(async (state) => {
        state.secrets[secretsKey] = { ...state.secrets[secretsKey], ...Object.fromEntries(entries) }
      })
    }
    await updateSecrets(secrets)
    const feedFetch = createFeedFetch(signal, url => assertNetworkCapability(feedId, url, feed.capabilities.network)).extend({ fetch: async (input, init) => {
      const request = new Request(input, init)
      const startedAt = performance.now()
      const response = await this.fetch(request, signal, workerId ?? "")
      if (fetches)
        fetches.push({ durationMs: Math.round(performance.now() - startedAt), request: { method: request.method, url: request.url }, response: { body: await response.clone().text(), status: response.status, statusText: response.statusText, url: response.url, headers: [...response.headers] } })
      return response
    } })
    return { signal, fetch: feedFetch, secrets, updateSecrets }
  }

  private async runFeed(input: RunDeveloperFeedInput, outerSignal?: AbortSignal, workerId = this.browserWorker()): Promise<RunDeveloperFeedOutput> {
    const started = performance.now()
    const fetches: FeedFetchResult[] | undefined = input.debug ? [] : undefined
    let feedId = input.feedId
    let feed: RuntimeFeed
    let sourceId: string
    if (input.sourceId !== undefined) {
      if (!/^[\w-]+$/.test(input.sourceId) || !/^[\w-]+$/.test(input.feedId))
        throw new Error("Invalid Feed identity")
      sourceId = input.sourceId
      feedId = `${sourceId}:${input.feedId}`
      const resolved = resolveSource(sourceId, input.source).feeds[input.feedId]
      if (!resolved)
        throw new Error("Feed not found")
      feed = resolved
    } else {
      feed = await this.feedCatalog.resolveFeed(feedId)
      sourceId = feedId.split(":")[0]!
    }
    const params = normalizeFeedParams(feed, input.params ?? {})
    const signal = AbortSignal.any([this.closing.signal, AbortSignal.timeout(60000), ...(outerSignal ? [outerSignal] : [])])
    const context = await this.feedContext(feedId, feed, input.sourceId && !input.useSourceSecrets ? `developer:${sourceId}` : sourceId, signal, workerId, fetches)
    const { items, ...rest } = await feed.loader(params, context)
    return { ...rest, metadata: { ...resolveFeedMetadata(feed, params), ...rest.metadata }, data: items, ...(fetches ? { fetches } : {}), execution: { durationMs: Math.round(performance.now() - started), loadedAt: Date.now(), params, sourceId, feedId, feedVersion: feed.version } }
  }

  private async developerFetch(input: ConnectedFetchInput, outerSignal?: AbortSignal, workerId = this.browserWorker()): Promise<unknown> {
    const signal = AbortSignal.any([this.closing.signal, AbortSignal.timeout(input.timeoutMs), ...(outerSignal ? [outerSignal] : [])])
    const fetch = createFeedFetch(signal).extend({ fetch: (request, init) => this.fetch(new Request(request, init), signal, workerId ?? "") })
    const response = await fetch(input.url, { method: input.method, headers: input.headers, body: input.body, searchParams: input.searchParams, json: input.json, retry: input.retry, throwHttpErrors: input.throwHttpErrors, redirect: input.redirect, credentials: input.credentials })
    return { status: response.status, statusText: response.statusText, headers: [...response.headers], body: await response.text(), url: response.url }
  }

  async load(feedId: string, params: Record<string, unknown> = {}, requestId?: string, outerSignal?: AbortSignal, workerId = this.browserWorker()): Promise<FeedLoadResponse> {
    const request = await this.feedCatalog.prepareFeedRequest(feedId, params)
    const key = fingerprint("feed-result", [feedId, request.feed.version, request.params, workerId ?? "daemon", this.generation])
    const cached = (await this.application.database.getCache("app-feed", [key])).entries[key]?.value as unknown as FeedLoadResponse | undefined
    if (cached && Date.now() - cached.fetchedAt < FEED_REQUEST_PROTECTION_MS)
      return { ...cached, loadedAt: Date.now(), fetchProtected: true }
    const existing = this.loads.get(key)
    if (existing)
      return existing
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, this.closing.signal, AbortSignal.timeout(60000), ...(outerSignal ? [outerSignal] : [])])
    if (requestId)
      this.controllers.set(requestId, controller)
    const run = (async () => {
      const sourceId = feedId.split(":")[0]!
      const context = await this.feedContext(feedId, request.feed, sourceId, signal, workerId)
      const result = await request.feed.loader(request.params, context)
      const fetchedAt = Date.now()
      const response = JSON.parse(JSON.stringify({ params: request.params, result: toFeedLoadResult(request.feed, feedId, result, request.params), fetchedAt, loadedAt: fetchedAt, fetchProtected: false })) as FeedLoadResponse
      if (!this.application.config.readonly)
        await this.application.database.putCache("app-feed", [{ key, value: response as unknown as Json }], 30 * 86400000)
      return response
    })()
    this.loads.set(key, run)
    try {
      return await run
    } finally {
      this.loads.delete(key)
      if (requestId && this.controllers.get(requestId) === controller)
        this.controllers.delete(requestId)
    }
  }

  async loadCard(cardId: string, snapshotOnly: boolean, signal?: AbortSignal, retain = true): Promise<FeedLoadResponse | null> {
    const card = this.application.workers.card(cardId)
    if (snapshotOnly) {
      const cached = (await this.application.database.getCache("app-card", [cardId])).entries[cardId]?.value as unknown as FeedLoadResponse | undefined
      if (!cached || cached.result.feed.id !== card.feedId)
        return null
      const current = await this.feedCatalog.prepareFeedRequest(card.feedId, (card.patch as {
        params?: Record<string, unknown>
      }).params)
      return cached.result.feed.version === current.feed.version && fingerprint("params", cached.params as Json) === fingerprint("params", current.params as Json) ? cached : null
    }
    const response = await this.load(card.feedId, (card.patch as {
      params?: Record<string, unknown>
    }).params, undefined, signal, card.workerId)
    const current = this.application.workers.card(cardId)
    if (current.workerId !== card.workerId || current.feedId !== card.feedId || current.createdAt !== card.createdAt || fingerprint("params", record(current.patch).params ?? {}) !== fingerprint("params", record(card.patch).params ?? {}))
      throw new AppError("ABORTED", "The LiveCard changed while its Feed was loading")
    if (!this.application.config.readonly) {
      await this.application.database.putCache("app-card", [{ key: cardId, value: response as unknown as Json }], 30 * 86400000)
      if (retain)
        await this.application.database.retain(card.historyWorkerId ?? card.workerId, response as unknown as Parameters<typeof this.application.database.retain>[1])
    }
    this.emit("event", { name: "liveCard.changed", payload: { cardId, response } })
    return response
  }

  private async takeoverCard(input: { cardId: string, expectedWorkerId: string, workerId: string }, browserWorkerId?: string) {
    const card = await this.mutate(async (state) => {
      if (browserWorkerId && browserWorkerId !== input.workerId)
        throw new AppError("INVALID_PARAMS", "Use the browser that opened this popup to take over")
      if (!this.application.workers.clients.has(input.workerId))
        throw new AppError("WORKER_DISCONNECTED", "Connect the selected browser before taking over")
      const current = state.data.liveCards[input.cardId]
      if (current && this.application.workers.clients.has(current.workerId))
        throw new AppError("WORKER_AVAILABLE", "The bound browser is connected. Refresh this LiveCard instead.")
      state.data = takeoverLiveCardMutation(state.data, input).data
      return toLiveCard(input.cardId, state.data.liveCards[input.cardId]!)
    })
    this.application.collection.retryCard(input.cardId)
    return card
  }

  actionDescriptors(): unknown[] {
    const supported = new Set<string>([...applicationActionDefinitions.map(action => action.name), "board.importOpml", "developer.fetch", "developer.runFeed", "feed.load", "feed.cancel", "liveCard.load", "liveCard.readSnapshot", "liveCard.takeover", "daemon.getStatus", "daemon.getInsights", "daemon.getLogs", "daemon.setLogLevel"])
    return Object.values(actionContracts).filter(contract => supported.has(contract.name)).map(({ name, description, kind, params, result }) => ({ name, description, kind, inputSchema: params, outputSchema: result }))
  }

  async action(name: string, input: unknown, signal?: AbortSignal, browserWorkerId?: string): Promise<unknown> {
    const workerId = browserWorkerId ?? this.browserWorker()
    const definition = applicationActionDefinitions.find(action => action.name === name)
    if (definition) {
      return definition.execute(input, {
        ...this.context,
        mutate: (operation, options) => this.context.mutate((data, dependencies) => operation(data, { ...dependencies, workerId: workerId ?? "daemon" }), options),
      })
    }
    const contract = Object.values(actionContracts).find(contract => contract.name === name)
    if (!contract)
      throw new Error(`Unknown Action '${name}'`)
    const value = Value.Parse(contract.params, input) as Record<string, unknown>
    switch (name) {
      case "board.importOpml": {
        const { title, feeds } = parseOpml(value.xml as string)
        return this.action("board.create", {
          name: title,
          color: "orange",
          layer: "now",
          liveCards: feeds.map(feed => ({
            feedId: "rss:feed",
            ...(feed.title ? { initialMetadata: { title: [feed.title] } } : {}),
            patch: { params: { url: feed.url } },
          })),
        }, signal, workerId)
      }
      case "developer.fetch": return this.developerFetch(value as unknown as ConnectedFetchInput, signal, workerId)
      case "developer.runFeed": return this.runFeed(value as unknown as RunDeveloperFeedInput, signal, workerId)
      case "liveCard.load": return this.loadCard(String(value.cardId), false, signal)
      case "liveCard.readSnapshot": return this.loadCard(String(value.cardId), true, signal)
      case "liveCard.takeover": return this.takeoverCard(value as { cardId: string, expectedWorkerId: string, workerId: string }, browserWorkerId)
      case "feed.load": return this.load(String(value.feedId), value.params as Record<string, unknown> | undefined, value.requestId as string | undefined, signal, workerId)
      case "feed.cancel":
        this.controllers.get(String(value.requestId))?.abort()
        return {}
      case "daemon.getStatus": return { ready: true, state: "connected", capabilities: ["history", "collectionStatus", "insightData"], insightServerOrigin: "", daemonVersion: DAEMON_VERSION }
      case "daemon.getInsights": return this.application.insights.entries
      case "daemon.getLogs": return this.application.logs.list()
      case "daemon.setLogLevel":
        this.application.logs.level = value.level as "info"
        return {}
      default: throw new AppError("ACTION_NOT_AVAILABLE", `Action '${name}' is unavailable in the daemon UI`)
    }
  }

  async radarCount(input: {
    url: string
    title?: string
  }): Promise<{
    count: number
  }> {
    const matcher = createRadarMatcher(await this.feedCatalog.loadFeedDescriptors())
    return { count: matcher.getSuggestions(input).length }
  }

  async radar(workerId: string, input: {
    tabId: number
    url: string
    title?: string
  }): Promise<ResolvedRadarSuggestion[]> {
    const descriptors = await this.feedCatalog.loadFeedDescriptors()
    const matcher = createRadarMatcher(descriptors)
    const context = { url: input.url, title: input.title }
    const result = await this.application.workers.execute({ name: "worker.radar", input: { ...input, pageQueries: matcher.getPageQueries(context), pageParams: matcher.getPageParams(context) } }, workerId)
    if (!result.result.ok)
      throw new Error(result.result.error.message)
    const page = result.result.data as {
      pageSelections: Record<string, string>
      pageParamValues: Record<string, unknown>
    }
    const byId = new Map(descriptors.map(feed => [feed.id, feed]))
    return matcher.getSuggestions({ ...context, ...page }).flatMap((suggestion) => {
      const feed = byId.get(suggestion.feedId)
      return feed ? [{ ...suggestion, feed }] : []
    })
  }

  async call(method: string, input: Record<string, unknown>, signal?: AbortSignal, workerId?: string): Promise<unknown> {
    switch (method) {
      case "app.state":
        await this.queue
        return this.values()
      case "app.action": return this.action(String(input.name), input.input ?? {}, signal, workerId)
      case "app.settings":
        if (input.key !== SETTINGS_KEY)
          throw new Error("Only shared settings may be written")
        return this.mutate(async (state) => {
          state.settings = normalizePersistedSettings(input.value)
          return {}
        })
      case "app.webAccess":
        if (!this.webAccess) throw new Error("Web server is unavailable")
        return this.webAccess.read()
      case "app.checkWebPort":
        if (!this.webAccess) throw new Error("Web server is unavailable")
        return this.webAccess.checkPort(input.port)
      case "app.updateWebAccess":
        if (!this.webAccess) throw new Error("Web server is unavailable")
        return this.webAccess.update(input as unknown as WebAccessUpdate)
      case "app.connection": return { workers: [...this.application.workers.clients.values()].map(client => client.worker), ...(workerId ? { workerId } : {}) }
      case "app.ranking": return this.application.database.rankingPositions(this.application.workers.card(String(input.cardId)), Number(input.feedVersion), input.params as Json, String(input.url), Date.now() - 86400000)
      case "app.clearCaches":
        this.generation++
        return {}
      default: throw new Error(`Unknown web method '${method}'`)
    }
  }

  async close(): Promise<void> {
    this.closing.abort()
    await Promise.allSettled([...this.loads.values()])
    await this.queue
  }
}
