import * as Type from "typebox"
import { FEED_TYPES, NEWS_ITEM_STAT_KEYS } from "../values/feed.js"
import { cardFeedSchema, loadedFeedSchema } from "./catalog"
import { identifier, nonBlank, strictObject } from "./common"
import { feedEntityDefinition, feedInfoEntry, feedMetadataDefinition } from "./source-metadata"

const entity = strictObject({ ...feedEntityDefinition.properties, name: nonBlank() })
const counts = Type.Enum(NEWS_ITEM_STAT_KEYS)
const stats = Type.Object({
  ...Type.Partial(Type.Record(counts, Type.Number({ minimum: 0 }))).properties,
  score: Type.Optional(Type.Number()),
}, { additionalProperties: false, minProperties: 1 })

// Accept any first character, including a newline. Checking for one character
// avoids counting every Unicode code point in a long article.
const nonEmptyText = Type.String({ pattern: "^[\\s\\S]" })

// Normalized output has no raw HTML or empty strings. A cover can stand alone.
const content = Type.Object({
  text: Type.Optional(nonEmptyText),
  markdown: Type.Optional(nonEmptyText),
  thumbnail: Type.Optional(nonEmptyText),
  pictures: Type.Optional(Type.Union([nonBlank(), Type.Array(nonBlank(), { minItems: 1 })])),
}, { additionalProperties: false, minProperties: 1, not: { required: ["text", "markdown"] } })

export const newsItemSchema = strictObject({
  id: Type.Optional(nonBlank()),
  title: Type.Immutable(Type.Array(Type.Union([nonBlank(), entity]), { minItems: 1 })),
  url: nonBlank(),
  publishedAt: Type.Optional(Type.Number()),
  info: Type.Optional(Type.Record(identifier(), feedInfoEntry(entity), {
    additionalProperties: false,
    propertyNames: { not: { enum: ["__proto__", "constructor", "prototype"] } },
  })),
  stats: Type.Optional(stats),
  mark: Type.Optional(strictObject({ src: nonBlank(), label: Type.Optional(Type.String()) })),
  content: Type.Optional(content),
})

// Loaded metadata shares the item rules. Catalog templates can still contain
// placeholders that resolve to empty fields before normalization.
export const loaderMetadataSchema = strictObject({
  title: Type.Optional(newsItemSchema.properties.title),
  id: Type.Optional(nonBlank()),
  icon: Type.Optional(nonBlank()),
  url: Type.Optional(nonBlank()),
  description: Type.Optional(nonBlank()),
  info: newsItemSchema.properties.info,
  type: feedMetadataDefinition.properties.type,
})

const positiveInteger = Type.Integer({ minimum: 1 })
const params = Type.Record(Type.String(), Type.Unknown())
export const feedCollectionSchema = strictObject({
  kind: Type.Enum(FEED_TYPES),
  items: Type.Array(strictObject({ position: positiveInteger, value: newsItemSchema })),
  blockedCount: Type.Optional(positiveInteger),
})

export const refreshed = Type.Boolean({ description: "True for a new or shared in-flight execution. False for saved results and snapshot reads." })

export const feedLoadResponseSchema = strictObject({
  refreshed,
  fetchedAt: Type.Number(),
  loadedAt: Type.Number(),
  params,
  content: strictObject({
    ...feedCollectionSchema.properties,
    feed: loadedFeedSchema,
    metadata: Type.Optional(feedMetadataDefinition),
    defaultedFields: Type.Optional(Type.Array(Type.KeyOf(feedMetadataDefinition))),
  }),
})

export const liveCardSummarySchema = strictObject({
  id: Type.String({ minLength: 1 }),
  inputKey: Type.String(),
  revision: Type.Number(),
  definitionStatus: Type.Enum(["pending", "available", "missing"] as const),
  feed: Type.Union([cardFeedSchema, Type.Null()]),
  metadata: Type.Optional(feedMetadataDefinition),
})

export const liveCardReadResultSchema = strictObject({
  ...liveCardSummarySchema.properties,
  refreshed,
  content: Type.Union([strictObject({
    ...feedCollectionSchema.properties,
    params,
    feedVersion: cardFeedSchema.properties.version,
    fetchedAt: Type.Number(),
  }), Type.Null()]),
})
