import { SOURCE_TEXT_FIELD_PATTERN } from "@newsnext/shared/utils"
import Type from "typebox"

const nonBlank = () => Type.String({ pattern: "\\S" })
const identifier = () => Type.String({ pattern: "^[A-Za-z0-9_-]+$" })
const strictObject = <T extends Parameters<typeof Type.Object>[0]>(properties: T) => (
  Type.Object(properties, { additionalProperties: false })
)

const colors = [
  "red",
  "pink",
  "fuchsia",
  "purple",
  "indigo",
  "blue",
  "cyan",
  "teal",
  "green",
  "amber",
  "orange",
  "slate",
] as const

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
  color: Type.Optional(Type.Union(colors.map(color => Type.Literal(color)))),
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
  strictObject({ op: Type.Literal("regex_extract"), pattern: Type.String({ minLength: 1, maxLength: 500 }), group: Type.Optional(Type.Integer({ minimum: 0, maximum: 99 })) }),
  strictObject({ op: Type.Literal("regex_replace"), pattern: Type.String({ minLength: 1, maxLength: 500 }), replacement: Type.Optional(Type.String()) }),
  strictObject({ op: Type.Literal("relative_date_to_ms"), timezone: Type.Optional(Type.String()) }),
])
export const fieldTransformsDefinition = Type.Union([
  fieldTransformDefinition,
  Type.Array(fieldTransformDefinition, { minItems: 1, maxItems: 16 }),
])
const sourceField = Type.Union([
  Type.String(),
  Type.Object({ transform: Type.Optional(Type.Unsafe({ $ref: "#/$defs/fieldTransforms" })) }, { additionalProperties: true }),
])
const sourceFieldReference = Type.Unsafe({ $ref: "#/$defs/sourceField" })
const sourceFields = Type.Object({
  title: Type.Optional(sourceFieldReference),
  url: Type.Optional(sourceFieldReference),
  publishedAt: Type.Optional(sourceFieldReference),
  ...Object.fromEntries(["author", "stats", "attributes", "icon", "mark", "content"].map(group => [
    group,
    Type.Optional(Type.Record(Type.String(), sourceFieldReference)),
  ])),
}, { additionalProperties: true })

const sourceTextPart = <T extends Parameters<typeof Type.Optional>[0]>(text: T) => Type.Object({
  field: Type.Optional(Type.String({ pattern: SOURCE_TEXT_FIELD_PATTERN })),
  text,
}, { additionalProperties: false })
const sourceTextArray = <T extends Parameters<typeof Type.Optional>[0]>(text: T) => Type.Array(Type.Union([Type.String(), sourceTextPart(text)]), { maxItems: 32 })
export const sourceTextDefinition = Type.Union([Type.String(), sourceTextArray(Type.String())])
const sourceAnnotationDefinition = Type.Union([Type.String(), Type.Array(Type.Union([
  Type.String(),
  sourceTextPart(Type.String()),
  strictObject({ field: Type.String({ pattern: SOURCE_TEXT_FIELD_PATTERN }) }),
]), { maxItems: 32 })])
const sourceMetadata = strictObject({
  title: Type.Optional(sourceTextDefinition),
  badge: Type.Optional(Type.String()),
  desc: Type.Optional(Type.String()),
  home: Type.Optional(Type.String()),
  type: Type.Optional(Type.Union([Type.Literal("list"), Type.Literal("ranking")])),
})
const extractedSourceMetadata = Type.Object({
  title: Type.Optional(Type.Union([sourceFieldReference, sourceTextArray(sourceFieldReference)])),
}, { additionalProperties: sourceFieldReference })
const stringArray = () => Type.Array(Type.String())
const sourceLoader = strictObject({
  type: Type.Optional(Type.Union([
    Type.Literal("html"),
    Type.Literal("json"),
    Type.Literal("rss"),
  ])),
  url: Type.Optional(Type.String()),
  query: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]))),
  annotation: Type.Optional(sourceAnnotationDefinition),
  items: Type.Optional(Type.String()),
  fields: Type.Optional(Type.Unsafe({ $ref: "#/$defs/sourceFields" })),
  metadata: Type.Optional(extractedSourceMetadata),
  sortByTimestamp: Type.Optional(Type.Boolean()),
  decoding: Type.Optional(Type.String()),
  embeddedJson: Type.Optional(strictObject({
    select: nonBlank(),
    attr: Type.Optional(nonBlank()),
  })),
  fetchOptions: Type.Optional(Type.Object({}, { additionalProperties: true })),
})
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
    metadata: Type.Optional(extractedSourceMetadata),
  })),
})
const sourceConfig = strictObject({
  metadata: Type.Optional(sourceMetadata),
  params: Type.Optional(paramsDefinition),
  loader: Type.Optional(sourceLoader),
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
const sourceProvider = strictObject({
  title: nonBlank(),
  color: Type.Union(colors.map(color => Type.Literal(color))),
  category: Type.Optional(Type.Union([
    Type.Literal("social"),
    Type.Literal("forum"),
    Type.Literal("news"),
    Type.Literal("finance"),
    Type.Literal("developer"),
    Type.Literal("entertainment"),
  ])),
  icon: Type.Optional(Type.String()),
})

const sourceManifestBase = strictObject({
  ...sourceProvider.properties,
  defaults: Type.Optional(Type.Unsafe({ $ref: "#/$defs/sourceConfig" })),
  sources: Type.Record(Type.String({ pattern: "^[^:\\s]+$" }), Type.Unsafe({ $ref: "#/$defs/sourceConfig" }), {
    additionalProperties: false,
    minProperties: 1,
  }),
})

// JSON Schema expresses whether individual Sources must provide a loader type
// when the provider defaults do not provide one.
const sourceManifest = {
  ...sourceManifestBase,
  $defs: { sourceConfig, fieldTransforms: fieldTransformsDefinition, sourceField, sourceFields },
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
      sources: {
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

const sourceCallback = Type.Function([], Type.Unknown())
/** Runtime validation shares the JSON contract and additionally accepts loader callbacks. */
export const sourceProviderDefinition = Type.Unsafe({
  ...sourceManifest,
  $defs: {
    ...sourceManifest.$defs,
    sourceConfig: strictObject({
      ...sourceConfig.properties,
      loader: Type.Optional(strictObject({
        ...sourceLoader.properties,
        type: Type.Optional(Type.Union([
          ...sourceLoader.properties.type.anyOf,
          Type.Literal("custom"),
        ])),
        load: Type.Optional(sourceCallback),
        request: Type.Optional(sourceCallback),
        annotation: Type.Optional(Type.Union([sourceAnnotationDefinition, sourceCallback])),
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
