import type { FeedLoaderOutput, FeedMetadata, FeedParamSchemaMap, NewsItem } from "@newsnext/sdk/models"
import type { JsonField, JsonFieldConfig, JsonLoaderOptions, LoaderFields } from "@newsnext/sdk/source"
import type { LoaderContext, SourceRuntime } from "@newsnext/source-engine/types"
import { compile, search } from "@jmespath-community/jmespath"
import { LRUCache } from "@newsnext/shared/memory-cache"
import { informationFieldEntries } from "../information"
import {
  compileFeedTemplate,
} from "../templates/index"
import { parseEmbeddedJson } from "./embedded-json"
import { applyFieldTransforms, validateFieldTransforms } from "./field-transforms"
import {
  completeLoaderInformation,
  completeLoaderItem,
  isCompleteLoaderFieldGroup,
  normalizeLoaderMetadata,
  requestLoaderResponse,
  resolveLoaderGroup,
  sortLoaderItemsByTimestamp,
} from "./shared"

const MAX_EXPRESSION_LENGTH = 2_000
const validatedExpressions = new LRUCache<string, true>({ max: 256 })
const blockedExpressionNames = new Set(["__proto__", "constructor", "prototype"])
// WHY: every number (including 0) is truthy in JMESPath; authors must compare numeric flags explicitly (e.g. `[?is_ad != `1`]`).
const fieldTemplates = new WeakMap<JsonFieldConfig, ReturnType<typeof compileFeedTemplate>>()

interface JsonFieldContext {
  paramLabels?: Record<string, string>
  params: Record<string, unknown>
  requestUrl: string
}

interface JsonTemplateContext extends JsonFieldContext {
  slot: "field" | "jsonField"
}

interface JsonFieldEntry {
  field: JsonField
  htmlOutput: boolean
  path: readonly string[]
}

export function compileJsonLoader(
  options: Pick<JsonLoaderOptions, "items" | "fields" | "metadata">,
  location: string,
  params?: FeedParamSchemaMap,
): void {
  if (options.items !== undefined) validateJsonExpressionAt(options.items, `${location}.items`)
  for (const group of ["fields", "metadata"] as const) {
    for (const [key, field] of Object.entries(options[group]?.info ?? {})) {
      if (typeof field === "object" && "items" in field && "fields" in field)
        validateJsonExpressionAt(field.items, `${location}.${group}.info.${key}.items`)
    }
  }
  compileJsonFields(collectJsonFields(options.fields), `${location}.fields`, "jsonField", params)
  compileJsonFields(collectJsonMetadata(options.metadata), `${location}.metadata`, "field", params)
}

function compileJsonFields(entries: readonly JsonFieldEntry[], location: string, slot: "field" | "jsonField", params?: FeedParamSchemaMap): void {
  for (const { field, htmlOutput, path } of entries) {
    const fieldLocation = `${location}.${path.join(".")}`
    if (typeof field === "string") {
      validateJsonExpressionAt(field, fieldLocation)
      continue
    }
    if (field.select !== undefined) validateJsonExpressionAt(field.select, `${fieldLocation}.select`)
    validateFieldTransforms(field.transform, `${fieldLocation}.transform`)
    if (!field.template) continue
    fieldTemplates.set(field, compileFeedTemplate(field.template, {
      location: `${fieldLocation}.template`,
      output: htmlOutput ? "html" : "plain",
      slot: path[0] === "info" && path[2] === "fields" ? "jsonField" : slot,
      params,
    }))
  }
}

function validateJsonExpressionAt(expression: string, location: string): void {
  try {
    validateJsonExpression(expression)
  } catch (error) {
    const detail = error instanceof Error ? `: ${error.message}` : ""
    throw new Error(`Invalid JMESPath expression at ${location}${detail}`, { cause: error })
  }
}

function collectJsonMetadata(metadata: JsonLoaderOptions["metadata"]): JsonFieldEntry[] {
  return Object.entries(metadata ?? {}).flatMap(([key, field]) => informationFieldEntries<JsonField>(key, field).map(entry => ({ ...entry, htmlOutput: false })))
}

function selectJson(value: unknown, expression: string): unknown {
  validateJsonExpression(expression)
  return search(value, expression)
}

export function validateJsonExpression(expression: string): void {
  if (validatedExpressions.has(expression)) return
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`JMESPath expression exceeds ${MAX_EXPRESSION_LENGTH} characters`)
  }

  const compiled = compile(expression)
  assertSafeExpression(compiled)
  validatedExpressions.set(expression, true)
}

function assertSafeExpression(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(assertSafeExpression)
    return
  }
  if (!value || typeof value !== "object") {
    return
  }

  const node = value as Record<string, unknown>
  if (typeof node.name === "string" && blockedExpressionNames.has(node.name)) {
    throw new Error(`JMESPath property "${node.name}" is not allowed`)
  }
  Object.values(node).forEach(assertSafeExpression)
}

