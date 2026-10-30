import type { CollectionPolicyStatus, CollectionStatus, WorkspaceLiveCard } from "@newsnext/internal-contracts/native-protocol"
import type { AppService } from "./app-service.ts"
import type { BrowserConnections } from "./browsers.ts"
import type { RetainedLoad } from "./database/history.ts"
import type { Database } from "./database/index.ts"
import type { Json } from "./identity.ts"
import type { Logs } from "./logs.ts"
import { canonicalJson, feedRequestKey, fingerprint, fingerprintStoredJson } from "./identity.ts"
import { parse, record, retainedSchema, shape, uint } from "./validation.ts"

const INTERVAL = 600000
const RETRY = 60000
interface Observation { fetched_at: number, fingerprint: string, items: { url: string, revision: string }[] }
interface PolicyData { next_run_at: number, interval_ms: number, retry_interval_ms: number, last: Observation | null, last_changes: { added: number, removed: number, edited: number, moved: number }, last_attempt_at: number | null, last_fetched_at: number | null, last_changed_at: number | null, last_outcome: "fresh" | "cached" | "error" | null, last_error: string | null, last_error_code: string | null }
const nullableTime = { anyOf: [uint, { type: "null" }] }
const policySchema = shape({ next_run_at: uint, interval_ms: uint, retry_interval_ms: uint, last: { anyOf: [{ type: "null" }, shape({ fetched_at: uint, fingerprint: { type: "string" }, items: { type: "array", items: shape({ url: { type: "string" }, revision: { type: "string" } }, ["url", "revision"], true) } }, ["fetched_at", "fingerprint", "items"], true)] }, last_changes: shape({ added: uint, removed: uint, edited: uint, moved: uint }, ["added", "removed", "edited", "moved"], true), last_attempt_at: nullableTime, last_fetched_at: nullableTime, last_changed_at: nullableTime, last_outcome: { enum: ["fresh", "cached", "error", null] }, last_error: { type: ["null", "string"] }, last_error_code: { type: ["null", "string"] } }, ["next_run_at", "interval_ms", "retry_interval_ms", "last_changes"], true)
export class Policy {
  data: PolicyData
  restored = false
  constructor(now: number, restored?: unknown) {
    const blank: PolicyData = { next_run_at: now, interval_ms: INTERVAL, retry_interval_ms: RETRY, last: null, last_changes: { added: 0, removed: 0, edited: 0, moved: 0 }, last_attempt_at: null, last_fetched_at: null, last_changed_at: null, last_outcome: null, last_error: null, last_error_code: null }
    this.data = blank
    if (restored && typeof restored === "object") {
      try {
        const value = parse<Partial<PolicyData>>("Collection policy", policySchema, restored)
        this.data = { ...blank, ...value }
        this.restored = true
      } catch {}
    }
    this.restore(now)
  }

  restore(now: number) {
    this.data.interval_ms = INTERVAL
    this.data.retry_interval_ms = Math.max(RETRY, Math.min(INTERVAL, this.data.retry_interval_ms))
    this.data.next_run_at = Math.min(this.data.next_run_at, now + INTERVAL)
    if (this.data.last && this.data.last.fetched_at > now) {
      this.data.last = null
      this.data.next_run_at = now
    }
  }

  cached(now: number) {
    Object.assign(this.data, { last_attempt_at: now, last_outcome: "cached", last_error: null, last_error_code: null, retry_interval_ms: RETRY, next_run_at: now + RETRY })
  }

  failed(now: number, error: string, code?: string) {
    const systemic = code?.startsWith("BROWSER_") || code?.startsWith("DATABASE_") || code === "LIVE_CARD_FAILED" || code === "ACTION_NOT_AVAILABLE"
    Object.assign(this.data, { last_attempt_at: now, last_outcome: "error", last_error: error, last_error_code: code ?? null, next_run_at: now + (systemic ? INTERVAL : this.data.retry_interval_ms), retry_interval_ms: systemic ? RETRY : Math.min(INTERVAL, this.data.retry_interval_ms * 2), last: null })
  }

