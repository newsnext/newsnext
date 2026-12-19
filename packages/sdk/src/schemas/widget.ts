import * as Type from "typebox"
import { COLORS } from "@newsnext/shared/theme"
import { identifier, nonBlank, schemaRef, strictObject } from "./common"
import { execRules, feedSecret, networkRule } from "./feed"
import { extractionDefs } from "./source-fields"
import { loaderDefs, widgetFieldLoaders } from "./source-loaders"
import { widgetParamsDefinition } from "./params"

const widgetQuery = Type.Union([
  strictObject({ type: Type.Literal("file"), path: Type.String({ minLength: 1 }) }),
  strictObject({
    type: Type.Literal("latest"),
    keyword: Type.Optional(nonBlank()),
    deduplicateBy: Type.Optional(nonBlank()),
    direction: Type.Optional(Type.Union([Type.Literal("asc"), Type.Literal("desc")])),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
    orderBy: Type.Optional(Type.Literal("publishedAt")),
    window: Type.Optional(Type.String()),
  }),
  strictObject({
    type: Type.Literal("search"),
    keyword: nonBlank(),
    boardIds: Type.Optional(Type.Array(nonBlank())),
    cardIds: Type.Optional(Type.Array(nonBlank())),
    deduplicateBy: Type.Optional(nonBlank()),
    direction: Type.Optional(Type.Union([Type.Literal("asc"), Type.Literal("desc")])),
    from: Type.Optional(Type.Integer({ minimum: 0 })),
    to: Type.Optional(Type.Integer({ minimum: 0 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
    searchIn: Type.Optional(Type.Union([Type.Literal("title"), Type.Literal("fullText")])),
    window: Type.Optional(Type.String()),
  }),
])

const size = {
  width: Type.Optional(Type.Integer({ minimum: 2, maximum: 12 })),
  height: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
}

const widgetView = Type.Union([
  strictObject({ ...size, entry: Type.String({ minLength: 1, pattern: "\\.html$" }) }),
  strictObject({
    ...size,
    preset: Type.Literal("live-card"),
    query: Type.Optional(identifier()),
    presentation: Type.Optional(Type.Union([Type.Literal("ranking"), Type.Literal("list")])),
  }),
  strictObject({
    ...size,
    preset: Type.Literal("word-cloud"),
    query: Type.Optional(identifier()),
    label: Type.Optional(Type.String({ minLength: 1, maxLength: 100, pattern: "\\S" })),
    value: Type.Optional(Type.String({ minLength: 1, maxLength: 100, pattern: "\\S" })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
    sort: Type.Optional(Type.Union([
      Type.Literal("none"),
      Type.Literal("asc"),
      Type.Literal("desc"),
    ])),
  }),
])

const interval = Type.String({ pattern: "^[1-9][0-9]*(s|m|h|d)$" })
export const widgetTriggersDefinition = strictObject({
  visible: Type.Optional(strictObject({ interval: Type.Optional(interval) })),
  schedule: Type.Optional(Type.Array(strictObject({
    cron: Type.String({ minLength: 9, maxLength: 256, pattern: "^\\S+(?:\\s+\\S+){4}$" }),
    timezone: nonBlank(),
  }), { minItems: 1, maxItems: 16 })),
  data_changed: Type.Optional(strictObject({ cards: Type.Optional(Type.Array(identifier(), { uniqueItems: true })) })),
  manual: Type.Optional(strictObject({})),
})

const queries = Type.Record(identifier(), widgetQuery, { additionalProperties: false, minProperties: 1 })

const sharedLoaders = [
  strictObject({ type: Type.Literal("history"), queries }),
  strictObject({ ...loaderDefs.customLoader.properties, queries: Type.Optional(queries) }),
  loaderDefs.rssLoader,
]
const liveCard = { required: ["view"], properties: { view: { required: ["preset"], properties: { preset: { const: "live-card" } } } } }
const loaderOptions = (...names: string[]) => ({
  properties: { loader: { anyOf: [schemaRef("sharedLoader"), ...names.map(schemaRef)] } },
})

export const widgetManifestDefinition = Type.Object({
  title: nonBlank(),
  icon: Type.Optional(Type.String({ pattern: "^([.]/)?[a-zA-Z0-9_/-]+[.](png|webp|jpg|jpeg|svg)$" })),
  on: Type.Optional(widgetTriggersDefinition),
  actions: Type.Optional(Type.Record(identifier(), loaderDefs.customLoader.properties.load, { additionalProperties: false, maxProperties: 64 })),
  color: Type.Optional(Type.Union(COLORS.map(color => Type.Literal(color)))),
  params: Type.Optional(widgetParamsDefinition),
  baseUrl: Type.Optional(nonBlank()),
  exec: execRules,
  network: Type.Optional(Type.Array(networkRule, { maxItems: 32 })),
  secrets: Type.Optional(Type.Array(feedSecret)),
  loader: Type.Optional(Type.Object({}, { additionalProperties: true })),
  view: Type.Optional(widgetView),
}, {
  $defs: {
    ...extractionDefs,
    sharedLoader: Type.Union(sharedLoaders),
    widgetJson: widgetFieldLoaders[0],
    widgetHtml: widgetFieldLoaders[1],
    jsonLoader: loaderDefs.jsonLoader,
    htmlLoader: loaderDefs.htmlLoader,
  },
  allOf: [{
    if: { required: ["actions"] },
    then: { required: ["view"], properties: { view: { required: ["entry"] } } },
  }],
  if: liveCard,
  then: loaderOptions("jsonLoader", "htmlLoader"),
  else: loaderOptions("widgetJson", "widgetHtml", "jsonLoader", "htmlLoader"),
  additionalProperties: false,
  anyOf: [{ required: ["loader"] }, { required: ["view"], not: { required: ["on"] } }],
})
