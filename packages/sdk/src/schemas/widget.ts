import * as Type from "typebox"
import { COLORS } from "@newsnext/shared/theme"
import { FEED_TYPES } from "../values/feed.js"
import { identifier, nonBlank, strictObject } from "./common"
import { execRules, feedSecret, networkRules } from "./feed"
import { loaderDefs } from "./source-loaders"
import { widgetParamsDefinition } from "./params"

const widgetQuery = Type.Union([
  strictObject({ type: Type.Literal("file"), path: Type.String({ minLength: 1 }) }),
  strictObject({
    type: Type.Literal("latest"),
    keyword: Type.Optional(nonBlank()),
    deduplicateBy: Type.Optional(nonBlank()),
    direction: Type.Optional(Type.Union([Type.Literal("asc"), Type.Literal("desc")])),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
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

export const widgetWidth = Type.Integer({ minimum: 2, maximum: 12 })
export const widgetHeight = Type.Integer({ minimum: 1, maximum: 100 })
export const widgetColor = Type.Enum(COLORS)
export const widgetLiveCardView = strictObject({
  preset: Type.Literal("live-card"),
  query: Type.Optional(identifier()),
  type: Type.Optional(Type.Enum(FEED_TYPES)),
})

const size = { width: Type.Optional(widgetWidth), height: Type.Optional(widgetHeight) }
const widgetView = Type.Union([
  strictObject({ ...size, entry: Type.Literal("view.js") }),
  strictObject({ ...size, ...widgetLiveCardView.properties }),
])

const interval = Type.String({ pattern: "^[1-9][0-9]*(s|m|h|d)$" })
export const widgetTriggersDefinition = strictObject({
  visible: Type.Optional(strictObject({ interval: Type.Optional(interval) })),
  schedule: Type.Optional(Type.Array(strictObject({
    cron: Type.String({ minLength: 9, maxLength: 256, pattern: "^\\S+(?:\\s+\\S+){4}$" }),
    timezone: nonBlank(),
  }), { minItems: 1, maxItems: 16 })),
  data_changed: Type.Optional(strictObject({ cards: Type.Optional(Type.Array(identifier(), { uniqueItems: true })) })),
})

const queries = Type.Record(identifier(), widgetQuery, { additionalProperties: false, minProperties: 1 })

const widgetLoader = Type.Union([
  strictObject({ type: Type.Literal("history"), queries }),
  strictObject({ ...loaderDefs.customLoader.properties, queries: Type.Optional(queries) }),
])

export const widgetManifestDefinition = Type.Object({
  title: nonBlank(),
  icon: Type.Optional(Type.String({ pattern: "^([.]/)?[a-zA-Z0-9_/-]+[.](png|webp|jpg|jpeg|svg)$" })),
  on: Type.Optional(widgetTriggersDefinition),
  actions: Type.Optional(Type.Record(identifier(), loaderDefs.customLoader.properties.load, { additionalProperties: false, maxProperties: 64 })),
  color: Type.Optional(widgetColor),
  params: Type.Optional(widgetParamsDefinition),
  baseUrl: Type.Optional(nonBlank()),
  exec: execRules,
  network: Type.Optional(networkRules),
  secrets: Type.Optional(Type.Array(feedSecret)),
  loader: Type.Optional(widgetLoader),
  view: Type.Optional(widgetView),
}, {
  allOf: [{
    if: { required: ["actions"] },
    then: { required: ["view"], properties: { view: { required: ["entry"] } } },
  }],
  additionalProperties: false,
  anyOf: [{ required: ["loader"] }, { required: ["view"], not: { required: ["on"] } }],
})
