import type { FeedLoaderOutput, FeedMetadata, FeedTemplateVars, NewsItem } from "@newsnext/sdk/models"
import type { JsonField, JsonFieldConfig, JsonLoaderOptions, LoaderFields } from "@newsnext/sdk/source"
import type { LoaderContext } from "@newsnext/source-engine/types"
import { LRUCache } from "@newsnext/shared/memory-cache"
import * as jmespath from "jmespath"
import { informationFieldEntries } from "../feed/information-fields"
import {
  compileFeedTemplate,
  createFeedTemplateScope,
} from "../templates/index"
import { parseEmbeddedJson } from "./embedded-json"
import { applyFieldTransforms, validateFieldTransforms } from "./field-transforms"
import {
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
const jmespathCompiler = jmespath as typeof jmespath & {
  compile: (expression: string) => unknown
}

interface JsonFieldContext {
  vars: FeedTemplateVars
  json: unknown
  index: number
  params: Record<string, unknown>
  requestUrl: string
}

interface JsonFieldEntry {
  field: JsonField
  htmlOutput: boolean
  path: readonly string[]
}

export function compileJsonLoaderTemplates(
  options: Pick<JsonLoaderOptions, "fields" | "metadata">,
  location: string,
): void {
  compileJsonTemplates(collectJsonFields(options.fields), `${location}.fields`)
  compileJsonTemplates(collectJsonMetadata(options.metadata), `${location}.metadata`)
}

function compileJsonTemplates(entries: readonly JsonFieldEntry[], location: string): void {
  for (const { field, htmlOutput, path } of entries) {
    if (typeof field === "string") continue
    validateFieldTransforms(field.transform, `${location}.${path.join(".")}.transform`)
    if (!field.template) continue
    fieldTemplates.set(field, compileFeedTemplate(field.template, {
      location: `${location}.${path.join(".")}.template`,
      output: htmlOutput ? "html" : "plain",
      slot: "jsonField",
    }))
  }
}

function collectJsonMetadata(metadata: JsonLoaderOptions["metadata"]): JsonFieldEntry[] {
  return Object.entries(metadata ?? {}).flatMap(([key, field]) => informationFieldEntries<JsonField>(key, field).map(entry => ({ ...entry, htmlOutput: false })))
}

function selectJson(value: unknown, expression: string): unknown {
  validateJsonExpression(expression)
  return jmespath.search(value, expression)
}

export function validateJsonExpression(expression: string): void {
  if (validatedExpressions.has(expression)) return
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`JMESPath expression exceeds ${MAX_EXPRESSION_LENGTH} characters`)
  }

  const compiled = jmespathCompiler.compile(expression)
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
  context: JsonFieldContext,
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

  return getJsonFieldTemplate(field, escapeTemplateValues).render(
    createFeedTemplateScope(context.vars, {
      index: context.index,
      item,
      params: context.params,
      request: {
        url: context.requestUrl,
      },
      response: {
        json: context.json,
      },
      value: selected ?? null,
    }),
  )
}

function collectJsonFields(
  fields: JsonLoaderOptions["fields"],
): JsonFieldEntry[] {
  const entries: JsonFieldEntry[] = [
    ...informationFieldEntries<JsonField>("title", fields.title).map(entry => ({ ...entry, htmlOutput: false })),
    { field: fields.url, htmlOutput: false, path: ["url"] },
  ]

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
): ReturnType<typeof compileFeedTemplate> {
  const cached = fieldTemplates.get(field)
  if (cached) return cached

  const compiled = compileFeedTemplate(field.template ?? "", {
    location: "JSON field template",
    output: htmlOutput ? "html" : "plain",
    slot: "jsonField",
  })
  fieldTemplates.set(field, compiled)
  return compiled
}

