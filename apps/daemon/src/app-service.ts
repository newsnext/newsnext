import type { ApplicationActionContext } from "@newsnext/application/actions/application-actions"
import type { LiveCardSnapshotMetadata } from "@newsnext/application/feed/live-cards"
import type { RadarSessionContext } from "@newsnext/application/radar/session"
import type { RssSubscription } from "@newsnext/application/radar/subscription"
import type { WebAccessSettings, WebAccessUpdate, WebPortCheck } from "@newsnext/application/web-settings"
import type { ActionListOptions } from "@newsnext/sdk"
import type { ActionDescriptor, ActionInput, ActionName, ActionResult } from "@newsnext/sdk/actions"
import type { ApplicationData, ConnectedFetchInput, FeedDescriptor, FeedFetchResult, FeedLoadResponse, LiveCard, LiveCardReadResult, LiveCardSummary, ResolvedRadarSuggestion, RunDeveloperFeedInput, RunDeveloperFeedOutput } from "@newsnext/sdk/models"
import type { FeedLoaderContext } from "@newsnext/sdk/source"
import type { RuntimeFeed } from "@newsnext/source-engine/types"
import type { Application } from "./application.ts"
import type { BrowserLease } from "./browsers.ts"
import type { FeedCatalog } from "./feed/catalog/index"
import type { Json } from "./identity.ts"
import { Buffer } from "node:buffer"
import { EventEmitter } from "node:events"
import { ensureApplicationDataIntegrity, getApplicationLiveCards, getScopedApplicationLiveCards, toLiveCard } from "@newsnext/application/application/index"
import { createLiveCardSummary } from "@newsnext/application/feed/live-cards"
import { toFeedLoadResult } from "@newsnext/application/feed/load-result"
import { createRadarMatcher } from "@newsnext/application/radar/matcher"
import { RSS_FEED_ID } from "@newsnext/application/radar/subscription"
import { normalizeApplicationData } from "@newsnext/application/settings/persisted-data"
import { applySettingsPatch } from "@newsnext/application/settings/settings-patch"
import { FeedLoginRequiredError } from "@newsnext/sdk/source"
import { FEED_REQUEST_PROTECTION_MS } from "@newsnext/shared/constants"
import { assertNetworkCapability, createFeedFetch, resolveFeedMetadata } from "@newsnext/source-engine/core"
import { FeedRuntimeError, normalizeFeedParams, parseFeedId, toFeedDescriptor } from "@newsnext/source-engine/request"
import { resolveSource } from "@newsnext/source-engine/source"
import { createDaemonActions } from "./actions.ts"
import { AppError } from "./errors.ts"
import { createFeedCatalog } from "./feed/catalog/index"
import { createId, fingerprint } from "./identity.ts"
import { imageRequestHeaders } from "./image-request.ts"
import { decodeFeedResponse } from "./source/local/index"
import { WorkspaceStore } from "./workspace.ts"

function compatibleCardSnapshot<T extends LiveCardSnapshotMetadata>(snapshot: T | undefined, feedId: string, definition: FeedDescriptor | null, params?: Record<string, unknown>): T | null {
  if (!snapshot || snapshot.result.feed.id !== feedId || (definition && snapshot.result.feed.version !== definition.version)) return null
  // Without a live definition, the snapshot's schema still protects stream identity.
  const normalized = normalizeFeedParams(definition ?? snapshot.result.feed, params)
  return fingerprint("params", snapshot.params as Json) === fingerprint("params", normalized as Json) ? snapshot : null
}

export class AppService extends EventEmitter {
  openRadar?: (context: RadarSessionContext) => Promise<void>

  webAccess?: { read: () => WebAccessSettings, update: (input: WebAccessUpdate) => Promise<WebAccessSettings>, checkPort: (port: unknown) => Promise<WebPortCheck> }

  readonly application: Application
  private store: WorkspaceStore

  get workspace(): ApplicationData {
    return this.store.data
  }

  get cards(): LiveCard[] {
    return getApplicationLiveCards(this.workspace)
  }

