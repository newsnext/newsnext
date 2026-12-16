import type { FeedLoaderOutput, FeedMetadata, FeedParamSchemaMap, HtmlField, HtmlFieldConfig, NewsItem } from "@newsnext/sdk/models"
import type { HtmlLoaderOptions } from "@newsnext/sdk/source"
import type { HtmlExtractedValues, HtmlExtractionFields, LoaderContext, SourceRuntime } from "@newsnext/source-engine/types"
import { informationFieldEntries } from "../information"
import {
  compileFeedTemplate,
} from "../templates/index"
import { applyFieldTransforms, validateFieldTransforms } from "./field-transforms"
import {
  applyInfoVisibility,
  completeLoaderInformation,
  completeLoaderItem,
  isCompleteLoaderFieldGroup,
  normalizeLoaderMetadata,
  normalizeLoaderNestedValue,
  requestLoaderResponse,
  sortLoaderItemsByTimestamp,
} from "./shared"

const fieldTemplates = new WeakMap<HtmlFieldConfig, ReturnType<typeof compileFeedTemplate>>()

interface HtmlFieldContext {
  paramLabels?: Record<string, string>
  params: Record<string, unknown>
  requestUrl: string
}

interface HtmlExtractedItem {
  title?: unknown
  url?: unknown
  id?: unknown
  publishedAt?: unknown
  info?: Record<string, unknown>
  stats?: Record<string, unknown>
  mark?: Record<string, unknown>
  content?: Record<string, unknown>
}

interface FieldEntry {
  config: HtmlFieldConfig
  htmlOutput: boolean
  path: readonly string[]
}

export function compileHtmlLoaderTemplates(
  options: Pick<HtmlLoaderOptions, "fields" | "metadata">,
  location: string,
  params?: FeedParamSchemaMap,
): void {
  compileHtmlTemplates(collectFieldEntries(options.fields), `${location}.fields`, params)
  compileHtmlTemplates(collectMetadataEntries(options.metadata), `${location}.metadata`, params)
}

function compileHtmlTemplates(
  entries: readonly FieldEntry[],
  location: string,
  params?: FeedParamSchemaMap,
): void {
  for (const entry of entries) {
    validateFieldTransforms(entry.config.transform, `${location}.${entry.path.join(".")}.transform`)
    if (!entry.config.template) continue
    fieldTemplates.set(entry.config, compileFeedTemplate(entry.config.template, {
      location: `${location}.${entry.path.join(".")}.template`,
      output: entry.htmlOutput ? "html" : "plain",
      slot: "field",
      params,
    }))
  }
}

function resolveFieldConfig(field: HtmlField): HtmlFieldConfig {
  return typeof field === "object"
    ? field
    : { select: field }
}

function collectFieldEntries(fields: HtmlLoaderOptions["fields"]): FieldEntry[] {
  const entries: FieldEntry[] = [
    ...informationFieldEntries<HtmlField>("title", fields.title).map(entry => createFieldEntry(entry.path, entry.field)),
    createFieldEntry(["url"], fields.url),
  ]

  if (fields.id) entries.push(createFieldEntry(["id"], fields.id))
  if (fields.publishedAt) {
    entries.push(createFieldEntry(["publishedAt"], fields.publishedAt))
  }
  for (const group of ["info", "stats", "mark", "content"] as const) {
    const fieldGroup = fields[group]
    if (!fieldGroup) continue
    for (const { path, field } of informationFieldEntries<HtmlField>(group, fieldGroup)) entries.push(createFieldEntry(path, field, group === "content" && path[1] === "html"))
  }

  return entries
}

function collectMetadataEntries(metadata: HtmlLoaderOptions["metadata"]): FieldEntry[] {
  return Object.entries(metadata ?? {}).flatMap(([key, field]) => informationFieldEntries<HtmlField>(key, field).map(entry => createFieldEntry(entry.path, entry.field)))
}

function createFieldEntry(
  path: readonly string[],
  field: HtmlField,
  htmlOutput = false,
): FieldEntry {
  return {
    config: resolveFieldConfig(field),
    htmlOutput,
    path,
  }
}

const fieldKey = (path: readonly string[]) => JSON.stringify(path)

