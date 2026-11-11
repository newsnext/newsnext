import type { Browser } from "@wxt-dev/browser"
import type { HtmlField } from "./html-field.js"
import type { FeedEntityFields, FeedInfo, FeedInfoField, FeedInfoInput, NewsItem, NewsItemInput } from "./items.js"
import type { FeedParamSchemaMap } from "./params.js"
import type { SourceIdentity } from "./source.js"
import type { FeedTitle } from "./text.js"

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

export const FEED_PRESENTATION_TYPES = ["list", "ranking"] as const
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

export interface FeedCapabilities {
  network: readonly string[]
  cookies: readonly string[]
}

export type FeedTemplateVarValue
  = | boolean
    | null
    | number
    | string
    | readonly FeedTemplateVarValue[]
    | { readonly [key: string]: FeedTemplateVarValue }

export type FeedTemplateVars = Readonly<Record<string, FeedTemplateVarValue>>

/** Rules apply to extension fetches; the host supplies initiator and resource type. */
export type FeedRequestRule = Omit<Browser.declarativeNetRequest.Rule, "id" | "condition" | "action"> & {
  action: Browser.declarativeNetRequest.Rule["action"] & { type: Exclude<Browser.declarativeNetRequest.Rule["action"]["type"], "allowAllRequests"> }
  condition: Omit<Browser.declarativeNetRequest.RuleCondition, "resourceTypes" | "excludedResourceTypes" | "domains" | "excludedDomains" | "initiatorDomains" | "excludedInitiatorDomains"> & { requestDomains: string[] }
}

export type FeedTransport = "browser" | "native"

export interface FeedDescriptor<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> {
  source: SourceIdentity
  version: number
  /** Resolved HTTP transport for loader requests. */
  transport?: FeedTransport
  baseUrl?: string
  /** Collection defaults; string leaves may interpolate scope.params and source.vars. */
  metadata: FeedMetadata
  vars?: FeedTemplateVars
  params?: TParams
  capabilities: FeedCapabilities
  secrets?: FeedSecretDefinition[]
  radar?: FeedRadarRule[]
  requestRules?: readonly FeedRequestRule[]
  id: string
}
