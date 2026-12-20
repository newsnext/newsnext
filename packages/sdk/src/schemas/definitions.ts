import * as Type from "typebox"
import { nonBlank, strictObject } from "./common"
import { execRules, feedDefinition, networkRules } from "./feed"
import { paramsDefinition } from "./params"
import { sourceManifestDefinition } from "./source"
import { widgetManifestDefinition } from "./widget"

export const pluginManifestDefinition = strictObject({ name: nonBlank() })

export const actionManifestDefinition = strictObject({
  description: nonBlank(),
  network: Type.Optional(networkRules),
  exec: execRules,
  inputSchema: Type.Object({}, { additionalProperties: true }),
  outputSchema: Type.Object({}, { additionalProperties: true }),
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
  feed: portableJsonSchema(feedDefinition),
  widget: portableJsonSchema(widgetManifestDefinition),
}
