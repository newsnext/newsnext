import * as Type from "typebox"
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
export const feedSecret = Type.Union([
  strictObject({ ...secretProperties, type: Type.Literal("cookie") }),
  strictObject({
    ...secretProperties,
    type: Type.Literal("localStorage"),
    refreshWhen: Type.Optional(Type.Union([httpErrorStatus, Type.Array(httpErrorStatus, { minItems: 1 })])),
  }),
])
const address = {
  host: nonBlank(),
  scheme: Type.Optional(Type.Union([Type.Literal("http"), Type.Literal("https")])),
  path: Type.Optional(nonBlank()),
  pathPrefix: Type.Optional(nonBlank()),
}
const requestTarget = {
  ...address,
  transport: Type.Optional(Type.Union([Type.Literal("direct"), Type.Literal("extension.fetch")], { default: "direct" })),
  context: Type.Optional(nonBlank()),
  credentials: Type.Optional(Type.Literal("include")),
}
const methods = Type.Optional(Type.Array(Type.Enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const), { minItems: 1, uniqueItems: true, default: ["GET"] }))
const fetchRule = strictObject({ ...requestTarget, methods })
const networkRule = Type.Union([
  strictObject({
    ...address,
    transport: Type.Literal("extension.render"),
    waitFor: Type.Optional(Type.String({ pattern: "\\S", maxLength: 1024 })),
    methods,
  }),
  fetchRule,
])
export const execRules = Type.Optional(Type.Array(strictObject({
  command: Type.String({ pattern: "^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$", maxLength: 128 }),
  args: Type.Optional(Type.Array(Type.String({ maxLength: 4096 }), { maxItems: 128 })),
}), { maxItems: 32 }))
export const networkRules = Type.Array(networkRule, { maxItems: 32 })
export const rssConfigDefinition = strictObject({ network: Type.Optional(Type.Array(fetchRule, { maxItems: 32 })) })

const imageProxyOptions = strictObject({
  ...requestTarget,
  headers: Type.Optional(Type.Record(Type.String(), Type.String({ maxLength: 2048, pattern: "^[^\\r\\n]*$" }), { minProperties: 1, maxProperties: 5 })),
})
export const feedDescriptorFields = {
  name: Type.Optional(nonBlank()),
  network: networkRules,
  exec: execRules,
  imageProxy: Type.Optional(Type.Array(imageProxyOptions, { maxItems: 32 })),
  secrets: Type.Optional(Type.Array(feedSecret)),
}

/** Complete Feed configuration after authoring fragments have been expanded. */
export const feedDefinition = Type.Unsafe({
  ...strictObject({
    name: feedDescriptorFields.name,
    metadata: Type.Optional({ ...schemaRef("feedMetadata"), description: "Shared collection defaults. String leaves may interpolate feed.params and feed.paramLabels; use loader response fields for dynamic titles and Radar only for missing page facts." }),
    params: Type.Optional(schemaRef("params")),
    loader: feedLoader,
    network: feedDescriptorFields.network,
    exec: feedDescriptorFields.exec,
    imageProxy: feedDescriptorFields.imageProxy,
    radar: Type.Optional(Type.Array(schemaRef("radarRule"))),
    secrets: feedDescriptorFields.secrets,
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
