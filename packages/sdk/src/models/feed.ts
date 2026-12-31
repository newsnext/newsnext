import type { HtmlField } from "./html-field.js"
import type { FeedEntityFields, FeedInfoField, FeedInfoInput, NewsItem, NewsItemInput } from "./items.js"
import type { FeedParamSchemaMap } from "./params.js"
import type { FeedTitle } from "./text.js"
import type { MaybeArray } from "./util.js"
import type { feedDescriptorSchema } from "../schemas/catalog.js"
import type { SchemaValue } from "../schemas/common.js"
import type { feedMetadataDefinition } from "../schemas/source-metadata.js"
import { FEED_TYPES } from "../values/feed.js"

export { FEED_TYPES }

/**
 * Secret (cookie/localStorage): origin + itemKey locate it; custom loaders
 * read it via ctx.secrets. Prefer declarative loaders over custom.
 */
export interface FeedSecretBaseDefinition {
  key: string
  origin: string
  itemKey: string
  cache?: boolean
  required?: boolean
}

export interface FeedCookieSecretDefinition extends FeedSecretBaseDefinition {
  type: "cookie"
}

export interface FeedLocalStorageSecretDefinition extends FeedSecretBaseDefinition {
  type: "localStorage"
  /** HTTP error statuses that let the request page renew this credential after a loader login error. */
  refreshWhen?: MaybeArray<number>
}

export type FeedSecretDefinition = FeedCookieSecretDefinition | FeedLocalStorageSecretDefinition

export type FeedSecrets = Record<string, string | undefined>

export interface FeedRadarPaths {
  include?: string[]
  exclude?: string[]
}

export interface FeedRadarMatch {
  hosts: string[]
  location?: "url" | "hash"
  /** Full paths. A final ? makes the parameter and its /, - or . separator optional. */
  paths?: string[] | FeedRadarPaths
  /** Query keys whose final value must be nonblank. */
  query?: string[]
}

/** Portable page reads executed by the extension's fixed Radar reader. */
export type FeedRadarPageParam = {
  type: "query"
  key: string
  /** Extra decoding passes after URLSearchParams decoding; 0–2, default 0. */
  decode?: number
  /** Format an epoch query value as YYYY-MM-DD in the specified time zone. */
  timestamp?: { unit: "seconds" | "milliseconds", timezone: string }
} | {
  type: "date-range"
  /** Query keys containing inclusive epoch-second boundaries. */
  start: string
  end: string
  /** Inclusive day counts mapped to parameter values, such as { "7": "week" }. */
  ranges: Record<string, string>
  other?: string
} | {
  type: "selected"
  select: string
  /** Selector identifying the active element within the selected controls. */
  active: string
  /** Parameter values in the same order as the page controls. */
  values: string[]
  default?: string
  /** Select a control group before finding its controls. */
  group?: { select: string, index: number }
  /** Temporarily reveal a collapsed panel, read its controls, then close it. */
  reveal?: {
    trigger: string
    /** If this selector does not match the trigger, use the default value. */
    active?: string
    visible: string
    /** 0–1000 milliseconds, default 0. */
    waitMs?: number
  }
}

/** Empty rendered text omits the parameter patch; use ?? for explicit fallback values. */
export type FeedRadarParam = string | FeedRadarPageParam

export type FeedRadarParams = Record<string, FeedRadarParam>

export type FeedRadarMetadataFields = {
  [K in Exclude<keyof FeedMetadata, "info" | "title" | "type">]?: HtmlField
} & { title?: HtmlField | (HtmlField | FeedEntityFields<HtmlField>)[], info?: Record<string, FeedInfoField<HtmlField>> }

export interface FeedRadarPatch {
  params?: FeedRadarParams
  metadata?: FeedRadarMetadataFields
}

/**
 * Radar rule: matches a page (hosts + optional paths/query/location) and
 * patches params/metadata. Higher `priority` wins. One page with several
 * independent sources needs one rule per source, otherwise discovery is
 * forced to pick a single stream.
 */
