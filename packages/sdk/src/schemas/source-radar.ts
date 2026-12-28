import * as Type from "typebox"
import { identifier, nonBlank, schemaRef, strictObject } from "./common"
import { htmlExtraction } from "./source-fields"

export const radarMetadataFields = strictObject({
  ...Type.Omit(htmlExtraction.metadata, ["type"]).properties,
  info: Type.Optional(Type.Record(identifier(), htmlExtraction.infoField)),
})
const stringArray = () => Type.Array(Type.String())
const radarMatch = strictObject({
  hosts: Type.Array(Type.String(), { minItems: 1 }),
  location: Type.Optional(Type.Union([Type.Literal("url"), Type.Literal("hash")])),
  paths: Type.Optional(Type.Union([
    stringArray(),
    strictObject({ include: Type.Optional(stringArray()), exclude: Type.Optional(stringArray()) }),
  ], { description: "Match full paths with :name, :name(pattern), * (one segment), ** (zero or more), or *name (nonempty tail). A final ? makes the parameter and its separator optional, as in /users/:id? or /:section-:page([0-9]+)?." })),
  query: Type.Optional({ ...stringArray(), description: "Query keys whose final value must be nonblank." }),
})
const radarPageParamDefinition = Type.Union([
  strictObject({
    type: Type.Literal("query"),
    key: nonBlank(),
    decode: Type.Optional(Type.Integer({ minimum: 0, maximum: 2 })),
    timestamp: Type.Optional(strictObject({
      unit: Type.Union([Type.Literal("seconds"), Type.Literal("milliseconds")]),
      timezone: nonBlank(),
    })),
  }),
  strictObject({
    type: Type.Literal("date-range"),
    start: nonBlank(),
    end: nonBlank(),
    ranges: Type.Record(Type.String({ pattern: "^[1-9][0-9]*$" }), Type.String()),
    other: Type.Optional(Type.String()),
  }),
  strictObject({
    type: Type.Literal("selected"),
    select: nonBlank(),
    active: nonBlank(),
    values: Type.Array(Type.String(), { minItems: 1, maxItems: 100 }),
    default: Type.Optional(Type.String()),
    group: Type.Optional(strictObject({
      select: nonBlank(),
      index: Type.Integer({ minimum: 0, maximum: 32 }),
    })),
    reveal: Type.Optional(strictObject({
      trigger: nonBlank(),
      active: Type.Optional(nonBlank()),
      visible: nonBlank(),
      waitMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000 })),
    })),
  }),
])
export const radarRule = strictObject({
  id: nonBlank(),
  priority: Type.Optional(Type.Number()),
  match: radarMatch,
  patch: Type.Optional(strictObject({
    params: Type.Optional(Type.Record(identifier(), Type.Union([Type.String(), radarPageParamDefinition]))),
    metadata: Type.Optional(schemaRef("radarMetadataFields")),
  })),
})
