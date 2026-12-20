import type { EmbeddedJsonOptions, FeedExecRule, FeedImageProxyOptions, FeedLoaderOutput, FeedMetadata, FeedMetadataInput, FeedNetworkRule, FeedParamSchemaMap, FeedRadarRule, FeedSecretDefinition, FieldTransforms, HtmlField, SourceIdentity } from "../models/index.js"
import type { FeedEntityFields, FeedInfoFields, NewsItemStats, SemanticPicture } from "../models/items.js"
import type { FeedLoaderContext, FeedLoaderDefinition } from "./types"

interface ExtractionOptions {
  allowEmpty?: boolean
  sortByTimestamp?: boolean
}

export type LoaderMetadataFields<TField> = {
  [K in Exclude<keyof FeedMetadata, "info" | "title">]?: TField
} & { title?: LoaderFields<TField>["title"], info?: FeedInfoFields<TField> }

type LoaderPictureFields<TField> = { [K in keyof SemanticPicture]: TField }

export interface LoaderFields<TField> {
  id?: TField
  info?: FeedInfoFields<TField>
  title: TField | (TField | FeedEntityFields<TField>)[]
  url: TField
  publishedAt?: TField
  stats?: { [K in keyof NewsItemStats]?: TField }
  mark?: LoaderPictureFields<TField>
  content?: {
    markdown?: TField
    text?: TField
    html?: TField
    pictures?: TField
    thumbnail?: TField
  }
}

export interface HtmlExtractionOptions extends ExtractionOptions {
  /**
   * CSS selector for the Feed items.
   */
  items?: string
  decoding?: string
  metadata?: LoaderMetadataFields<HtmlField>
  fields: LoaderFields<HtmlField>
}

export interface JsonFieldConfig {
  /** Bounded GJSON path with NewsNext fallback, e.g. "authors.0.name || byline". Omit for the whole item. */
  select?: string
  /** String interpolation with ??/|| fallback and url_path/url_query encoding. Missing inputs render as empty text. */
  template?: string
  /** Conversions on the selected value, before string composition. */
  transform?: FieldTransforms
}

export type JsonField = string | JsonFieldConfig

export interface JsonExtractionOptions extends ExtractionOptions {
  /**
   * Fetch HTML and parse its selected JSON element once, then use the usual
   * JSON selectors for items, fields and metadata. The element must contain
   * strict JSON. Script assignments and JavaScript expressions are never evaluated.
   */
  embeddedJson?: EmbeddedJsonOptions
  /**
   * Bounded GJSON selector for the item array, e.g. "data.posts.#(published==~true)#".
   * A bare filter path checks existence, including null and false.
   * Omit for a root array. Non-arrays yield empty items.
   */
  items?: string
  metadata?: LoaderMetadataFields<JsonField>
  fields: LoaderFields<JsonField>
}

interface CommandInput {
  /** Literal program name followed by independently rendered arguments. */
  exec: [command: string, ...args: string[]]
  url?: never
  query?: never
  request?: never
  fetchOptions?: never
}

interface RequestInput {
  request: (params: Record<string, unknown>, context: FeedLoaderContext) => Promise<Response>
  url?: never
  query?: never
  exec?: never
  fetchOptions?: never
}

export interface HttpInput {
  request?: never
  /** Only fetchOptions.json preserves whole-expression value types. */
  fetchOptions?: {
    method?: string
    headers?: Record<string, string>
    timeout?: number
    /** GET retries (0–63). Omit to use the transport default. */
    retry?: number
  } & ({ body?: string, json?: never } | { json?: unknown, body?: never })
  url: string
  exec?: never
  /** Query values are encoded once; missing, null, and empty values are omitted. */
  query?: Record<string, string | number | boolean | null>
}

export type StructuredInput = HttpInput | CommandInput | RequestInput

interface FeedConfigBase<TParams extends FeedParamSchemaMap> {
  /** Static catalog name and fallback title when metadata.title is omitted. */
  name?: string
  version?: number
  /** Shared collection defaults; string leaves may interpolate feed.params and feed.paramLabels. */
  metadata?: FeedMetadataInput
  params?: TParams
  radar?: FeedRadarRule[]
  secrets?: FeedSecretDefinition[]
  exec?: FeedExecRule[]
  imageProxy?: FeedImageProxyOptions[]
}

type LoaderFieldOverrides<TField> = Omit<Partial<LoaderFields<TField>>, "mark"> & {
  mark?: Partial<LoaderPictureFields<TField>>
}

type LoaderOverrides<TOptions, TField> = TOptions extends unknown
  ? Partial<Omit<TOptions, "fields">> & { fields?: LoaderFieldOverrides<TField> }
  : never

type FeedLoaderConfig<TParams extends FeedParamSchemaMap>
  = (Partial<StructuredInput> & (
    | (LoaderOverrides<JsonExtractionOptions, JsonField> & { type?: "json" })
    | (LoaderOverrides<HtmlExtractionOptions, HtmlField> & { type?: "html" })
    | { type?: "rss" }
  )) | { type?: "custom", load?: CustomLoaderFunction<TParams> }

type IsAny<T> = 0 extends (1 & T) ? true : false

type CustomLoaderFunction<TParams extends FeedParamSchemaMap>
  = IsAny<TParams> extends true
    ? (...args: any[]) => Promise<FeedLoaderOutput>
    : FeedLoaderDefinition<TParams>

export type LoaderFormat
  = ({ type: "json" } & JsonExtractionOptions)
    | ({ type: "html" } & HtmlExtractionOptions)
    | { type: "rss" }

type StructuredLoaderConfig = LoaderFormat & StructuredInput

export type FeedConfig<TParams extends FeedParamSchemaMap = any> = FeedConfigBase<TParams> & {
  network: FeedNetworkRule[]
  loader: StructuredLoaderConfig | { type: "custom", load: CustomLoaderFunction<TParams> }
}

/** A local module path and named export, separated by #. */
export type SourceFunctionReference = `./${string}#${string}`

type ManifestLoader<TLoader> = TLoader extends unknown
  ? { [K in keyof TLoader]: K extends "load" | "request"
      ? [NonNullable<TLoader[K]>] extends [never] ? TLoader[K] : SourceFunctionReference
      : TLoader[K] }
  : never

export type SourceManifestFeedConfig = FeedConfigBase<FeedParamSchemaMap> & {
  network?: FeedNetworkRule[]
  loader?: ManifestLoader<FeedLoaderConfig<FeedParamSchemaMap>>
}

/** A Feed's authoring configuration and expansion directives. */
export interface SourceManifestFeed extends SourceManifestFeedConfig {
  id: string
  use?: string[]
  /** Remove dot-separated object paths after merging. Missing paths are ignored. */
  omit?: string[]
}

/** Static authoring contract; executable callbacks live in referenced modules. */
export interface SourceManifest extends SourceIdentity {
  /** Named authoring fragments; _ applies to every Feed, others require use. */
  snippets?: Record<string, SourceManifestFeedConfig>
  /** Merge snippets._, then use in order, then the Feed's own configuration; apply omit last. */
  feeds: SourceManifestFeed[]
}