export interface FeedRadarRule {
  id: string
  match: FeedRadarMatch
  patch?: FeedRadarPatch
  priority?: number
}

/** Identity and presentation of the collection. The loader can override the declared type. */
export type FeedMetadata = SchemaValue<typeof feedMetadataDefinition>

/** Author input accepts a single plain-text title; resolved metadata always uses segments. */
export type FeedMetadataInput = Omit<FeedMetadata, "title"> & { title?: string | FeedTitle }

export type FeedType = typeof FEED_TYPES[number]

export interface FeedLoaderResult {
  items: NewsItem[]
  metadata?: FeedMetadata
}

/**
 * Loader output: items + optional metadata. Timelines select the newest 50.
 * Each item requires a title and URL. An invalid item rejects the batch.
 */
export interface FeedLoaderOutput {
  /** An empty result represents a successful refresh, e.g. an empty inbox. */
  allowEmpty?: boolean
  items: NewsItemInput[]
  metadata?: Omit<FeedMetadataInput, "info"> & { info?: FeedInfoInput }
}

export type FeedNetworkTransport = "direct" | "extension.fetch" | "extension.render"

interface FeedRequestAddress {
  /** Exact host, or a `*.` prefix to include the domain and its subdomains. */
  host: string
  /** Defaults to HTTPS. */
  scheme?: "http" | "https"
  path?: string
  pathPrefix?: string
}

interface FeedFetchTarget extends FeedRequestAddress {
  /** Defaults to direct. */
  transport?: Exclude<FeedNetworkTransport, "extension.render">
  /** For extension.fetch, reuse a tab on this origin or open this URL. Omit to fetch in the background. */
  context?: string
  /** Only for extension.fetch. */
  credentials?: "include"
}

interface FeedRenderTarget extends FeedRequestAddress {
  transport: "extension.render"
  /** CSS selector to wait for after navigation. */
  waitFor?: string
  context?: never
  credentials?: never
}

export interface FeedExecRule {
  command: string
  /** Omit to allow any arguments. An empty list permits no arguments. */
  args?: readonly string[]
}

export type FeedNetworkRule = (FeedFetchTarget | FeedRenderTarget) & {
  /** Defaults to GET. */
  methods?: ("GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS")[]
}

export interface FeedImageProxyOptions extends FeedFetchTarget {
  headers?: Record<string, string>
}

type CatalogFeed = SchemaValue<typeof feedDescriptorSchema>

/** Catalog fields with the SDK's readonly inputs and parameter inference. */
export interface FeedDescriptor<TParams extends FeedParamSchemaMap = FeedParamSchemaMap>
  extends Omit<CatalogFeed, "params" | "network" | "exec" | "radar"> {
  params?: TParams
  /** The first matching route authorizes the request and selects its transport. */
  network: readonly FeedNetworkRule[]
  exec?: readonly FeedExecRule[]
  radar?: FeedRadarRule[]
}

export interface FeedFetchResult {
  transport: FeedNetworkTransport
  browserConnectionId?: string
  stage: "connection" | "queue" | "request" | "body" | "complete" | "closed" | "error"
  queueMs?: number
  durationMs: number
  headersMs?: number
  bytes: number
  complete: boolean
  error?: { code: string, message: string }
  request: { method: string, url: string }
  response?: { status: number, url: string, headers: [string, string][] }
}

export interface InspectFeedInput {
  /** Installed Feed ID (github:issues) or absolute Source path plus Feed key (/tmp/github:issues). */
  feedId: string
}

export interface DebugFeedInput extends InspectFeedInput {
  params?: Record<string, unknown>
}

/** Expanded authoring configuration; origin keys and omissions use JSON Pointer paths. */
export interface FeedInspection {
  feedId: string
  config: Record<string, unknown>
  origins: Record<string, string>
  omitted: string[]
}
