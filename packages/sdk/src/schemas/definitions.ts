import Type from "typebox"
import { COLORS } from "../models/colors.js"
import { FEED_PRESENTATION_TYPES } from "../models/feed.js"
import { CATEGORY_IDS } from "../models/source.js"

const nonBlank = () => Type.String({ pattern: "\\S" })
const identifier = () => Type.String({ pattern: "^[A-Za-z0-9_-]+$" })
const strictObject = <T extends Parameters<typeof Type.Object>[0]>(properties: T) => (
  Type.Object(properties, { additionalProperties: false })
)

export const pluginManifestDefinition = strictObject({ name: nonBlank() })

export const actionManifestDefinition = strictObject({
  description: nonBlank(),
  inputSchema: Type.Object({}, { additionalProperties: true }),
  outputSchema: Type.Object({}, { additionalProperties: true }),
})

const paramBase = {
  title: nonBlank(),
  description: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  required: Type.Optional(Type.Boolean()),
  validate: Type.Optional(Type.Union([
    strictObject({ format: Type.Literal("digits") }),
    strictObject({ regex: Type.String() }),
  ])),
}
const selectOption = strictObject({ label: Type.String(), value: Type.String() })
const selectValues = () => Type.Array(selectOption, { minItems: 1 })

export const paramsDefinition = Type.Record(identifier(), Type.Union([
  strictObject({ ...paramBase, type: Type.Literal("text"), default: Type.String() }),
  strictObject({ ...paramBase, type: Type.Literal("url"), default: Type.String() }),
  strictObject({
    ...paramBase,
    type: Type.Literal("number"),
    default: Type.Number(),
    min: Type.Optional(Type.Number()),
    max: Type.Optional(Type.Number()),
  }),
  strictObject({ ...paramBase, type: Type.Literal("switch"), default: Type.Boolean() }),
  strictObject({
    ...paramBase,
    type: Type.Literal("select"),
    default: Type.String(),
    values: selectValues(),
  }),
  strictObject({
    ...paramBase,
    type: Type.Literal("multiselect"),
    default: Type.Array(Type.String()),
    values: selectValues(),
  }),
]), { additionalProperties: false })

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