function extractionFields(entries: readonly FieldEntry[], info: HtmlLoaderOptions["fields"]["info"]): HtmlExtractionFields {
  const queries = (entries: readonly FieldEntry[]) => Object.fromEntries(entries
    .filter(entry => entry.path[0] !== "info" || entry.path[2] !== "fields")
    .map(({ path, config }) => {
      const { template: _template, transform: _transform, ...query } = config
      return [fieldKey(path), query]
    }))
  const groups = Object.fromEntries(Object.entries(info ?? {}).flatMap(([key, field]) => {
    if (!field || typeof field !== "object" || !("items" in field) || !("fields" in field)) return []
    return [[fieldKey(["info", key]), { items: field.items, fields: queries(Object.entries(field.fields).map(([part, leaf]) => createFieldEntry([part], leaf))) }]]
  }))
  return { fields: queries(entries), groups }
}

function resolveField(
  entry: FieldEntry,
  value: unknown,
  context: HtmlFieldContext,
): unknown {
  const transformed = applyFieldTransforms(value, entry.config.transform, context.requestUrl)
  if (!entry.config.template) return transformed

  return getHtmlFieldTemplate(entry).render(
    {
      feed: {
        params: context.params,
        paramLabels: context.paramLabels,
      },
      request: {
        url: context.requestUrl,
      },
      field: { value: transformed ?? null },
    },
  )
}

function getHtmlFieldTemplate(
  entry: FieldEntry,
): ReturnType<typeof compileFeedTemplate> {
  const cached = fieldTemplates.get(entry.config)
  const output = entry.htmlOutput ? "html" : "plain"
  if (cached?.output === output) return cached

  const compiled = compileFeedTemplate(entry.config.template ?? "", {
    location: `HTML field ${entry.path.join(".")}.template`,
    output,
    slot: "field",
  })
  fieldTemplates.set(entry.config, compiled)
  return compiled
}

export async function loadHtml(
  options: HtmlLoaderOptions,
  loaderContext: LoaderContext,
  runtime: Pick<SourceRuntime, "decodeText" | "extractHtml">,
): Promise<FeedLoaderOutput> {
  const {
    url,
    items: itemsSelect,
    fields,
    metadata,
  } = options
  const html = await readHtml(options, loaderContext, runtime)
  const entries = collectFieldEntries(fields)
  const extracted = runtime.extractHtml(html, {
    items: itemsSelect,
    ...extractionFields(entries, fields.info),
    metadata: metadata ? extractionFields(collectMetadataEntries(metadata), metadata.info) : undefined,
  })
  const news: NewsItem[] = []

  extracted.items.forEach((raw) => {
    const fieldContext: HtmlFieldContext = {
      paramLabels: loaderContext.paramLabels,
      params: loaderContext.params ?? {},
      requestUrl: url,
    }
    const resolvedItem = extractAndResolveFields(
      raw,
      entries,
      fieldContext,
    ) as HtmlExtractedItem

    const title = Array.isArray(resolvedItem.title)
      ? resolvedItem.title.filter(part => typeof part === "string" ? part.trim() : part && part.name)
      : resolvedItem.title
    const itemUrl = resolvedItem.url
    if (!title || (Array.isArray(title) && !title.length) || !itemUrl) return

    const item: NewsItem = {
      title: Array.isArray(title) ? title : [String(title)],
      url: String(itemUrl),
    }

    if (hasValue(resolvedItem.id)) item.id = String(resolvedItem.id)
    const rawTimestamp = resolvedItem.publishedAt
    const timestamp = rawTimestamp === undefined || rawTimestamp === null || rawTimestamp === ""
      ? undefined
      : Number(rawTimestamp)
    if (timestamp !== undefined && Number.isFinite(timestamp)) item.publishedAt = timestamp
    for (const group of ["info", "stats", "mark", "content"] as const) {
      const value = resolvedItem[group]
      if (value && Object.values(value).some(hasValue)) {
        const normalized = Object.fromEntries(Object.entries(value).flatMap(([key, rawValue]) => {
          const nextValue = normalizeLoaderNestedValue(group, rawValue)
          return hasValue(nextValue) ? [[key, nextValue]] : []
        }))
        if (isCompleteLoaderFieldGroup(group, normalized)) Object.assign(item, { [group]: normalized })
      }
    }

    if (fields.info) item.info = resolveHtmlInfo(raw, fields.info, fieldContext, item.info) as NewsItem["info"]
    applyInfoVisibility(item as unknown as Record<string, unknown>, fields)
    news.push(item)
  })

  const sortedNews = sortLoaderItemsByTimestamp(news, options.sortByTimestamp)
  return {
    items: sortedNews.map(item => completeLoaderItem(item, loaderContext.resolveField)),
    metadata: metadata
      ? completeLoaderInformation(resolveHtmlMetadata(extracted.metadata ?? {}, metadata, {
          paramLabels: loaderContext.paramLabels,
          params: loaderContext.params ?? {},
          requestUrl: url,
        }), loaderContext.resolveField)
      : undefined,
  }
}

