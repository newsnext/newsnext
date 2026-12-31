import type { ActionInput, ActionResult } from "../actions/index.js"
import type { NewsItem } from "../models/items.js"
import type { FeedType } from "../models/feed.js"
import type { FeedEntry } from "../models/load-result.js"
import type { BrowserConnectionsStatus } from "../models/service"

export type { BrowserConnection, BrowserConnectionsStatus } from "../models/service"

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
export interface JsonObject { [key: string]: JsonValue }
/** Execute a command authorized by the current manifest, without a shell. */
export type ScriptExec = (command: string, args?: readonly string[]) => Promise<{ stdout: string, stderr: string, exitCode: number }>
export interface CacheEntry<T extends JsonValue = JsonValue> {
  value: T
  createdAt: number
  expiresAt: number | null
}
export interface CacheGetQuery { namespace: string, keys: string[] }
export interface CacheComputeQuery<T extends JsonValue = JsonValue> extends CacheGetQuery {
  ttlMs?: number
  compute: (missingKeys: string[]) => Promise<Record<string, T>>
}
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
  /** Cancels the request and active stream. */
  signal?: AbortSignal
}

export interface Dataset {
  /** Matching placements when the dataset request specified cardIds. */
  cardIds?: string[]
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
  cardIds?: string[]
  from?: HistoryTime
  to?: HistoryTime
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
  kind: FeedType
  metadata?: JsonValue
  observedAt: number
  feedVersion: number
}

export interface ItemIdentity { sourceId: string, id?: string, url: string }
export interface ObservedItem extends FeedEntry { identity: ItemIdentity }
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
export interface ObservationGetQuery { datasetId: string, observedAt: HistoryTime }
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
/** Inclusive collection timestamps. Omit both scopes to select all placed cards. */
export interface HistoryWindowQuery {
  from: HistoryTime
  to: HistoryTime
  boardIds?: string[]
  cardIds?: string[]
  /** Number of observations or dataset comparisons per page (default 10, max 50). */
  limit?: number
  cursor?: string
}
interface HistoryStream {
  datasetId: string
  feedId: string
  feedVersion: number
  cardIds: string[]
}
export interface CollectedObservation extends Observation, HistoryStream {}
export interface CollectedPage {
  observations: CollectedObservation[]
  hasMore: boolean
  nextCursor?: string
}
export type HistoryChange = HistoryStream & NonNullable<Comparison["diff"]>
export interface ChangesPage {
  changes: HistoryChange[]
  hasMore: boolean
  nextCursor?: string
}
export interface HistoryLatestQuery extends Omit<HistorySearchQuery, "keyword" | "searchIn"> {
  keyword?: string
}
export interface HistorySearchItem {
  cardId: string
  feedId: string
  metadata: JsonValue
  value: NewsItem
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
  daemonVersion: string
  protocolVersion: number
  pid: number
  startedAt: number
  browsers: BrowserConnectionsStatus["browsers"]
  defaultBrowserConnectionId: string | null
  /** Number of configured local Sources. */
  sourceCount: number
  /** Effective local paths reported by the running Server. */
  paths: {
    config: string
    database: string
    sources: string
    widgets: string
    plugins: string
    logs: string
  }
  /** Main Web origin; custom Widget views are served under /widgets/. */
  webUrl: string
}

export interface HelpQuery {
  path?: string
  /** Include available JSON schemas for an exact method. */
  schema?: boolean
}

export interface MethodSummary {
  name: string
  kind: "command" | "query" | "mutation"
  description: string
}

export interface MethodHelp extends MethodSummary {
  signature: string
  returns: string
  example: string
  /** Selected error codes and suggested recovery steps. */
  errors?: Record<string, string>
  inputSchema?: object
  outputSchema?: object
}

/** Inputs for a Widget definition. `cardIds` sets standalone scope; installed views use their placement's scope. */
export type WidgetDataQuery = ActionInput<"widget.load">
/** Raw loader result and refresh status. */
export type WidgetDataResult = ActionResult<"widget.load">
export type WidgetSnapshotResult = ActionResult<"widget.readSnapshot">