  observe(observation: Observation, now: number) {
    Object.assign(this.data, { last_attempt_at: now, last_outcome: "fresh", last_error: null, last_error_code: null, retry_interval_ms: RETRY })
    if (observation.fetched_at > now) {
      this.cached(now)
      return
    }
    this.data.last_fetched_at = Math.max(observation.fetched_at, this.data.last_fetched_at ?? 0)
    const previous = this.data.last
    if (previous && observation.fetched_at <= previous.fetched_at) {
      this.cached(now)
      return
    }
    if (previous) {
      const before = new Map(previous.items.map((item, i) => [item.url, { item, position: i }]))
      const current = new Set(observation.items.map(item => item.url))
      const changes = { added: 0, removed: [...before.keys()].filter(url => !current.has(url)).length, edited: 0, moved: 0 }
      observation.items.forEach((item, i) => {
        const old = before.get(item.url)
        if (!old) {
          changes.added++
        } else {
          if (old.item.revision !== item.revision) changes.edited++
          if (old.position !== i) changes.moved++
        }
      })
      this.data.last_changes = changes
      if (observation.fingerprint !== previous.fingerprint) this.data.last_changed_at = this.data.last_fetched_at
    }
    this.data.last = observation
    this.data.interval_ms = INTERVAL
    this.data.next_run_at = now + INTERVAL
  }

  status(): CollectionPolicyStatus {
    return { intervalMs: this.data.interval_ms, nextRunAt: this.data.next_run_at, lastFetchedAt: this.data.last_fetched_at ?? this.data.last?.fetched_at ?? null, lastAttemptAt: this.data.last_attempt_at, lastChangedAt: this.data.last_changed_at, lastError: this.data.last_error, lastOutcome: this.data.last_outcome, ...this.data.last_changes }
  }

  json(): Json {
    return structuredClone(this.data) as unknown as Json
  }
}
export class Collection {
  readonly database: Database
  readonly app: AppService
  readonly browsers: BrowserConnections
  readonly logs: Logs
  readonly loadCard: (id: string, signal: AbortSignal) => Promise<unknown>
  readonly policies = new Map<string, Policy>()
  readonly bindings = new Map<string, string>()
  private active = new Map<string, Promise<void>>()
  private dirty = new Set<string>()
  private probes = new Map<string, number>()
  private timer?: NodeJS.Timeout
  private tickActive?: Promise<void>
  private saving?: Promise<void>
  private nextSave = 0
  private persistenceError: string | null = null
  private previousTick = Date.now()
  private closed = false
  private controller = new AbortController()
  constructor(database: Database, app: AppService, browsers: BrowserConnections, logs: Logs, loadCard: Collection["loadCard"]) {
    this.database = database
    this.app = app
    this.browsers = browsers
    this.logs = logs
    this.loadCard = loadCard
  }

  async start() {
    const state = await this.database.collectionState()
    for (const [key, value] of state.policies) {
      const policy = new Policy(Date.now(), value)
      this.policies.set(key, policy)
      if (!policy.restored) this.logs.write("warn", "newsnext::collection", "Resetting unreadable collection policy")
    }
    for (const [key, value] of state.bindings) this.bindings.set(key, value)
    this.app.on("workspaceChanged", this.changed)
    this.app.on("feedsChanged", this.feedsChanged)
    this.browsers.on("changed", this.browserChanged)
    this.browsers.on("selectionChanged", this.selectionChanged)
    this.timer = setInterval(this.changed, 1000)
    this.timer.unref()
  }

  private selectionChanged = () => {
    for (const [key, policy] of this.policies) {
      policy.data.next_run_at = Date.now()
      this.dirty.add(key)
    }
    this.changed()
  }