function resolveValue(
  item: unknown,
  context: JsonTemplateContext,
  field: JsonField,
  escapeTemplateValues = false,
): unknown {
  if (typeof field === "string") {
    return selectJson(item, field)
  }

  const selected = applyFieldTransforms(
    field.select === undefined ? item : selectJson(item, field.select),
    field.transform,
    context.requestUrl,
  )
  if (!field.template) {
    return selected
  }

  const { slot } = context
  return getJsonFieldTemplate(field, escapeTemplateValues, slot).render(
    {
      ...(slot === "jsonField" ? { item } : {}),
      feed: {
        params: context.params,
        paramLabels: context.paramLabels,
      },
      request: {
        url: context.requestUrl,
      },
      field: { value: selected ?? null },
    },
  )
}

function collectJsonFields(
  fields: JsonLoaderOptions["fields"],
): JsonFieldEntry[] {
  const entries: JsonFieldEntry[] = [
    ...informationFieldEntries<JsonField>("title", fields.title).map(entry => ({ ...entry, htmlOutput: false })),
    { field: fields.url, htmlOutput: false, path: ["url"] },
  ]

  if (fields.id) entries.push({ field: fields.id, htmlOutput: false, path: ["id"] })
  if (fields.publishedAt) {
    entries.push({ field: fields.publishedAt, htmlOutput: false, path: ["publishedAt"] })
  }
  collectNestedJsonFields(entries, fields, ["info", "stats", "mark", "content"])
  return entries
}

function collectNestedJsonFields(
  entries: JsonFieldEntry[],
  fields: LoaderFields<JsonField>,
  groups: readonly (keyof LoaderFields<JsonField>)[],
): void {
  for (const group of groups) {
    const value = fields[group]
    if (!value) continue
    for (const entry of informationFieldEntries<JsonField>(group, value)) entries.push({ ...entry, htmlOutput: group === "content" && entry.path[1] === "html" })
  }
}

function getJsonFieldTemplate(
  field: JsonFieldConfig,
  htmlOutput: boolean,
  slot: "field" | "jsonField",
): ReturnType<typeof compileFeedTemplate> {
  const cached = fieldTemplates.get(field)
  const output = htmlOutput ? "html" : "plain"
  if (cached?.slot === slot && cached.output === output) return cached

  const compiled = compileFeedTemplate(field.template ?? "", {
    location: "JSON field template",
    output,
    slot,
  })
  fieldTemplates.set(field, compiled)
  return compiled
}

export function resolveJsonMetadata(
  json: unknown,
  metadata: JsonLoaderOptions["metadata"],
  context: JsonFieldContext,
): FeedMetadata | undefined {
  const metadataContext: JsonTemplateContext = { ...context, slot: "field" }
  return normalizeLoaderMetadata(Object.fromEntries(
    Object.entries(metadata ?? {}).flatMap(([key, field]) => (
      field === undefined
        ? []
        : [[key, key === "info"
            ? resolveJsonInfo(json, metadataContext, field as NonNullable<LoaderFields<JsonField>["info"]>)
            : key === "title" ? resolveJsonTitle(json, metadataContext, field as LoaderFields<JsonField>["title"]) : resolveValue(json, metadataContext, field as JsonField)]]
    )),
  ))
}

function resolveJsonTitle(item: unknown, context: JsonTemplateContext, fields: LoaderFields<JsonField>["title"]): unknown {
  return Array.isArray(fields)
    ? fields.flatMap<unknown>((part) => {
        if (typeof part === "object" && "name" in part) {
          const entity = Object.fromEntries(Object.entries(part).map(([key, field]) => [key, resolveEntityField(key, item, context, field)]))
          return entity.name ? [entity] : []
        }
        const text = resolveValue(item, context, part)
        return text === undefined || text === null || text === "" ? [] : [String(text)]
      })
    : resolveValue(item, context, fields)
}

export async function loadJson(
  options: JsonLoaderOptions,
  loaderContext: LoaderContext,
  extractHtml: SourceRuntime["extractHtml"],
): Promise<FeedLoaderOutput> {
  const { url, items: itemsSelect, fields, metadata } = options
  const json = await readJson(options, loaderContext, extractHtml)

  const metadataContext: JsonFieldContext = {
    paramLabels: loaderContext.paramLabels,
    params: loaderContext.params ?? {},
    requestUrl: url,
  }
  const selectedItems = itemsSelect ? selectJson(json, itemsSelect) : json

  if (!Array.isArray(selectedItems)) {
    // WHY: a missing items path is a config mismatch, not a fetch error; return empty so metadata still resolves.
    return {
      items: [],
      metadata: metadata
        ? completeLoaderInformation(resolveJsonMetadata(json, metadata, metadataContext), loaderContext.resolveField)
        : undefined,
    }
  }

  const fieldContext: JsonTemplateContext = { ...metadataContext, slot: "jsonField" }
  const news: NewsItem[] = selectedItems.map((item) => {
    const titleValue = resolveJsonTitle(item, fieldContext, fields.title)
    const itemUrlValue = resolveValue(item, fieldContext, fields.url)

    // WHY: skip title-less/URL-less rows silently; one malformed record must not fail the whole response.
    if (!titleValue || (Array.isArray(titleValue) && !titleValue.length) || !itemUrlValue) return null

    const newsItem: NewsItem = {
      title: (Array.isArray(titleValue) ? titleValue : [String(titleValue)]) as NewsItem["title"],
      url: String(itemUrlValue),
    }

    if (fields.id) {
      const id = resolveValue(item, fieldContext, fields.id)
      if (id !== undefined && id !== null && id !== "") newsItem.id = String(id)
    }
    assignResolvedJsonFields(newsItem, fields, item, fieldContext)

    return newsItem
  }).filter((i): i is NewsItem => i !== null)

  const sortedNews = sortLoaderItemsByTimestamp(news, options.sortByTimestamp)
  return {
    items: sortedNews.map(item => completeLoaderItem(item, loaderContext.resolveField)),
    metadata: metadata ? completeLoaderInformation(resolveJsonMetadata(json, metadata, metadataContext), loaderContext.resolveField) : undefined,
  }
}

