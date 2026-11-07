import type { BrowserConnectionsStatus } from "../models/service"

export type { BrowserConnection, BrowserConnectionsStatus } from "../models/service"

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
export interface JsonObject { [key: string]: JsonValue }
/** A locally installed plugin Action, loaded from the NewsNext config directory. */
export interface PluginActionDescriptor {
  name: string
  description: string
  kind: "command"
  pluginId: string
  pluginName: string
  inputSchema: JsonObject
  outputSchema: JsonObject
}
/** An Action installed directly under the local actions directory. */
export type StandaloneActionDescriptor = Omit<PluginActionDescriptor, "pluginId" | "pluginName">
/** A local package can provide any nonempty combination of these capabilities. */
export interface PluginDescriptor {
  id: string
  name: string
  actions: string[]
  insights: string[]
  sources: string[]
}
export interface CacheEntry<T extends JsonValue = JsonValue> {
  value: T
  createdAt: number
  expiresAt: number | null
}
export interface CacheGetQuery { namespace: string, keys: string[] }
export interface CachePutQuery<T extends JsonValue = JsonValue> {
  namespace: string
  entries: { key: string, value: T }[]
  /** Omit for no expiry. */
  ttlMs?: number
}
export type HistoryTime = number | string | Date

export interface CallOptions {
  /** Timeout for each daemon request (1–600000 ms). */
  timeoutMs?: number
  /** Cancels the request and active stream; subprocess transport also terminates its CLI. */
  signal?: AbortSignal
}

export interface ClientOptions extends CallOptions {
  /** Executable followed by prefix arguments; no shell evaluation. */
  command?: readonly [string, ...string[]]
  cwd?: string
}

export interface Dataset {
  id: string
  lastObservedAt: number
  historyScopeId: string
  observationCount: number
  params: JsonObject
  sourceId: string
  feedId: string
  feedVersion: number
}

export interface DatasetQuery {
  cursor?: string
  limit?: number
  historyScopeId?: string
  sourceId?: string
  feedId?: string
  feedVersion?: number
}

export interface DatasetPage {
  datasets: Dataset[]
  hasMore: boolean
  nextCursor?: string
}

export interface Completeness {
  complete: boolean
  warnings: string[]
}

export interface ObservationSummary {
  itemCount: number
  kind: "ranking" | "timeline" | "list"
  metadata?: JsonValue
  observedAt: number
  feedVersion: number
}

export interface ItemIdentity { sourceId: string, url: string }
export interface ObservedItem { identity: ItemIdentity, position: number, value: JsonObject }
export interface Observation extends Omit<ObservationSummary, "itemCount"> { items: ObservedItem[] }
export interface ObservationResult { completeness: Completeness, dataset?: Dataset, observation?: Observation }
export interface ObservationPage {
  completeness: Completeness
  dataset?: Dataset
  hasMore: boolean
  nextCursor?: number
  observations: ObservationSummary[]
}
export interface ObservationQuery { datasetId: string, cursor?: HistoryTime, from?: HistoryTime, to?: HistoryTime, limit?: number }
export interface ExportQuery { datasetId: string, from?: HistoryTime, to?: HistoryTime }
export interface CompareQuery { datasetId: string, before: HistoryTime, after: HistoryTime }
export interface HistorySearchQuery {
  keyword: string
  boardIds?: string[]
  cardIds?: string[]
  cursor?: string
  deduplicateBy?: string
  direction?: "asc" | "desc"
  from?: HistoryTime
  to?: HistoryTime
  limit?: number
  searchIn?: "title" | "fullText"
}
export interface HistoryLatestQuery extends Omit<HistorySearchQuery, "keyword" | "searchIn"> {
  keyword?: string
}
export interface HistorySearchItem {
  cardId: string
  feedId: string
  metadata: JsonValue
  value: JsonObject
}
export interface HistorySearchPage {
  items: HistorySearchItem[]
  hasMore: boolean
  nextCursor?: string
}
export interface Comparison {
  completeness: Completeness
  dataset?: Dataset
  diff?: {
    added: ObservedItem[]
    missing: ObservedItem[]
    moved: { identity: ItemIdentity, beforePosition: number, afterPosition: number }[]
    updated: { identity: ItemIdentity, before: ObservedItem, after: ObservedItem, changedFields: string[] }[]
    beforeObservedAt: number
    afterObservedAt: number
  }
}
export interface Status {
  capabilities: string[]
  daemonVersion: string | null
  protocolVersion: number | null
  pid: number
  startedAt: number
  browsers: BrowserConnectionsStatus["browsers"]
  selectedBrowserId: string | null
  /** Number of configured local Sources, including plugin Sources. */
  sourceCount: number
  /** Effective local paths reported by the running Server. */
  paths: {
    config: string
    database: string
    sources: string
    insights: string
    actions: string
    plugins: string
    logs: string
  }
  /** Main Web origin; custom Insight views are served under /insights/. */
  webUrl: string
}

export interface ActionListOptions extends CallOptions {
  /** Exact Action name. */
  name?: string
  /** Action name prefix, such as "liveCard.". */
  prefix?: string
}

export interface LiveCardDataQuery { cardId: string }

/** Data-only execution against the definition. `cardIds` sets standalone scope; installed views use their placement's scope. */
export interface LiveWidgetDataQuery { insightId: string, cardIds?: string[], params?: Record<string, unknown> }
/** Named query results plus completion `refreshedAt` and LiveCard `errors`. Empty `queries` means data-free. */
export interface LiveWidgetDataResult {
  queries: Record<string, JsonValue>
  refreshedAt: number
  errors: JsonValue[]
}
export type LiveWidgetSnapshotResult = LiveWidgetDataResult | null