function resolveHtmlMetadata(
  raw: HtmlExtractedValues,
  metadata: NonNullable<HtmlLoaderOptions["metadata"]>,
  context: HtmlFieldContext,
): FeedMetadata | undefined {
  const resolved = extractAndResolveFields(raw, collectMetadataEntries(metadata), context)
  if (metadata.info) resolved.info = resolveHtmlInfo(raw, metadata.info, context, resolved.info as Record<string, unknown>)
  applyInfoVisibility(resolved, metadata)
  return normalizeLoaderMetadata(resolved)
}

function extractAndResolveFields(
  raw: HtmlExtractedValues,
  entries: readonly FieldEntry[],
  context: HtmlFieldContext,
): Record<string, unknown> {
  const directEntries = entries.filter(entry => entry.path[0] !== "info" || entry.path[2] !== "fields")
  const resolved: Record<string, unknown> = {}
  for (const entry of directEntries) {
    setPath(resolved, entry.path, resolveField(entry, raw[fieldKey(entry.path)], context))
  }
  return resolved
}

function setPath(
  value: Record<string, unknown>,
  path: readonly string[],
  fieldValue: unknown,
): void {
  let current = value
  for (const [index, key] of path.slice(0, -1).entries()) {
    const child = current[key]
    if (!child || typeof child !== "object") {
      current[key] = index === 0 && key === "title" ? [] : {}
    }
    current = current[key] as Record<string, unknown>
  }
  const field = path.at(-1)
  if (field !== undefined) current[field] = fieldValue
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ""
}

function resolveHtmlInfo(raw: HtmlExtractedValues, fields: NonNullable<HtmlLoaderOptions["fields"]["info"]>, context: HtmlFieldContext, initial: Record<string, unknown> = {}): Record<string, unknown> {
  const info = { ...initial }
  for (const [key, field] of Object.entries(fields)) {
    if (!field || typeof field !== "object" || !("items" in field) || !("fields" in field)) continue
    const entries = Object.entries(field.fields).map(([part, leaf]) => createFieldEntry([part], leaf))
    const rows = raw[fieldKey(["info", key])]
    info[key] = Array.isArray(rows) ? rows.map(row => extractAndResolveFields(row, entries, context)) : []
  }
  return info
}

type HtmlRequest = Pick<HtmlLoaderOptions, "url" | "decoding"> & import("@newsnext/sdk/source").LoaderRequestOptions
async function readHtml(options: HtmlRequest, loaderContext: LoaderContext, runtime: Pick<SourceRuntime, "decodeText">) {
  const { decoding } = options
  const response = await requestLoaderResponse(options, loaderContext)

  let html: string
  if (decoding && decoding.toLowerCase() !== "utf-8") {
    const data = new Uint8Array(await response.arrayBuffer())
    html = runtime.decodeText(data, decoding)
  } else {
    html = await response.text()
  }

  return html
}

export function compileHtmlProjection(fields: Record<string, HtmlField>, items: string | undefined, params: FeedParamSchemaMap) {
  const entries = Object.entries(fields).map(([name, field]) => createFieldEntry([name], field))
  compileHtmlTemplates(entries, "loader.fields", params)
  const selection = extractionFields(entries, undefined)
  const extraction = items ? { items, ...selection } : { fields: {}, metadata: selection }
  return async (options: HtmlRequest, context: LoaderContext, runtime: SourceRuntime) => {
    const html = await readHtml(options, context, runtime)
    const scope = { params: context.params ?? {}, paramLabels: context.paramLabels, requestUrl: options.url }
    const result = runtime.extractHtml(html, extraction)
    if (!items) return extractAndResolveFields(result.metadata ?? {}, entries, scope)
    return { items: result.items.map(row => extractAndResolveFields(row, entries, scope)) }
  }
}