function assignResolvedJsonFields(
  newsItem: NewsItem,
  fields: LoaderFields<JsonField>,
  input: unknown,
  context: JsonTemplateContext,
): void {
  if (fields.publishedAt) {
    const value = resolveValue(input, context, fields.publishedAt)
    const timestamp = value === undefined || value === null || value === "" ? undefined : Number(value)
    if (timestamp !== undefined && Number.isFinite(timestamp)) newsItem.publishedAt = timestamp
  }
  for (const group of ["info", "stats", "mark", "content"] as const) {
    const fieldGroup = fields[group]
    if (!fieldGroup) continue
    const resolved = group === "info" ? resolveJsonInfo(input, context, fieldGroup as NonNullable<LoaderFields<JsonField>["info"]>) : resolveLoaderGroup(group, fieldGroup, (field, key) => resolveValue(input, context, field as JsonField, group === "content" && key === "html"))
    if (isCompleteLoaderFieldGroup(group, resolved)) Object.assign(newsItem, { [group]: resolved })
  }
}

function resolveJsonInfo(input: unknown, context: JsonTemplateContext, fields: NonNullable<LoaderFields<JsonField>["info"]>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => {
    if (typeof field === "object" && "items" in field && "fields" in field) {
      const items = selectJson(input, field.items)
      const itemContext: JsonTemplateContext = { ...context, slot: "jsonField" }
      return [key, Array.isArray(items) ? items.slice(0, 200).map(item => Object.fromEntries(Object.entries(field.fields).map(([part, leaf]) => [part, resolveEntityField(part, item, itemContext, leaf)]))) : []]
    }
    if (typeof field === "object" && ("name" in field || "value" in field)) {
      return [key, Object.fromEntries(Object.entries(field).map(([part, leaf]) => [part, part === "hidden" ? leaf : resolveEntityField(part, input, context, leaf as JsonField)]))]
    }
    return [key, resolveValue(input, context, field as JsonField)]
  }))
}

function resolveEntityField(part: string, input: unknown, context: JsonTemplateContext, field: JsonField): unknown {
  // Missing upstream IDs must not become a shared "platform:entity:" identity.
  if (["id", "url", "icon"].includes(part) && typeof field === "object" && field.select !== undefined) {
    const selected = selectJson(input, field.select)
    if (selected === undefined || selected === null || selected === "") return undefined
  }
  return resolveValue(input, context, field)
}

type JsonRequest = Pick<JsonLoaderOptions, "url" | "embeddedJson" | "items"> & import("@newsnext/sdk/source").LoaderRequestOptions
async function readJson(options: JsonRequest, loaderContext: LoaderContext, extractHtml: SourceRuntime["extractHtml"]): Promise<unknown> {
  const response = await requestLoaderResponse(options, loaderContext)
  return options.embeddedJson
    ? parseEmbeddedJson(await response.text(), options.embeddedJson, extractHtml)
    : await response.json()
}

export function compileJsonProjection(fields: Record<string, JsonField>, items: string | undefined, params: FeedParamSchemaMap) {
  if (items) validateJsonExpressionAt(items, "loader.items")
  const entries = Object.entries(fields).map(([name, field]) => ({ path: [name], field, htmlOutput: false }))
  compileJsonFields(entries, "loader.fields", "jsonField", params)
  return async (options: JsonRequest, context: LoaderContext, runtime: SourceRuntime) => {
    const json = await readJson(options, context, runtime.extractHtml)
    const scope = { slot: "jsonField" as const, params: context.params ?? {}, paramLabels: context.paramLabels, requestUrl: options.url }
    const project = (item: unknown) => Object.fromEntries(entries.map(({ path, field }) => [path[0], resolveValue(item, scope, field)]))
    if (!items) return project(json)
    const selected = selectJson(json, items)
    return { items: Array.isArray(selected) ? selected.map(project) : [] }
  }
}
