import type { HtmlField } from "./html-field.js"
import type { FeedEntityFields, FeedInfo, FeedInfoField, FeedInfoInput, NewsItem, NewsItemInput } from "./items.js"
import type { FeedParamSchemaMap } from "./params.js"
import type { SourceIdentity } from "./source.js"
import type { FeedTitle } from "./text.js"
import type { MaybeArray } from "./util.js"
import { FEED_PRESENTATION_TYPES } from "../values/feed.js"

export { FEED_PRESENTATION_TYPES } from "../values/feed.js"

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
  [K in Exclude<keyof FeedMetadata, "info" | "title">]?: HtmlField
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

/** Identity and facts for the followed account, playlist or stream, independently of item order. */
export interface FeedMetadata {
  id?: string
  icon?: string
  url?: string
  /** Automatic title, independent of the collection identity and personal overrides. */
  title?: FeedTitle
  description?: string
  info?: FeedInfo
  type?: FeedPresentationType
}

/** Author input accepts a single plain-text title; resolved metadata always uses segments. */
export type FeedMetadataInput = Omit<FeedMetadata, "title"> & { title?: string | FeedTitle }

export type FeedPresentationType = typeof FEED_PRESENTATION_TYPES[number]

const FEED_PRESENTATION_TYPE_SET: ReadonlySet<string> = new Set(FEED_PRESENTATION_TYPES)

export function isFeedPresentationType(value: unknown): value is FeedPresentationType {
  return typeof value === "string" && FEED_PRESENTATION_TYPE_SET.has(value)
}

export interface FeedLoaderResult {
  items: NewsItem[]
  metadata?: FeedMetadata
}

/**
 * Loader output: items (max 50, order preserved) + optional metadata.
 * Items need title + url; entries without both are dropped. Unparseable
 * dates leave the time unset so one bad entry never fails the whole load.
 */
export interface FeedLoaderOutput {
  /** An empty result represents a successful refresh, e.g. an empty inbox. */
  allowEmpty?: boolean
  items: NewsItemInput[]
  metadata?: Omit<FeedMetadataInput, "info"> & { info?: FeedInfoInput }
}

export const FEED_METADATA_KEYS = [
  "title",
  "id",
  "icon",
  "url",
  "description",
  "type",
  "info",
] as const satisfies readonly (keyof FeedMetadata)[]

const FEED_METADATA_KEY_SET: ReadonlySet<string> = new Set(
  FEED_METADATA_KEYS,
)

export function isFeedMetadataKey(
  value: string,
): value is keyof FeedMetadata {
  return FEED_METADATA_KEY_SET.has(value)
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

export interface FeedDescriptor<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> {
  /** Static catalog name and fallback title when metadata.title is omitted. */
  name?: string
  source: SourceIdentity
  version: number
  /** Collection defaults; string leaves may interpolate feed.params and feed.paramLabels. */
  metadata: FeedMetadata
  params?: TParams
  /** The first matching route authorizes the request and selects its transport. */
  network: readonly FeedNetworkRule[]
  exec?: readonly FeedExecRule[]
  /** The first matching route supplies options for the image proxy. */
  imageProxy?: FeedImageProxyOptions[]
  secrets?: FeedSecretDefinition[]
  radar?: FeedRadarRule[]
  id: string
}