const fieldTransformDefinition = Type.Union([
  ...["strip_html", "normalize_whitespace", "first_line", "date_to_ms", "seconds_to_ms", "parse_compact_number", "css_url", "favicon_url", "absolute_url", "lowercase"].map(name => Type.Literal(name)),
  strictObject({ op: Type.Literal("date_to_ms"), format: Type.Optional(Type.String()), timezone: Type.Optional(Type.String()) }),
  strictObject({ op: Type.Literal("timestamp_precision"), milliseconds: Type.Integer({ minimum: 1 }) }),
  strictObject({ op: Type.Literal("normalize_lines"), spacing: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })) }),
  strictObject({ op: Type.Literal("truncate"), length: Type.Integer({ minimum: 0 }), suffix: Type.Optional(Type.String()) }),
  strictObject({ op: Type.Literal("replace"), search: Type.String({ minLength: 1 }), replacement: Type.String() }),
  strictObject({ op: Type.Literal("append"), value: Type.String() }),
  strictObject({ op: Type.Literal("number_format"), style: Type.Optional(Type.Union([Type.Literal("decimal"), Type.Literal("percent")])), maximumFractionDigits: Type.Optional(Type.Integer({ minimum: 0, maximum: 20 })) }),
  strictObject({ op: Type.Literal("regex_extract"), pattern: Type.String({ minLength: 1, maxLength: 500 }), group: Type.Optional(Type.Integer({ minimum: 0, maximum: 99 })) }),
  strictObject({ op: Type.Literal("regex_replace"), pattern: Type.String({ minLength: 1, maxLength: 500 }), replacement: Type.Optional(Type.String()) }),
  strictObject({ op: Type.Literal("relative_date_to_ms"), timezone: Type.Optional(Type.String()) }),
])
export const fieldTransformsDefinition = Type.Union([
  fieldTransformDefinition,
  Type.Array(fieldTransformDefinition, { minItems: 1, maxItems: 16 }),
])
const feedField = Type.Union([
  Type.String(),
  strictObject({
    select: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
    template: Type.Optional(Type.String()),
    transform: Type.Optional(Type.Unsafe({ $ref: "#/$defs/fieldTransforms" })),
    attr: Type.Optional(Type.String()),
    scope: Type.Optional(Type.Union([Type.Literal("document"), Type.Literal("item")])),
    all: Type.Optional(Type.Boolean()),
    separator: Type.Optional(Type.String()),
    brSeparator: Type.Optional(Type.String()),
    content: Type.Optional(Type.Union([Type.Literal("text"), Type.Literal("html"), Type.Literal("outerHtml")])),
    traverse: Type.Optional(Type.Union([Type.Object({}, { additionalProperties: true }), Type.Array(Type.Object({}, { additionalProperties: true }))])),
  }),
])
const feedFieldReference = Type.Unsafe({ $ref: "#/$defs/feedField" })
const entityFields = strictObject({
  id: Type.Optional(feedFieldReference),
  name: feedFieldReference,
  icon: Type.Optional(feedFieldReference),
  url: Type.Optional(feedFieldReference),
})
const feedInfoField = Type.Union([
  entityFields,
  strictObject({ value: feedFieldReference, text: Type.Optional(feedFieldReference), hidden: Type.Optional(Type.Boolean()) }),
  feedFieldReference,
])
const feedInfoFields = Type.Record(identifier(), Type.Union([
  feedInfoField,
  strictObject({ items: Type.String(), fields: entityFields }),
]))
const feedFields = strictObject({
  title: Type.Optional(feedFieldReference),
  url: Type.Optional(feedFieldReference),
  publishedAt: Type.Optional(feedFieldReference),
  info: Type.Optional(feedInfoFields),
  ...Object.fromEntries(["stats", "mark", "content"].map(group => [group, Type.Optional(Type.Record(Type.String(), feedFieldReference))])),
})
const informationValue = Type.Union([Type.String(), Type.Number(), Type.Boolean()])
const feedEntityDefinition = strictObject({
  id: Type.Optional(Type.String()),
  name: Type.String(),
  icon: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
})
export const feedMetadataDefinition = strictObject({
  id: Type.Optional(Type.String()),
  name: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  label: Type.Optional(Type.String()),
  info: Type.Optional(Type.Record(identifier(), Type.Union([
    informationValue,
    feedEntityDefinition,
    Type.Array(feedEntityDefinition),
    strictObject({ value: informationValue, text: Type.Optional(Type.String()), hidden: Type.Optional(Type.Boolean()) }),
  ]))),
  type: Type.Optional(Type.Union(FEED_PRESENTATION_TYPES.map(type => Type.Literal(type)))),
})
const extractedMetadataFields = strictObject({
  ...Object.fromEntries(["id", "name", "icon", "url", "description", "label", "type"].map(key => [key, Type.Optional(feedFieldReference)])),
  info: Type.Optional(feedInfoFields),
})
const radarMetadataFields = strictObject({
  ...extractedMetadataFields.properties,
  info: Type.Optional(Type.Record(identifier(), feedInfoField)),
})
const feedLoader = strictObject({
  type: Type.Optional(Type.Union([Type.Literal("html"), Type.Literal("json"), Type.Literal("rss")])),
  url: Type.Optional(Type.String()),
  query: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]))),
  items: Type.Optional(Type.String()),
  fields: Type.Optional(Type.Unsafe({ $ref: "#/$defs/feedFields" })),
  metadata: Type.Optional(extractedMetadataFields),
  sortByTimestamp: Type.Optional(Type.Boolean()),
  decoding: Type.Optional(Type.String()),
  embeddedJson: Type.Optional(strictObject({ select: nonBlank(), attr: Type.Optional(nonBlank()) })),
  fetchOptions: Type.Optional(Type.Object({}, { additionalProperties: true })),
})
const stringArray = () => Type.Array(Type.String())
const radarMatch = strictObject({
  hosts: Type.Array(Type.String(), { minItems: 1 }),
  location: Type.Optional(Type.Union([Type.Literal("url"), Type.Literal("hash")])),
  paths: Type.Optional(Type.Union([
    stringArray(),
    strictObject({ include: Type.Optional(stringArray()), exclude: Type.Optional(stringArray()) }),
  ])),
  query: Type.Optional(stringArray()),
})
export const radarPageParamDefinition = Type.Union([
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
const radarRule = strictObject({
  id: nonBlank(),
  priority: Type.Optional(Type.Number()),
  match: radarMatch,
  patch: Type.Optional(strictObject({
    params: Type.Optional(Type.Record(identifier(), Type.Union([Type.String(), radarPageParamDefinition]))),
    metadata: Type.Optional(radarMetadataFields),
  })),
})
const feedConfig = strictObject({
  metadata: Type.Optional(feedMetadataDefinition),
  params: Type.Optional(paramsDefinition),
  loader: Type.Optional(feedLoader),
  capabilities: Type.Optional(strictObject({
    network: Type.Optional(stringArray()),
    cookies: Type.Optional(stringArray()),
  })),
  radar: Type.Optional(Type.Array(radarRule)),
  requestRules: Type.Optional(Type.Array(Type.Object({}, { additionalProperties: true }))),
  secrets: Type.Optional(Type.Array(Type.Object({}, { additionalProperties: true }))),
  version: Type.Optional(Type.Integer({ minimum: 1 })),
  baseUrl: Type.Optional(Type.String()),
  vars: Type.Optional(Type.Object({}, { additionalProperties: true })),
})
const sourceIdentityDefinition = strictObject({
  title: nonBlank(),
  color: Type.Union(COLORS.map(color => Type.Literal(color))),
  category: Type.Optional(Type.Union(CATEGORY_IDS.map(category => Type.Literal(category)))),
  icon: Type.Optional(Type.String()),
})

const sourceManifestBase = strictObject({
  ...sourceIdentityDefinition.properties,
  defaults: Type.Optional(Type.Unsafe({ $ref: "#/$defs/feedConfig" })),
  feeds: Type.Record(Type.String({ pattern: "^[^:\\s]+$" }), Type.Unsafe({ $ref: "#/$defs/feedConfig" }), {
    additionalProperties: false,
    minProperties: 1,
  }),
})

// JSON Schema expresses whether individual Feeds must provide a loader type
// when the source defaults do not provide one.
const sourceManifest = {
  ...sourceManifestBase,
  $defs: { feedConfig, fieldTransforms: fieldTransformsDefinition, feedField, feedFields },
  if: {
    properties: {
      defaults: {
        type: "object",
        properties: { loader: { type: "object", required: ["type"] } },
        required: ["loader"],
      },
    },
    required: ["defaults"],
  },
  else: {
    properties: {
      feeds: {
        type: "object",
        additionalProperties: {
          type: "object",
          required: ["loader"],
          properties: { loader: { type: "object", required: ["type"] } },
        },
      },
    },
  },
}

export const sourceManifestDefinition = Type.Unsafe(sourceManifest)

const feedCallback = Type.Function([], Type.Unknown())
/** Runtime validation shares the JSON contract and additionally accepts loader callbacks. */
export const sourceDefinition = Type.Unsafe({
  ...sourceManifest,
  $defs: {
    ...sourceManifest.$defs,
    feedConfig: strictObject({
      ...feedConfig.properties,
      loader: Type.Optional(strictObject({
        ...feedLoader.properties,
        type: Type.Optional(Type.Union([
          ...feedLoader.properties.type.anyOf,
          Type.Literal("custom"),
        ])),
        load: Type.Optional(feedCallback),
        request: Type.Optional(feedCallback),
      })),
    }),
  },
})

const jsonSchemaDraft = "https://json-schema.org/draft/2020-12/schema"
const generatedSchemaComment = "Generated from @newsnext/sdk TypeBox definitions; do not edit directly."
const portableJsonSchema = <TSchema extends object>(schema: TSchema) => ({
  $schema: jsonSchemaDraft,
  $comment: generatedSchemaComment,
  ...schema,
})

export const portableJsonSchemas = {
  action: portableJsonSchema(actionManifestDefinition),
  params: portableJsonSchema(paramsDefinition),
  plugin: portableJsonSchema(pluginManifestDefinition),
  source: portableJsonSchema(sourceManifestDefinition),
  insight: portableJsonSchema(insightManifestDefinition),
}
