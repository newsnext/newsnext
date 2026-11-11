import Type from "typebox"
import { COLORS } from "../models/color.js"
import { CATEGORY_IDS } from "../models/source.js"
import { nonBlank, schemaRef, strictObject } from "./common"
import { paramsDefinition } from "./params"
import { feedRequestRuleDefinition } from "./request-rules"
import { extractionDefs } from "./source-fields"
import { completePortableLoader, completeRuntimeLoader, feedLoader, loaderDefs, runtimeFeedLoader, runtimeLoaderDefs } from "./source-loaders"
import { feedMetadataInputDefinition } from "./source-metadata"
import { radarMetadataFields, radarRule } from "./source-radar"

const feedSecret = strictObject({
  type: Type.Union([Type.Literal("cookie"), Type.Literal("localStorage")]),
  key: nonBlank(),
  origin: Type.String({ pattern: "^https?://[^/\\s?#]+/?$" }),
  itemKey: nonBlank(),
  cache: Type.Optional(Type.Boolean()),
  required: Type.Optional(Type.Boolean()),
})
const stringArray = () => Type.Array(Type.String())
const feedConfig = strictObject({
  transport: Type.Optional(Type.Union([Type.Literal("browser"), Type.Literal("native")])),
  metadata: Type.Optional({ ...schemaRef("feedMetadata"), description: "Shared collection defaults. String leaves may interpolate scope.params and source.vars; page and response extraction belongs to Radar and the loader." }),
  params: Type.Optional(schemaRef("params")),
  loader: Type.Optional(feedLoader),
  capabilities: Type.Optional(strictObject({
    network: Type.Optional(stringArray()),
    cookies: Type.Optional(stringArray()),
  })),
  radar: Type.Optional(Type.Array(schemaRef("radarRule"))),
  requestRules: Type.Optional(Type.Array(schemaRef("requestRule"), { maxItems: 10 })),
  secrets: Type.Optional(Type.Array(feedSecret)),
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
  defaults: Type.Optional(schemaRef("feedConfig")),
  feeds: Type.Record(Type.String({ pattern: "^[^:\\s]+$" }), schemaRef("feedConfig"), {
    additionalProperties: false,
    minProperties: 1,
  }),
})

// JSON Schema expresses whether individual Feeds must provide a loader type
// when the source defaults do not provide one.
const sourceManifest = {
  ...sourceManifestBase,
  $defs: {
    feedConfig,
    ...extractionDefs,
    ...loaderDefs,
    resolvedLoader: completePortableLoader,
    params: paramsDefinition,
    feedMetadata: feedMetadataInputDefinition,
    radarRule,
    radarMetadataFields,
    requestRule: feedRequestRuleDefinition,
  },
  allOf: [{
    if: {
      properties: { defaults: { type: "object", required: ["loader"] } },
      required: ["defaults"],
    },
    else: {
      properties: { feeds: { type: "object", additionalProperties: {
        properties: { loader: { $ref: "#/$defs/resolvedLoader" } },
      } } },
    },
  }],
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

/** Runtime validation shares the JSON contract and additionally accepts loader callbacks. */
export const sourceDefinition = Type.Unsafe({
  ...sourceManifest,
  $defs: {
    ...sourceManifest.$defs,
    ...runtimeLoaderDefs,
    feedConfig: strictObject({ ...feedConfig.properties, loader: Type.Optional(runtimeFeedLoader) }),
    resolvedLoader: completeRuntimeLoader,
  },
})
