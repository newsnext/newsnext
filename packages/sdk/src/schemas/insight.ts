import Type from "typebox"
import { COLORS } from "../models/colors.js"
import { identifier, nonBlank, strictObject } from "./common"
import { paramsDefinition } from "./params"

const insightQuery = Type.Union([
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

const insightView = Type.Union([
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

export const insightManifestDefinition = strictObject({
  title: Type.Optional(Type.String()),
  color: Type.Optional(Type.Union(COLORS.map(color => Type.Literal(color)))),
  width: Type.Optional(Type.Integer({ minimum: 2, maximum: 12 })),
  height: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  params: Type.Optional(paramsDefinition),
  refresh: Type.Optional(strictObject({
    intervalMs: Type.Optional(Type.Integer({ minimum: 60_000 })),
    staleTimeMs: Type.Optional(Type.Integer({ minimum: 30_000 })),
  })),
  data: Type.Optional(strictObject({
    queries: Type.Optional(Type.Record(identifier(), insightQuery, { additionalProperties: false })),
  })),
  view: Type.Optional(insightView),
})
