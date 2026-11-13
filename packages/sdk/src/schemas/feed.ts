import Type from "typebox"
import { nonBlank, schemaRef, strictObject } from "./common"
import { paramsDefinition } from "./params"
import { feedRequestRuleDefinition } from "./request-rules"
import { extractionDefs } from "./source-fields"
import { feedLoader, loaderDefs } from "./source-loaders"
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
/** Complete Feed configuration after authoring fragments have been expanded. */
export const feedDefinition = Type.Unsafe({
  ...strictObject({
    transport: Type.Optional(Type.Union([Type.Literal("browser"), Type.Literal("native")])),
    metadata: Type.Optional({ ...schemaRef("feedMetadata"), description: "Shared collection defaults. String leaves may interpolate scope.params and scope.paramLabels; page and response extraction belongs to Radar and the loader." }),
    params: Type.Optional(schemaRef("params")),
    loader: feedLoader,
    capabilities: Type.Optional(strictObject({
      network: Type.Optional(Type.Array(Type.String())),
      cookies: Type.Optional(Type.Array(Type.String())),
    })),
    radar: Type.Optional(Type.Array(schemaRef("radarRule"))),
    requestRules: Type.Optional(Type.Array(schemaRef("requestRule"), { maxItems: 10 })),
    secrets: Type.Optional(Type.Array(feedSecret)),
    version: Type.Optional(Type.Integer({ minimum: 1 })),
    baseUrl: Type.Optional(Type.String()),
  }),
  $defs: {
    ...extractionDefs,
    ...loaderDefs,
    params: paramsDefinition,
    feedMetadata: feedMetadataInputDefinition,
    radarRule,
    radarMetadataFields,
    requestRule: feedRequestRuleDefinition,
  },
})
