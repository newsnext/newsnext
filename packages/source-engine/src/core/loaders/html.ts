import type { FeedLoaderOutput, FeedMetadata, FeedTemplateVars, HtmlField, HtmlFieldConfig, HtmlTraversal, NewsItem } from "@newsnext/sdk/models"
import type { HtmlLoaderOptions } from "@newsnext/sdk/source"
import type { LoaderContext } from "@newsnext/source-engine/types"
import type * as cheerio from "cheerio/slim"
import type { AnyNode } from "domhandler"
import { scriptHost } from "@newsnext/shared/script-host"
import { informationFieldEntries } from "@newsnext/shared/utils"
import { load } from "cheerio/slim"
import { applyFieldTransforms, validateFieldTransforms } from "../field-transforms"
import {
  compileFeedTemplate,
  createFeedTemplateScope,
} from "../template"
import {
  applyInfoVisibility,
  isCompleteLoaderFieldGroup,
  normalizeLoaderMetadata,
  normalizeLoaderNestedValue,
  requestLoaderResponse,
  sortLoaderItemsByTimestamp,
} from "./shared"

const MAX_SELECTED_ITEMS = 2_000 // WHY: cap DOM selection before per-item work; truncating here avoids OOM on huge pages.
const fieldTemplates = new WeakMap<HtmlFieldConfig, ReturnType<typeof compileFeedTemplate>>()