export function resolveJsonMetadata(
  json: unknown,
  metadata: JsonLoaderOptions["metadata"],
  context: JsonFieldContext,
): FeedMetadata | undefined {
  return normalizeLoaderMetadata(Object.fromEntries(
    Object.entries(metadata ?? {}).flatMap(([key, field]) => (
      field === undefined
        ? []
        : [[key, key === "info"
            ? resolveJsonInfo(json, context, field as NonNullable<LoaderFields<JsonField>["info"]>)
            : key === "title" ? resolveJsonTitle(json, context, field as LoaderFields<JsonField>["title"]) : resolveValue(json, context, field as JsonField)]]
    )),
  ))
}

function resolveJsonTitle(item: unknown, context: JsonFieldContext, fields: LoaderFields<JsonField>["title"]): unknown {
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
  loaderContext: LoaderContext = {},
): Promise<FeedLoaderOutput> {
  const { url, items: itemsSelect, fields, metadata } = options
  const response = await requestLoaderResponse(options, loaderContext)
  const json: unknown = options.embeddedJson
    ? parseEmbeddedJson(await response.text(), options.embeddedJson)
    : await response.json()

  const metadataContext: JsonFieldContext = {
    vars: loaderContext.vars ?? {},
    json,
    index: 0,
    params: loaderContext.params ?? {},
    requestUrl: url,
  }
  const selectedItems = itemsSelect ? selectJson(json, itemsSelect) : json

  if (!Array.isArray(selectedItems)) {
    // WHY: a missing items path is a config mismatch, not a fetch error; return empty so metadata still resolves.
    return {
      items: [],
      metadata: metadata
        ? resolveJsonMetadata(json, metadata, metadataContext)
        : undefined,
    }
  }

  const news: NewsItem[] = selectedItems.map((item, index) => {
    const fieldContext: JsonFieldContext = {
      vars: loaderContext.vars ?? {},
      json,
      index,
      params: loaderContext.params ?? {},
      requestUrl: url,
    }
    const titleValue = resolveJsonTitle(item, fieldContext, fields.title)
    const itemUrlValue = resolveValue(item, fieldContext, fields.url)

    // WHY: skip title-less/URL-less rows silently; one malformed record must not fail the whole response.
    if (!titleValue || (Array.isArray(titleValue) && !titleValue.length) || !itemUrlValue) return null

    const newsItem: NewsItem = {
      title: (Array.isArray(titleValue) ? titleValue : [String(titleValue)]) as NewsItem["title"],
      url: String(itemUrlValue),
    }

    assignResolvedJsonFields(newsItem, fields, item, fieldContext)

    return newsItem
  }).filter((i): i is NewsItem => i !== null)

  const sortedNews = sortLoaderItemsByTimestamp(news, options.sortByTimestamp)
  return {
    items: sortedNews,
    metadata: metadata ? resolveJsonMetadata(json, metadata, metadataContext) : undefined,
  }
}

function assignResolvedJsonFields(
  newsItem: NewsItem,
  fields: LoaderFields<JsonField>,
  input: unknown,
  context: JsonFieldContext,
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

function resolveJsonInfo(input: unknown, context: JsonFieldContext, fields: NonNullable<LoaderFields<JsonField>["info"]>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => {
    if (typeof field === "object" && "items" in field && "fields" in field) {
      const items = selectJson(input, field.items)
      return [key, Array.isArray(items) ? items.slice(0, 200).map(item => Object.fromEntries(Object.entries(field.fields).map(([part, leaf]) => [part, resolveEntityField(part, item, context, leaf)]))) : []]
    }
    if (typeof field === "object" && ("name" in field || "value" in field)) {
      return [key, Object.fromEntries(Object.entries(field).map(([part, leaf]) => [part, part === "hidden" ? leaf : resolveEntityField(part, input, context, leaf as JsonField)]))]
    }
    return [key, resolveValue(input, context, field as JsonField)]
  }))
}

function resolveEntityField(part: string, input: unknown, context: JsonFieldContext, field: JsonField): unknown {
  // Missing upstream IDs must not become a shared "platform:entity:" identity.
  if (["id", "url", "icon"].includes(part) && typeof field === "object" && field.select !== undefined) {
    const selected = selectJson(input, field.select)
    if (selected === undefined || selected === null || selected === "") return undefined
  }
  return resolveValue(input, context, field)
}
