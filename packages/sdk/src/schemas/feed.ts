import Type from "typebox"
import { nonBlank, schemaRef, strictObject } from "./common"
import { paramsDefinition } from "./params"
import { extractionDefs } from "./source-fields"
import { feedLoader, loaderDefs } from "./source-loaders"
import { feedMetadataInputDefinition } from "./source-metadata"
import { radarMetadataFields, radarRule } from "./source-radar"

const secretProperties = {
  key: nonBlank(),
  origin: Type.String({ pattern: "^https?://[^/\\s?#]+/?$" }),
  itemKey: nonBlank(),
  cache: Type.Optional(Type.Boolean()),
  required: Type.Optional(Type.Boolean()),
}
const httpErrorStatus = Type.Integer({ minimum: 400, maximum: 599 })
const feedSecret = Type.Union([
  strictObject({ ...secretProperties, type: Type.Literal("cookie") }),
  strictObject({
    ...secretProperties,
    type: Type.Literal("localStorage"),
    refreshWhen: Type.Optional(Type.Union([httpErrorStatus, Type.Array(httpErrorStatus, { minItems: 1 })])),
  }),
])
const networkRule = strictObject({
  priority: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
  condition: strictObject({
    origin: Type.Optional(nonBlank()),
    requestDomains: Type.Optional(Type.Array(Type.String({ pattern: "^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$" }), { minItems: 1, maxItems: 20, uniqueItems: true })),
    path: Type.Optional(nonBlank()),
    pathPrefix: Type.Optional(nonBlank()),
    methods: Type.Optional(Type.Array(Type.Union(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].map(method => Type.Literal(method))), { minItems: 1, uniqueItems: true })),
  }),
  action: Type.Optional(strictObject({
    transport: Type.Optional(Type.Union([Type.Literal("direct"), Type.Literal("extension.background"), Type.Literal("extension.tab")], { default: "direct" })),
    tabUrl: Type.Optional(nonBlank()),
    credentials: Type.Optional(Type.Literal("include")),
    setRequestHeaders: Type.Optional(Type.Record(Type.String(), Type.String({ maxLength: 2048, pattern: "^[^\\r\\n]*$" }), { maxProperties: 5 })),
  })),
})
/** Complete Feed configuration after authoring fragments have been expanded. */
export const feedDefinition = Type.Unsafe({
  ...strictObject({
    metadata: Type.Optional({ ...schemaRef("feedMetadata"), description: "Shared collection defaults. String leaves may interpolate feed.params and feed.paramLabels; page and response extraction belongs to Radar and the loader." }),
    params: Type.Optional(schemaRef("params")),
    loader: feedLoader,
    network: Type.Array(networkRule, { maxItems: 32 }),
    radar: Type.Optional(Type.Array(schemaRef("radarRule"))),
    secrets: Type.Optional(Type.Array(feedSecret)),
    version: Type.Optional(Type.Integer({ minimum: 1 })),
  }),
  $defs: {
    ...extractionDefs,
    ...loaderDefs,
    params: paramsDefinition,
    feedMetadata: feedMetadataInputDefinition,
    radarRule,
    radarMetadataFields,
  },
})
