import type { FeedLoaderOutput, FeedMetadata, HtmlField, HtmlFieldConfig, NewsItem } from "@newsnext/sdk/models"
import type { HtmlLoaderOptions } from "@newsnext/sdk/source"
import type { HtmlExtractedValues, HtmlExtractionFields, LoaderContext, SourceRuntime } from "@newsnext/source-engine/types"
import { informationFieldEntries } from "../feed/information-fields"
import {
  compileFeedTemplate,
} from "../templates/index"
import { applyFieldTransforms, validateFieldTransforms } from "./field-transforms"
import {
  applyInfoVisibility,
  isCompleteLoaderFieldGroup,
  normalizeLoaderMetadata,
  normalizeLoaderNestedValue,
  requestLoaderResponse,
  sortLoaderItemsByTimestamp,
} from "./shared"

const fieldTemplates = new WeakMap<HtmlFieldConfig, ReturnType<typeof compileFeedTemplate>>()

interface HtmlFieldContext {
  index: number
  paramLabels?: Record<string, string>
  params: Record<string, unknown>
  requestUrl: string
}

interface HtmlExtractedItem {
  title?: unknown
  url?: unknown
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
): void {
  compileHtmlTemplates(collectFieldEntries(options.fields), `${location}.fields`)
  compileHtmlTemplates(collectMetadataEntries(options.metadata), `${location}.metadata`)
}

function compileHtmlTemplates(
  entries: readonly FieldEntry[],
  location: string,
): void {
  for (const entry of entries) {
    validateFieldTransforms(entry.config.transform, `${location}.${entry.path.join(".")}.transform`)
    if (!entry.config.template) continue
    fieldTemplates.set(entry.config, compileFeedTemplate(entry.config.template, {
      location: `${location}.${entry.path.join(".")}.template`,
      output: entry.htmlOutput ? "html" : "plain",
      slot: "field",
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
  extractedFields: Record<string, unknown>,
  context: HtmlFieldContext,
): unknown {
  const value = applyFieldTransforms(getPath(extractedFields, entry.path), entry.config.transform, context.requestUrl)
  if (!entry.config.template) return value

  return getHtmlFieldTemplate(entry).render(
    {
      scope: {
        index: context.index,
        item: extractedFields,
        params: context.params,
        paramLabels: context.paramLabels,
        request: {
          url: context.requestUrl,
        },
        value: value ?? null,
      },
    },
  )
}

function getHtmlFieldTemplate(
  entry: FieldEntry,
): ReturnType<typeof compileFeedTemplate> {
  const cached = fieldTemplates.get(entry.config)
  if (cached) return cached

  const compiled = compileFeedTemplate(entry.config.template ?? "", {
    location: `HTML field ${entry.path.join(".")}.template`,
    output: entry.htmlOutput ? "html" : "plain",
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
    decoding,
    fields,
    metadata,
  } = options
  const response = await requestLoaderResponse(options, loaderContext)

  let html: string
  if (decoding && decoding.toLowerCase() !== "utf-8") {
    const data = new Uint8Array(await response.arrayBuffer())
    html = runtime.decodeText(data, decoding)
  } else {
    html = await response.text()
  }

  const entries = collectFieldEntries(fields)
  const extracted = runtime.extractHtml(html, {
    items: itemsSelect,
    ...extractionFields(entries, fields.info),
    metadata: metadata ? extractionFields(collectMetadataEntries(metadata), metadata.info) : undefined,
  })
  const news: NewsItem[] = []

  extracted.items.forEach((raw, index) => {
    const fieldContext: HtmlFieldContext = {
      paramLabels: loaderContext.paramLabels,
      index,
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
    items: sortedNews,
    metadata: metadata
      ? resolveHtmlMetadata(extracted.metadata ?? {}, metadata, {
          paramLabels: loaderContext.paramLabels,
          index: 0,
          params: loaderContext.params ?? {},
          requestUrl: url,
        })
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
  const extracted: Record<string, unknown> = {}
  const directEntries = entries.filter(entry => entry.path[0] !== "info" || entry.path[2] !== "fields")
  // WHY: extract every field before resolving any template, so scope.item is complete and output is independent of field order.
  for (const entry of directEntries) {
    setPath(extracted, entry.path, raw[fieldKey(entry.path)])
  }

  const resolved: Record<string, unknown> = {}
  for (const entry of directEntries) {
    setPath(resolved, entry.path, resolveField(entry, extracted, context))
  }
  return resolved
}

function getPath(value: Record<string, unknown>, path: readonly string[]): unknown {
  let current: unknown = value
  for (const key of path) {
    if (!current || typeof current !== "object") return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return current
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