interface HtmlFieldContext {
  vars: FeedTemplateVars
  index: number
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

function extractField(
  $: cheerio.CheerioAPI,
  element: AnyNode,
  config: HtmlFieldConfig,
): unknown {
  const target = selectTarget($, element, config)
  const values = config.all
    ? target.toArray().map(node => extractNodeValue($, $(node), config))
    : [extractNodeValue($, target.first(), config)]
  const value = config.all
    ? values.filter((entry): entry is string => entry !== undefined).join(config.separator ?? "")
    : values[0]

  return value
}

function selectTarget(
  $: cheerio.CheerioAPI,
  element: AnyNode,
  config: HtmlFieldConfig,
): cheerio.Cheerio<AnyNode> {
  const initialRoot = config.scope === "document" ? $.root() : $(element)
  const traversals = config.traverse
    ? (Array.isArray(config.traverse) ? config.traverse : [config.traverse])
    : []
  const root = traversals.reduce<cheerio.Cheerio<AnyNode>>(
    (current, traversal) => traverse(current, traversal),
    initialRoot,
  )
  const selectors = typeof config.select === "string"
    ? [config.select]
    : config.select ?? [""]

  for (const selector of selectors) {
    const target = selector ? root.find(selector) : root
    if (target.length > 0) return target
  }

  return root.slice(0, 0)
}

function traverse(
  element: cheerio.Cheerio<AnyNode>,
  traversal: HtmlTraversal,
): cheerio.Cheerio<AnyNode> {
  switch (traversal.type) {
    case "closest":
      return element.closest(traversal.selector)
    case "next":
      return traversal.selector
        ? element.next(traversal.selector)
        : element.next()
    case "parent":
      return element.parent()
    case "previous":
      return traversal.selector
        ? element.prev(traversal.selector)
        : element.prev()
    case "siblings":
      return traversal.selector
        ? element.siblings(traversal.selector)
        : element.siblings()
  }
}

function extractNodeValue(
  $: cheerio.CheerioAPI,
  target: cheerio.Cheerio<AnyNode>,
  config: HtmlFieldConfig,
): string | undefined {
  if (target.length === 0) return undefined
  if (config.attr) return target.attr(config.attr)

  switch (config.content) {
    case "html":
      return target.html() ?? undefined
    case "outerHtml":
      return $.html(target)
    case "text":
    case undefined:
      if (config.brSeparator === undefined) {
        return target.text().trim() || undefined
      }
      return target
        .clone()
        .find("br")
        .replaceWith(config.brSeparator)
        .end()
        .text()
        .trim() || undefined
  }
}

function resolveField(
  entry: FieldEntry,
  extractedFields: Record<string, unknown>,
  context: HtmlFieldContext,
): unknown {
  const value = applyFieldTransforms(getPath(extractedFields, entry.path), entry.config.transform, context.requestUrl)
  if (!entry.config.template) return value

  return getHtmlFieldTemplate(entry).render(
    createFeedTemplateScope(context.vars, {
      index: context.index,
      item: extractedFields,
      params: context.params,
      request: {
        url: context.requestUrl,
      },
      value: value ?? null,
    }),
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
  loaderContext: LoaderContext = {},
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
    html = scriptHost().decodeText(data, decoding)
  } else {
    html = await response.text()
  }

  const $ = load(html)
  // WHY: no items selector means "no rows", not an error; validateFeedLoaderOutput downstream decides if empty fails.
  const items = itemsSelect
    ? $(itemsSelect).toArray().slice(0, MAX_SELECTED_ITEMS)
    : []
  const entries = collectFieldEntries(fields)
  const news: NewsItem[] = []

  items.forEach((element, index) => {
    const fieldContext: HtmlFieldContext = {
      vars: loaderContext.vars ?? {},
      index,
      params: loaderContext.params ?? {},
      requestUrl: url,
    }
    const resolvedItem = extractAndResolveFields(
      $,
      element,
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

    if (fields.info) item.info = resolveHtmlInfo($, element, fields.info, fieldContext, item.info) as NewsItem["info"]
    applyInfoVisibility(item as unknown as Record<string, unknown>, fields)
    news.push(item)
  })

  const sortedNews = sortLoaderItemsByTimestamp(news, options.sortByTimestamp)
  return {
    items: sortedNews,
    metadata: metadata
      ? resolveHtmlMetadata($, metadata, {
          vars: loaderContext.vars ?? {},
          index: 0,
          params: loaderContext.params ?? {},
          requestUrl: url,
        })
      : undefined,
  }
}

function resolveHtmlMetadata(
  $: cheerio.CheerioAPI,
  metadata: NonNullable<HtmlLoaderOptions["metadata"]>,
  context: HtmlFieldContext,
): FeedMetadata | undefined {
  const root = $.root().get(0)
  if (!root) return undefined

  const resolved = extractAndResolveFields(
    $,
    root,
    collectMetadataEntries(metadata),
    context,
  )
  if (metadata.info) resolved.info = resolveHtmlInfo($, root, metadata.info, context, resolved.info as Record<string, unknown>)
  applyInfoVisibility(resolved, metadata)
  return normalizeLoaderMetadata(resolved)
}

function extractAndResolveFields(
  $: cheerio.CheerioAPI,
  root: AnyNode,
  entries: readonly FieldEntry[],
  context: HtmlFieldContext,
): Record<string, unknown> {
  const extracted: Record<string, unknown> = {}
  const directEntries = entries.filter(entry => entry.path[0] !== "info" || entry.path[2] !== "fields")
  // WHY: extract every field before resolving any template, so scope.item is complete and output is independent of field order.
  for (const entry of directEntries) {
    setPath(extracted, entry.path, extractField($, root, entry.config))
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

function resolveHtmlInfo($: cheerio.CheerioAPI, root: AnyNode, fields: NonNullable<HtmlLoaderOptions["fields"]["info"]>, context: HtmlFieldContext, initial: Record<string, unknown> = {}): Record<string, unknown> {
  const info = { ...initial }
  for (const [key, field] of Object.entries(fields)) {
    if (!field || typeof field !== "object" || !("items" in field) || !("fields" in field)) continue
    const entries = Object.entries(field.fields).map(([part, leaf]) => createFieldEntry([part], leaf))
    info[key] = $(root).find(field.items).toArray().slice(0, 200).map(node => extractAndResolveFields($, node, entries, context))
  }
  return info
}
