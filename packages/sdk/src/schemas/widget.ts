import * as Type from "typebox"
import { COLORS } from "@newsnext/shared/theme"
import { identifier, nonBlank, strictObject } from "./common"
import { paramsDefinition } from "./params"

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

const widgetView = Type.Union([
  strictObject({ entry: Type.String({ minLength: 1, pattern: "\\.html$" }) }),
  strictObject({
    preset: Type.Literal("live-card"),
    query: identifier(),
    presentation: Type.Optional(Type.Union([Type.Literal("ranking"), Type.Literal("list")])),
  }),
  strictObject({
    preset: Type.Literal("word-cloud"),
    query: identifier(),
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

export const widgetManifestDefinition = Type.Object({
  title: nonBlank(),
  on: Type.Optional(widgetTriggersDefinition),
  color: Type.Optional(Type.Union(COLORS.map(color => Type.Literal(color)))),
  width: Type.Optional(Type.Integer({ minimum: 2, maximum: 12 })),
  height: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  params: Type.Optional(paramsDefinition),
  data: Type.Optional(strictObject({
    run: Type.Optional(nonBlank()),
    queries: Type.Optional(Type.Record(identifier(), widgetQuery, { additionalProperties: false })),
  })),
  view: Type.Optional(widgetView),
}, { additionalProperties: false, anyOf: [{ required: ["data"] }, { required: ["view"], not: { required: ["on"] } }] })
