import type { ApplicationActionContext } from "@newsnext/application/actions/application-actions"
import type { LiveCardSnapshotMetadata } from "@newsnext/application/feed/live-cards"
import type { WebAccessSettings, WebAccessUpdate, WebPortCheck } from "@newsnext/application/web-settings"
import type { Workspace, WorkspaceLiveCard } from "@newsnext/internal-contracts/native-protocol"
import type { ApplicationData, ConnectedFetchInput, FeedDescriptor, FeedFetchResult, FeedLoadResponse, LiveCardReadResult, LiveCardSummary, ResolvedRadarSuggestion, RunDeveloperFeedInput, RunDeveloperFeedOutput } from "@newsnext/sdk/models"
import type { FeedLoaderContext } from "@newsnext/sdk/source"
import type { RuntimeFeed } from "@newsnext/source-engine/types"
import type { Application } from "./application.ts"
import type { BrowserLease } from "./browsers.ts"
import type { FeedCatalog } from "./feed/catalog/index"
import type { Json } from "./identity.ts"
import { Buffer } from "node:buffer"
import { EventEmitter } from "node:events"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { applicationActionDefinitions } from "@newsnext/application/actions/application-actions"
import { createInitialApplicationData, ensureApplicationDataIntegrity } from "@newsnext/application/application/index"
import { createLiveCardSummary } from "@newsnext/application/feed/live-cards"
import { toFeedLoadResult } from "@newsnext/application/feed/load-result"
import { createRadarMatcher } from "@newsnext/application/radar/matcher"
import { normalizeApplicationData } from "@newsnext/application/settings/persisted-data"
import { normalizePersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { actionContracts } from "@newsnext/sdk/actions"
import { FeedLoginRequiredError } from "@newsnext/sdk/source"
import { FEED_REQUEST_PROTECTION_MS } from "@newsnext/shared/constants"
import { assertNetworkCapability, createFeedFetch, resolveFeedMetadata } from "@newsnext/source-engine/core"
import { FeedRuntimeError, normalizeFeedParams, parseFeedId, toFeedDescriptor } from "@newsnext/source-engine/request"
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
import { emptyWorkspace, validateWorkspace } from "./workspace.ts"

interface State {
  data: ApplicationData
  settings: ReturnType<typeof normalizePersistedSettings>
  revision: number
  secrets: Record<string, Record<string, string>>
}
const APPLICATION_KEY = "newsnext-application-data"
const SETTINGS_KEY = "newsnext-settings"

function compatibleCardSnapshot<T extends LiveCardSnapshotMetadata>(snapshot: T | undefined, feedId: string, definition: FeedDescriptor | null, params?: Record<string, unknown>): T | null {
  if (!snapshot || snapshot.result.feed.id !== feedId || (definition && snapshot.result.feed.version !== definition.version)) return null
  // Without a live definition, the snapshot's schema still protects stream identity.
  const normalized = normalizeFeedParams(definition ?? snapshot.result.feed, params)
  return fingerprint("params", snapshot.params as Json) === fingerprint("params", normalized as Json) ? snapshot : null
}

export class AppService extends EventEmitter {
  issueEmbed?: (context: {
    browserId: string
    tabId: number
    url: string
    title?: string
  }) => {
    url: string
  }

  webAccess?: { read: () => WebAccessSettings, update: (input: WebAccessUpdate) => Promise<WebAccessSettings>, checkPort: (port: unknown) => Promise<WebPortCheck> }

  readonly application: Application
  workspace: Workspace = emptyWorkspace()
  private state!: State
  private queue: Promise<unknown> = Promise.resolve()
  private catalog: FeedCatalog = {}
  private catalogRevisions = new Map<string, string>()
  private feedCatalog = createFeedCatalog(() => this.catalog)
  private loads = new Map<string, { promise: Promise<FeedLoadResponse>, browser: BrowserLease }>()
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
        const execution = operation(structuredClone(state.data), { createId, now: Date.now })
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
    this.workspace = validateWorkspace({ ...toNativeWorkspaceData(data), revision: this.state.revision, updatedAt: Date.now(), settings: JSON.stringify(this.state.settings) })
    this.emit("workspaceChanged")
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

  card(id: string): WorkspaceLiveCard {
    const card = this.workspace.liveCards[id]
    if (!card) throw new AppError("LIVE_CARD_FAILED", "The LiveCard is not available in the Workspace")
    return card
  }

  hasFeed(feedId: string): boolean {
    return this.catalog[feedId] !== undefined
  }

  private readFeedDefinition(feedId: string): FeedDescriptor | null {
    parseFeedId(feedId)
    const feed = this.catalog[feedId]
    return feed ? toFeedDescriptor(feedId, feed) : null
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
    const revisions = new Map<string, string>()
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
          revisions.set(id, local.revision)
        }
      } catch (error) {
        this.application.logs.write("warn", "newsnext::sources", String(error))
      }
    }
    const restored = Object.keys(feeds).filter(feedId => !this.hasFeed(feedId))
    const changed = [...new Set([...this.catalogRevisions.keys(), ...revisions.keys()])].filter(feedId => this.catalogRevisions.get(feedId) !== revisions.get(feedId))
    this.catalog = feeds
    this.catalogRevisions = revisions
    this.emit("feedsChanged", restored)
    if (changed.length) this.emit("event", { name: "source.catalogChanged", payload: { feedIds: changed } })
  }

  async fetch(request: Request, signal: AbortSignal, browser = this.application.browsers.capture()): Promise<Response> {
    const body = ["GET", "HEAD"].includes(request.method) ? undefined : Buffer.from(await request.arrayBuffer()).toString("base64")
    const result = await this.application.browsers.execute({ name: "browser.fetch", input: { url: request.url, method: request.method, headers: [...request.headers], credentials: request.credentials, redirect: request.redirect, body } }, browser, { signal, timeoutMs: 60000 })
    return decodeFeedResponse(result as Parameters<typeof decodeFeedResponse>[0])
  }

  private async feedContext(feedId: string, feed: RuntimeFeed, sourceId: string, signal: AbortSignal, browser: BrowserLease, fetches?: FeedFetchResult[]): Promise<FeedLoaderContext> {
    const secretsKey = JSON.stringify([sourceId, browser.id ?? "daemon"])
    if (feed.requestRules?.length) {
      const rules = [...Object.values(this.catalog).flatMap(feed => feed.requestRules ?? []), ...feed.requestRules]
      await this.application.browsers.execute({ name: "browser.rules", input: { rules } }, browser, { signal })
    }
    const definitions = feed.secrets ?? []
    if (definitions.length) {
      browser.used = true
      this.application.browsers.assertCurrent(browser)
      if (!browser.id) throw new AppError("BROWSER_NOT_SELECTED", "Connect a browser extension to continue")
    }
    const secrets = Object.fromEntries(Object.entries(this.state.secrets[secretsKey] ?? {}).filter(([key]) => definitions.some(secret => secret.key === key && secret.cache !== false)))
    const unresolved = definitions.filter(secret => !secrets[secret.key])
    if (unresolved.length) {
      const result = await this.application.browsers.execute({ name: "browser.secrets", input: { definitions: unresolved } }, browser, { signal })
      Object.assign(secrets, result)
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
      if (browser.used) this.application.browsers.assertCurrent(browser)
      await this.mutate(async (state) => {
        if (browser.used) this.application.browsers.assertCurrent(browser)
        state.secrets[secretsKey] = { ...state.secrets[secretsKey], ...Object.fromEntries(entries) }
      })
    }
    await updateSecrets(secrets)
    const feedFetch = createFeedFetch(signal, url => assertNetworkCapability(feedId, url, feed.capabilities.network)).extend({ fetch: async (input, init) => {
      const request = new Request(input, init)
      const startedAt = performance.now()
      const response = await this.fetch(request, signal, browser)
      if (fetches)
        fetches.push({ durationMs: Math.round(performance.now() - startedAt), request: { method: request.method, url: request.url }, response: { body: await response.clone().text(), status: response.status, statusText: response.statusText, url: response.url, headers: [...response.headers] } })
      return response
    } })
    return { signal, fetch: feedFetch, secrets, updateSecrets }
  }

  private async runFeed(input: RunDeveloperFeedInput, outerSignal?: AbortSignal, browser = this.application.browsers.capture()): Promise<RunDeveloperFeedOutput> {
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
    const context = await this.feedContext(feedId, feed, input.sourceId && !input.useSourceSecrets ? `developer:${sourceId}` : sourceId, signal, browser, fetches)
    const { items, ...rest } = await feed.loader(params, context)
    if (browser.used) this.application.browsers.assertCurrent(browser)
    return { ...rest, metadata: { ...resolveFeedMetadata(feed, params), ...rest.metadata }, data: items, ...(fetches ? { fetches } : {}), execution: { durationMs: Math.round(performance.now() - started), loadedAt: Date.now(), params, sourceId, feedId, feedVersion: feed.version } }
  }

  private async developerFetch(input: ConnectedFetchInput, outerSignal?: AbortSignal, browser = this.application.browsers.capture()): Promise<unknown> {
    const signal = AbortSignal.any([this.closing.signal, AbortSignal.timeout(input.timeoutMs), ...(outerSignal ? [outerSignal] : [])])
    const fetch = createFeedFetch(signal).extend({ fetch: (request, init) => this.fetch(new Request(request, init), signal, browser) })
    const response = await fetch(input.url, { method: input.method, headers: input.headers, body: input.body, searchParams: input.searchParams, json: input.json, retry: input.retry, throwHttpErrors: input.throwHttpErrors, redirect: input.redirect, credentials: input.credentials })
    return { status: response.status, statusText: response.statusText, headers: [...response.headers], body: await response.text(), url: response.url }
  }

  async load(feedId: string, params: Record<string, unknown> = {}, requestId?: string, outerSignal?: AbortSignal, browser = this.application.browsers.capture()): Promise<FeedLoadResponse> {
    const revision = this.catalogRevisions.get(feedId) ?? null
    const request = await this.feedCatalog.prepareFeedRequest(feedId, params)
    const key = fingerprint("feed-result", [feedId, request.feed.version, revision, request.params, browser.id ?? "daemon", browser.revision, this.generation])
    const cached = (await this.application.database.getCache("app-feed", [key])).entries[key]?.value as unknown as { response: FeedLoadResponse, browserUsed: boolean } | undefined
    if (cached && Date.now() - cached.response.fetchedAt < FEED_REQUEST_PROTECTION_MS) {
      browser.used = cached.browserUsed
      if (browser.used) this.application.browsers.assertCurrent(browser)
      return { ...cached.response, loadedAt: Date.now(), fetchProtected: true }
    }
    const existing = this.loads.get(key)
    if (existing) {
      const response = await existing.promise
      browser.used = existing.browser.used
      if (browser.used) this.application.browsers.assertCurrent(browser)
      return response
    }
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, this.closing.signal, AbortSignal.timeout(60000), ...(outerSignal ? [outerSignal] : [])])
    if (requestId)
      this.controllers.set(requestId, controller)
    const run = (async () => {
      const sourceId = feedId.split(":")[0]!
      const context = await this.feedContext(feedId, request.feed, sourceId, signal, browser)
      const result = await request.feed.loader(request.params, context)
      if (browser.used) this.application.browsers.assertCurrent(browser)
      const fetchedAt = Date.now()
      const response = JSON.parse(JSON.stringify({ params: request.params, result: toFeedLoadResult(request.feed, feedId, result, request.params), fetchedAt, loadedAt: fetchedAt, fetchProtected: false })) as FeedLoadResponse
      if (!this.application.config.readonly)
        await this.application.database.putCache("app-feed", [{ key, value: { response, browserUsed: browser.used } as unknown as Json }], 30 * 86400000)
      if (browser.used) this.application.browsers.assertCurrent(browser)
      return response
    })()
    this.loads.set(key, { promise: run, browser })
    try {
      return await run
    } finally {
      this.loads.delete(key)
      if (requestId && this.controllers.get(requestId) === controller)
        this.controllers.delete(requestId)
    }
  }

  async readCardSnapshot(cardId: string): Promise<LiveCardReadResult> {
    const cached = (await this.application.database.getCache("app-card", [cardId])).entries[cardId]?.value as unknown as FeedLoadResponse | undefined
    const card = this.card(cardId)
    const definition = this.readFeedDefinition(card.feedId)
    return {
      definition,
      snapshot: compatibleCardSnapshot(cached, card.feedId, definition, record(card.patch).params as Record<string, unknown> | undefined),
      checkedAt: Date.now(),
    }
  }

  async loadCard(cardId: string, signal?: AbortSignal, retain = true): Promise<LiveCardReadResult & { snapshot: FeedLoadResponse }> {
    const card = this.card(cardId)
    const revision = this.catalogRevisions.get(card.feedId)
    const browser = this.application.browsers.capture()
    const response = await this.load(card.feedId, (card.patch as {
      params?: Record<string, unknown>
    }).params, undefined, signal, browser)
    if (this.hasFeed(card.feedId) && (this.catalog[card.feedId]!.version !== response.result.feed.version || this.catalogRevisions.get(card.feedId) !== revision))
      throw new AppError("ABORTED", "The Feed definition changed while its LiveCard was loading")
    const current = this.card(cardId)
    if (current.historyScopeId !== card.historyScopeId || current.feedId !== card.feedId || current.createdAt !== card.createdAt || fingerprint("params", record(current.patch).params ?? {}) !== fingerprint("params", record(card.patch).params ?? {}))
      throw new AppError("ABORTED", "The LiveCard changed while its Feed was loading")
    if (!this.application.config.readonly) {
      if (browser.used) this.application.browsers.assertCurrent(browser)
      await this.application.database.putCache("app-card", [{ key: cardId, value: response as unknown as Json }], 30 * 86400000)
      if (browser.used) this.application.browsers.assertCurrent(browser)
      if (retain)
        await this.application.database.retain(card.historyScopeId, response as unknown as Parameters<typeof this.application.database.retain>[1])
    }
    if (browser.used) this.application.browsers.assertCurrent(browser)
    const definition = this.readFeedDefinition(card.feedId)
    if (definition && (definition.version !== response.result.feed.version || this.catalogRevisions.get(card.feedId) !== revision))
      throw new AppError("ABORTED", "The Feed definition changed while its LiveCard was loading")
    const state = { definition, snapshot: response, checkedAt: Date.now() }
    this.emit("event", { name: "liveCard.changed", payload: { cardId, state } })
    return state
  }

  async readCardSummaries(cardIds: string[]): Promise<LiveCardSummary[]> {
    const descriptors = new Map<string, FeedDescriptor | null>()
    const cards = cardIds.flatMap((cardId) => {
      const card = this.state.data.liveCards[cardId]
      return card ? [{ cardId, ...card }] : []
    })
    const snapshots = new Map<string, LiveCardSnapshotMetadata>()
    // The cache repository accepts at most 100 keys per read.
    for (let offset = 0; offset < cards.length; offset += 100) {
      const entries = await this.application.database.cardSnapshotMetadata(cards.slice(offset, offset + 100).map(card => card.cardId))
      for (const { cardId, snapshot } of entries) snapshots.set(cardId, snapshot)
    }
    for (const feedId of new Set(cards.map(card => card.feedId))) {
      descriptors.set(feedId, this.readFeedDefinition(feedId))
    }
    return cards.map((card) => {
      const definition = descriptors.get(card.feedId) ?? null
      let snapshot: LiveCardSnapshotMetadata | null = null
      try {
        snapshot = compatibleCardSnapshot(snapshots.get(card.cardId), card.feedId, definition, card.patch.params)
      } catch (error) {
        // Invalid parameters must not prevent other cards from appearing in search.
        if (!(error instanceof FeedRuntimeError) || error.code !== "INVALID_PARAMS") throw error
      }
      return createLiveCardSummary(card, { definition, snapshot, checkedAt: Date.now() })
    })
  }

  actionDescriptors(): unknown[] {
    const supported = new Set<string>([...applicationActionDefinitions.map(action => action.name), "board.importOpml", "developer.fetch", "developer.runFeed", "feed.load", "feed.cancel", "liveCard.load", "liveCard.readSnapshot", "liveCard.readSummaries", "daemon.getStatus", "daemon.getInsights", "daemon.getLogs", "daemon.setLogLevel"])
    return Object.values(actionContracts).filter(contract => supported.has(contract.name)).map(({ name, description, kind, params, result }) => ({ name, description, kind, inputSchema: params, outputSchema: result }))
  }

  async action(name: string, input: unknown, signal?: AbortSignal): Promise<unknown> {
    const definition = applicationActionDefinitions.find(action => action.name === name)
    if (definition) return definition.execute(input, this.context)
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
        }, signal)
      }
      case "developer.fetch": return this.developerFetch(value as unknown as ConnectedFetchInput, signal)
      case "developer.runFeed": return this.runFeed(value as unknown as RunDeveloperFeedInput, signal)
      case "liveCard.load": {
        const cardId = String(value.cardId)
        return this.hasFeed(this.card(cardId).feedId) ? this.loadCard(cardId, signal) : this.readCardSnapshot(cardId)
      }
      case "liveCard.readSnapshot": return this.readCardSnapshot(String(value.cardId))
      case "liveCard.readSummaries": return this.readCardSummaries(value.cardIds as string[])
      case "feed.load": return this.load(String(value.feedId), value.params as Record<string, unknown> | undefined, value.requestId as string | undefined, signal)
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

  async radar(browserId: string, input: {
    tabId: number
    url: string
    title?: string
  }): Promise<ResolvedRadarSuggestion[]> {
    const descriptors = await this.feedCatalog.loadFeedDescriptors()
    const matcher = createRadarMatcher(descriptors)
    const context = { url: input.url, title: input.title }
    const result = await this.application.browsers.execute({ name: "browser.radar", input: { ...input, pageQueries: matcher.getPageQueries(context), pageParams: matcher.getPageParams(context) } }, browserId)
    const page = result as {
      pageSelections: Record<string, string>
      pageParamValues: Record<string, unknown>
    }
    const byId = new Map(descriptors.map(feed => [feed.id, feed]))
    return matcher.getSuggestions({ ...context, ...page }).flatMap((suggestion) => {
      const feed = byId.get(suggestion.feedId)
      return feed ? [{ ...suggestion, feed }] : []
    })
  }

  async call(method: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    switch (method) {
      case "app.state":
        await this.queue
        return this.values()
      case "app.action": return this.action(String(input.name), input.input ?? {}, signal)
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
      case "app.connection": return this.application.browsers.status()
      case "app.selectBrowser": return this.application.browsers.select(input.browserId)
      case "app.ranking": return this.application.database.rankingPositions(this.card(String(input.cardId)), Number(input.feedVersion), input.params as Json, String(input.url), Date.now() - 86400000)
      case "app.clearCaches":
        this.generation++
        return {}
      default: throw new Error(`Unknown web method '${method}'`)
    }
  }

  async close(): Promise<void> {
    this.closing.abort()
    await Promise.allSettled([...this.loads.values()].map(load => load.promise))
    await this.queue
  }
}