  private catalog: FeedCatalog = {}
  private catalogRevisions = new Map<string, string>()
  private feedCatalog = createFeedCatalog(() => this.catalog)
  private loads = new Map<string, { promise: Promise<FeedLoadResponse>, browser: BrowserLease }>()
  private controllers = new Map<string, AbortController>()
  private closing = new AbortController()
  private generation = 0
  private actions: ReturnType<typeof createDaemonActions>
  constructor(application: Application) {
    super()
    this.application = application
    this.store = new WorkspaceStore(application.config)
    this.store.on("changed", () => {
      this.emit("workspaceChanged")
      this.emit("event", { name: "state", payload: this.snapshot() })
    })
    const context: ApplicationActionContext = {
      data: async () => {
        await this.store.read()
        return structuredClone(this.workspace)
      },
      mutate: (operation, options) => this.store.mutate(async (state) => {
        const execution = operation(state.data, { createId, now: Date.now })
        state.data = execution.data
        if (options?.deletedBoardId === state.settings.general.defaultBoardId)
          state.settings.general.defaultBoardId = options?.targetBoardId ?? state.data.boardOrder[0]!
        return execution.result ?? {}
      }),
      replace: value => this.store.mutate(async (state) => {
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
    this.actions = createDaemonActions(this, context)
  }

  async start(): Promise<void> {
    await this.store.start()
    await this.refreshFeeds()
    this.application.insights.on("changed", () => this.emit("event", { name: "daemon.statusChanged", payload: {} }))
    this.application.catalog.on("sources", () => this.application.track(this.refreshFeeds()))
  }

  card(id: string): LiveCard {
    const card = Object.hasOwn(this.workspace.liveCards, id) ? this.workspace.liveCards[id] : undefined
    if (!card) throw new AppError("LIVE_CARD_FAILED", "The LiveCard is not available in the Workspace")
    return toLiveCard(id, card)
  }

  scopedCards(boardIds: string[] = [], cardIds: string[] = []): LiveCard[] {
    try {
      return getScopedApplicationLiveCards(this.workspace, boardIds, cardIds)
    } catch (error) {
      throw new AppError("INVALID_PARAMS", error instanceof Error ? error.message : "Invalid card scope", -32602)
    }
  }

  hasFeed(feedId: string): boolean {
    return this.catalog[feedId] !== undefined
  }

  private readFeedDefinition(feedId: string): FeedDescriptor | null {
    parseFeedId(feedId)
    const feed = this.catalog[feedId]
    return feed ? toFeedDescriptor(feedId, feed) : null
  }

  snapshot() {
    return this.store.snapshot()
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
    const secrets = Object.fromEntries(Object.entries(this.store.secrets[secretsKey] ?? {}).filter(([key]) => definitions.some(secret => secret.key === key && secret.cache !== false)))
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
      await this.store.mutate(async (state) => {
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

  async runFeed(input: RunDeveloperFeedInput, outerSignal?: AbortSignal, browser = this.application.browsers.capture()): Promise<RunDeveloperFeedOutput> {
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

  async developerFetch(input: ConnectedFetchInput, outerSignal?: AbortSignal, browser = this.application.browsers.capture()) {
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
      snapshot: compatibleCardSnapshot(cached, card.feedId, definition, card.patch.params),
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
    if (current.historyScopeId !== card.historyScopeId || current.feedId !== card.feedId || current.createdAt !== card.createdAt || fingerprint("params", (current.patch.params ?? {}) as Json) !== fingerprint("params", (card.patch.params ?? {}) as Json))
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
      const card = this.workspace.liveCards[cardId]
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

  actionDescriptors(filter: Pick<ActionListOptions, "name" | "prefix"> = {}): ActionDescriptor[] {
    return [...this.actions.values()]
      .filter(action => (filter.name === undefined || action.name === filter.name) && (filter.prefix === undefined || action.name.startsWith(filter.prefix)))
      .map(({ name, description, kind, params, result }) => ({ name, description, kind, inputSchema: params, outputSchema: result }))
  }

  action<Name extends ActionName>(name: Name, input: ActionInput<Name>, signal?: AbortSignal): Promise<ActionResult<Name>>
  action(name: string, input: unknown, signal?: AbortSignal): Promise<unknown>
  async action(name: string, input: unknown, signal?: AbortSignal): Promise<unknown> {
    signal?.throwIfAborted()
    const definition = this.actions.get(name)
    if (!definition) throw new AppError("ACTION_NOT_AVAILABLE", `Unknown Action '${name}'`)
    return definition.execute(input, signal)
  }

  cancelLoad(requestId: string): void {
    this.controllers.get(requestId)?.abort()
  }

  async rssRadar(subscription: RssSubscription): Promise<ResolvedRadarSuggestion[]> {
    if ("message" in subscription) throw new Error(subscription.message)
    const feed = await this.action("feed.get", { feedId: RSS_FEED_ID })
    const url = subscription.feedUrl.split("#", 1)[0]!
    return [{
      id: `rss:${url}`,
      ruleId: "rss-subscription",
      kind: "rss",
      feedId: feed.id,
      feed,
      patch: { params: { url }, metadata: { url: subscription.feedUrl } },
    }]
  }

  async radarCount(input: {
    url: string
    title?: string
  }): Promise<{
    count: number
  }> {
    const descriptors = await this.feedCatalog.loadFeedDescriptors()
    const matcher = createRadarMatcher(descriptors)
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
      case "app.state": return this.store.read()
      case "app.action": return this.action(String(input.name), input.input ?? {}, signal)
      case "app.patchSettings":
        return this.store.mutate((state) => {
          state.settings = applySettingsPatch(state.settings, input.patch)
          const boardId = state.settings.general.defaultBoardId
          if (boardId !== null && !Object.hasOwn(state.data.boards, boardId)) throw new Error("Default Board is unavailable")
          return { revision: state.revision + 1, data: state.data, settings: state.settings }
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
      case "app.identifyBrowser": return this.application.browsers.identify(input, signal)
      case "app.selectBrowser": return this.application.browsers.select(input.browserId)
      case "app.ranking": return this.application.database.rankingPositions(this.card(String(input.cardId)), Number(input.feedVersion), input.params as Json, String(input.url), Date.now() - 86400000)
      case "app.invalidateFeedRequests":
        this.generation++
        return {}
      default: throw new Error(`Unknown web method '${method}'`)
    }
  }

  async close(): Promise<void> {
    this.closing.abort()
    await Promise.allSettled([...this.loads.values()].map(load => load.promise))
    await this.store.close()
  }
}