  private feedsChanged = (feedIds: string[]) => {
    const restored = new Set(feedIds)
    for (const card of Object.values(this.app.workspace.liveCards)) {
      if (!restored.has(card.feedId)) continue
      const key = this.key(card)
      const policy = this.policies.get(key)
      if (policy) {
        policy.data.next_run_at = Date.now()
        this.dirty.add(key)
      }
    }
    this.changed()
  }

  private browserChanged = () => {
    if (!this.browsers.capture().client) return
    for (const [key, policy] of this.policies) {
      if (policy.data.last_error_code?.startsWith("BROWSER_")) {
        policy.data.next_run_at = Date.now()
        this.dirty.add(key)
      }
    }
    this.changed()
  }

  private changed = () => {
    if (!this.closed && !this.tickActive) {
      this.tickActive = this.tick().catch(error => this.logs.write("warn", "newsnext::collection", String(error))).finally(() => {
        this.tickActive = undefined
      })
    }
  }

  requestKey(card: WorkspaceLiveCard) {
    return feedRequestKey(card.historyScopeId, card.feedId, record(card.patch).params ?? {})
  }

  retryCard(cardId: string) {
    const card = this.app.card(cardId)
    const key = this.key(card)
    const policy = this.policies.get(key)
    if (policy) {
      policy.data.next_run_at = Date.now()
      this.dirty.add(key)
    }
    this.changed()
  }

  private key(card: WorkspaceLiveCard) {
    const request = this.requestKey(card)
    return this.bindings.get(request) ?? request
  }

  private groups() {
    const groups = new Map<string, WorkspaceLiveCard[]>()
    for (const card of Object.values(this.app.workspace.liveCards)) {
      const key = this.key(card)
      const cards = groups.get(key) ?? []
      cards.push(card)
      groups.set(key, cards)
    }
    return groups
  }

  async status(): Promise<CollectionStatus> {
    const now = Date.now()
    const counts = new Map<string, number>()
    const rows = await this.database.datasetCounts()
    for (const row of rows) counts.set(fingerprintStoredJson("stream", `[${JSON.stringify(row.historyScopeId)},${JSON.stringify(row.feedId)},${row.feedVersion},${row.paramsJson}]`), row.observationCount)
    const streams = [...this.groups()].sort(([a], [b]) => a.localeCompare(b)).map(([key, cards]) => {
      const card = cards[0]!
      const policy = (this.policies.get(key) ?? new Policy(now)).status()
      const resolved = this.bindings.has(this.requestKey(card))
      return { streamId: key, feedId: card.feedId, historyScopeId: card.historyScopeId, cardIds: cards.map(card => card.cardId).sort(), resolved, observationCount: resolved ? counts.get(key) ?? 0 : null, activity: this.active.has(key) ? "loading" as const : policy.lastOutcome === "error" && policy.nextRunAt > now ? "backoff" as const : policy.nextRunAt <= now ? "due" as const : "scheduled" as const, policy }
    })
    return { initialized: true, sampledAt: now, persistenceError: this.persistenceError, pendingWrites: this.dirty.size, streams }
  }

