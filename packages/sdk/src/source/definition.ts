import type { Options } from "ky"
import type { EmbeddedJsonOptions, FeedCapabilities, FeedLoaderOutput, FeedMetadata, FeedMetadataInput, FeedParamSchemaMap, FeedRadarRule, FeedRequestRule, FeedSecretDefinition, FeedTransport, FieldTransforms, HtmlField, SourceIdentity } from "../models/index.js"
import type { FeedEntityFields, FeedInfoFields, NewsItemStats, SemanticPicture } from "../models/items.js"
import type { FeedFetch, FeedLoaderDefinition } from "./types"

export interface TimestampSortableLoaderOptions {
  sortByTimestamp?: boolean
}

export interface LoaderFetchContext {
  fetch: FeedFetch
  signal?: AbortSignal
}

export interface LoaderRequestContext extends LoaderFetchContext {
  url: string
}

interface DefaultLoaderRequest {
  /** Text options use string interpolation; json keeps whole-expression value types and requires complete JSON. */
  fetchOptions?: Options
  request?: never
}

interface CustomLoaderRequest {
  fetchOptions?: never
  request: (context: LoaderRequestContext) => Promise<Response>
}

export type LoaderRequestOptions = DefaultLoaderRequest | CustomLoaderRequest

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

interface HtmlLoaderBaseOptions extends TimestampSortableLoaderOptions {
  url: string
  /**
   * CSS selector for the Feed items.
   */
  items?: string
  decoding?: string
  metadata?: LoaderMetadataFields<HtmlField>
  fields: LoaderFields<HtmlField>
}

export type HtmlLoaderOptions = HtmlLoaderBaseOptions & LoaderRequestOptions

export interface JsonFieldConfig {
  /** JMESPath against the item; omitted selects the whole item. */
  select?: string
  /** String interpolation with ??/|| fallback and url_path/url_query encoding. Missing inputs render as empty text. */
  template?: string
  /** Conversions on the selected value, before string composition. */
  transform?: FieldTransforms
}

export type JsonField = string | JsonFieldConfig

interface JsonLoaderBaseOptions extends TimestampSortableLoaderOptions {
  url: string
  /**
   * Fetch HTML and parse its selected JSON element once, then use the usual
   * JMESPath items/fields/metadata extraction. Only strict JSON is
   * accepted; script assignments and JavaScript expressions are never evaluated.
   */
  embeddedJson?: EmbeddedJsonOptions
  /**
   * JMESPath to the item array (e.g. "data.items"); omitted means the
   * response itself is the array. Non-arrays yield empty items.
   */
  items?: string
  metadata?: LoaderMetadataFields<JsonField>
  fields: LoaderFields<JsonField>
}

export type JsonLoaderOptions = JsonLoaderBaseOptions & LoaderRequestOptions

interface FeedConfigBase<TParams extends FeedParamSchemaMap> {
  version?: number
  capabilities?: Partial<FeedCapabilities>
  /** Shared collection defaults; string leaves may interpolate feed.params and feed.paramLabels. */
  metadata?: FeedMetadataInput
  params?: TParams
  radar?: FeedRadarRule[]
  requestRules?: readonly FeedRequestRule[]
  secrets?: FeedSecretDefinition[]
}

interface LoaderTransportOptions {
  /** HTTP transport for loader requests; defaults to the selected browser. */
  transport?: FeedTransport
}

type LoaderFieldOverrides<TField> = Omit<Partial<LoaderFields<TField>>, "mark"> & {
  mark?: Partial<LoaderPictureFields<TField>>
}

type LoaderOverrides<TOptions, TField> = TOptions extends unknown
  ? Partial<Omit<TOptions, "fields">> & { fields?: LoaderFieldOverrides<TField> }
  : never

type FeedLoaderConfig<TParams extends FeedParamSchemaMap>
  = LoaderTransportOptions & (
    | (LoaderOverrides<JsonLoaderOptions, JsonField> & { type?: "json", query?: StructuredLoaderConfig["query"] })
    | (LoaderOverrides<HtmlLoaderOptions, HtmlField> & { type?: "html", query?: StructuredLoaderConfig["query"] })
    | { type?: "rss", url?: string, query?: StructuredLoaderConfig["query"] }
    | { type?: "custom", load?: CustomLoaderFunction<TParams> }
  )

type IsAny<T> = 0 extends (1 & T) ? true : false

type CustomLoaderFunction<TParams extends FeedParamSchemaMap>
  = IsAny<TParams> extends true
    ? (...args: any[]) => Promise<FeedLoaderOutput>
    : FeedLoaderDefinition<TParams>

type StructuredLoaderConfig
  = (
    | ({
      type: "json"
    } & JsonLoaderOptions)
    | ({
      type: "html"
    } & HtmlLoaderOptions)
    | {
      type: "rss"
      url: string
    }
  ) & {
    /** Query values are encoded once; missing, null, and empty values are omitted. */
    query?: Record<string, string | number | boolean | null>
  }

export type FeedConfig<TParams extends FeedParamSchemaMap = any> = FeedConfigBase<TParams> & {
  loader: LoaderTransportOptions & (StructuredLoaderConfig | { type: "custom", load: CustomLoaderFunction<TParams> })
}

/** A local module path and named export, separated by #. */
export type SourceFunctionReference = `./${string}#${string}`

type ManifestLoader<TLoader> = TLoader extends unknown
  ? { [K in keyof TLoader]: K extends "load" | "request"
      ? [NonNullable<TLoader[K]>] extends [never] ? TLoader[K] : SourceFunctionReference
      : TLoader[K] }
  : never

export type SourceManifestFeedConfig = FeedConfigBase<FeedParamSchemaMap> & {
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
