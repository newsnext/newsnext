import type { NewsItemStats } from "@newsnext/shared/types"
import type { Options } from "ky"
import type { EmbeddedJsonOptions, FieldTransforms, HtmlField, SourceCapabilities, SourceLoaderOutput, SourceParamSchemaMap, SourcePresentationMetadata, SourceProvider, SourceRadarRule, SourceRequestRule, SourceSecretDefinition, SourceTemplateVars } from "../models/index.js"
import type { SourceAnnotation, SourceTextPart } from "../models/text.js"
import type { SourceAnnotationFormatter, SourceFetch, SourceLoaderDefinition } from "./types"

export interface TimestampSortableLoaderOptions {
  sortByTimestamp?: boolean
}

export interface LoaderFetchContext {
  fetch: SourceFetch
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
  [K in keyof SourcePresentationMetadata]?: K extends "title" ? TField | (string | SourceTextPart<TField>)[] : TField
}

export interface LoaderFields<TField> {
  title: TField
  url: TField
  publishedAt?: TField
  author?: {
    name: TField
    home?: TField
  }
  stats?: { [K in keyof NewsItemStats]?: TField }
  attributes?: Record<string, TField>
  icon?: {
    src: TField
    kind?: TField
    label?: TField
  }
  mark?: {
    src: TField
    kind?: TField
    label?: TField
  }
  content?: {
    markdown?: TField
    text?: TField
    html?: TField
    pictures?: TField
  }
}

interface HtmlLoaderBaseOptions extends TimestampSortableLoaderOptions {
  url: string
  /**
   * CSS selector for the source items.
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
   * JMESPath items/fields/metadata and scope.response.json. Only strict JSON is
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

interface SourceConfigBase<TParams extends SourceParamSchemaMap> {
  version?: number
  baseUrl?: string
  metadata?: SourcePresentationMetadata
  vars?: SourceTemplateVars
  params?: TParams
  radar?: SourceRadarRule[]
  requestRules?: readonly SourceRequestRule[]
  secrets?: SourceSecretDefinition[]
}

type SourceCapabilityOverrides = Partial<SourceCapabilities>
type ProviderLoaderConfig<TParams extends SourceParamSchemaMap> = Partial<
  SourceConfig<TParams>["loader"]
>

type IsAny<T> = 0 extends (1 & T) ? true : false

type CustomLoaderFunction<TParams extends SourceParamSchemaMap>
  = IsAny<TParams> extends true
    ? (...args: any[]) => Promise<SourceLoaderOutput>
    : SourceLoaderDefinition<TParams>

interface AnnotationConfig {
  /** Optional presentation: missing template inputs render as empty text. Use ?? for explicit fallback text. */
  annotation?: SourceAnnotation | SourceAnnotationFormatter
}

type StructuredLoaderConfig
  = (
    | ({
      type: "json"
    } & Omit<JsonLoaderOptions, "type">)
    | ({
      type: "html"
    } & Omit<HtmlLoaderOptions, "type">)
    | {
      type: "rss"
      url: string
    }
  ) & {
    /** Query values are encoded once; missing, null, and empty values are omitted. */
    query?: Record<string, string | number | boolean | null>
  } & AnnotationConfig

export type SourceConfig<TParams extends SourceParamSchemaMap = any>
  = SourceConfigBase<TParams> & (
    | {
      loader: StructuredLoaderConfig
      capabilities?: SourceCapabilityOverrides
    }
    | {
      loader: {
        type: "custom"
        load: CustomLoaderFunction<TParams>
      } & AnnotationConfig
      capabilities?: SourceCapabilityOverrides
    }
  )

export type SourceConfigDefaults<TParams extends SourceParamSchemaMap = any> = Partial<
  Omit<SourceConfig<TParams>, "loader" | "metadata">
> & {
  loader?: ProviderLoaderConfig<TParams>
  metadata?: SourcePresentationMetadata
}

export type ProviderSourceConfig<TParams extends SourceParamSchemaMap = any> = Omit<
  SourceConfig<TParams>,
  "capabilities" | "loader" | "metadata"
> & {
  capabilities?: SourceCapabilityOverrides
  loader?: ProviderLoaderConfig<TParams>
  metadata?: SourcePresentationMetadata
}

export interface ProviderConfig extends SourceProvider {
  defaults?: SourceConfigDefaults
  sources: Record<string, ProviderSourceConfig>
}