  private async tick() {
    const now = Date.now()
    if (now < this.previousTick) {
      for (const [key, policy] of this.policies) {
        policy.restore(now)
        this.dirty.add(key)
      }
    }
    this.previousTick = now
    const liveRequests = new Set(Object.values(this.app.workspace.liveCards).map(card => this.requestKey(card)))
    for (const key of this.probes.keys()) {
      if (!liveRequests.has(key)) this.probes.delete(key)
    }
    if (!this.database.readonly) {
      for (const [key, cards] of [...this.groups()].sort(([a], [b]) => (this.policies.get(a)?.data.next_run_at ?? 0) - (this.policies.get(b)?.data.next_run_at ?? 0) || a.localeCompare(b))) {
        if (this.active.size >= 8) break
        if (this.active.has(key) || (this.policies.get(key)?.data.next_run_at ?? 0) > now) continue
        const candidates = cards.filter(card => this.app.hasFeed(card.feedId)).sort((a, b) => (this.probes.get(this.requestKey(a)) ?? 0) - (this.probes.get(this.requestKey(b)) ?? 0) || this.requestKey(a).localeCompare(this.requestKey(b)) || a.cardId.localeCompare(b.cardId))
        const card = candidates[0]
        if (!card) continue
        this.probes.set(this.requestKey(card), now)
        const task = this.collect(card, key).finally(() => {
          this.active.delete(key)
          this.changed()
        })
        this.active.set(key, task)
      }
      if (this.dirty.size && now >= this.nextSave && !this.saving) {
        this.saving = this.save().finally(() => {
          this.saving = undefined
        })
      }
    }
  }

  private async collect(card: WorkspaceLiveCard, key: string) {
    const { signal } = this.browsers.capture()
    const current = () => this.app.workspace.liveCards[card.cardId]
    const same = () => {
      const now = current()
      return !signal.aborted && now && now.historyScopeId === card.historyScopeId && now.feedId === card.feedId && now.createdAt === card.createdAt && canonicalJson(record(now.patch).params ?? {}) === canonicalJson(record(card.patch).params ?? {})
    }
    try {
      const data = await this.loadCard(card.cardId, this.controller.signal)
      const historyScopeId = card.historyScopeId
      const load = parse<RetainedLoad>("Retained load", retainedSchema, data)
      if (this.closed || !same()) return
      await this.database.retain(historyScopeId, load)
      if (this.closed || !same()) return
      const resolved = fingerprint("stream", [historyScopeId, load.result.feed.id, load.result.feed.version, load.params])
      this.bindings.set(this.requestKey(card), resolved)
      const policy = this.policies.get(resolved) ?? new Policy(Date.now())
      this.policies.set(resolved, policy)
      const observation: Observation = { fetched_at: load.fetchedAt, fingerprint: fingerprint("feed-content", [load.params, load.result.feed.id, load.result.feed.version, load.result.items, load.result.metadata ?? null]), items: load.result.items.map(item => ({ url: String(item.url ?? ""), revision: fingerprint("item-content", item) })) }
      if (load.fetchProtected) policy.cached(Date.now())
      else policy.observe(observation, Date.now())
      this.dirty.add(resolved)
    } catch (error) {
      if (this.closed || !same()) return
      const policy = this.policies.get(key) ?? new Policy(Date.now())
      this.policies.set(key, policy)
      policy.failed(Date.now(), String(error), error && typeof error === "object" && "code" in error ? String(error.code) : undefined)
      this.dirty.add(key)
      this.logs.write("warn", "newsnext::collection", `Automatic load failed: ${String(error)}`)
    }
  }

  private async save() {
    const snapshot = new Map([...this.dirty].map(key => [key, this.policies.get(key)!.json()]))
    try {
      await this.database.saveCollection(snapshot, new Map(this.bindings))
      for (const [key, value] of snapshot) {
        if (canonicalJson(value) === canonicalJson(this.policies.get(key)!.json())) this.dirty.delete(key)
      }
      this.persistenceError = null
      this.nextSave = 0
    } catch (error) {
      this.persistenceError = String(error)
      this.nextSave = Date.now() + RETRY
    }
  }

  async close() {
    this.closed = true
    clearInterval(this.timer)
    this.app.off("workspaceChanged", this.changed)
    this.app.off("feedsChanged", this.feedsChanged)
    this.browsers.off("changed", this.browserChanged)
    this.browsers.off("selectionChanged", this.selectionChanged)
    this.controller.abort()
    if (this.tickActive) await this.tickActive
    await Promise.allSettled([...this.active.values()])
    if (this.saving) await this.saving
    if (!this.database.readonly && this.dirty.size) await this.save()
  }
}
