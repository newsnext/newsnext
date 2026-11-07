import Type from "typebox"
import { nonBlank, strictObject } from "./common"
import { insightManifestDefinition } from "./insight"
import { paramsDefinition } from "./params"
import { sourceDefinition, sourceManifestDefinition } from "./source"
import { fieldTransformsDefinition } from "./source-fields"
import { resolvedFeedLoaderDefinition } from "./source-loaders"
import { radarPageParamDefinition } from "./source-radar"

export const pluginManifestDefinition = strictObject({ name: nonBlank() })

export const actionManifestDefinition = strictObject({
  description: nonBlank(),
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
  insight: portableJsonSchema(insightManifestDefinition),
}

/** The generator uses this registry for both validators and their runtime lookup. */
export const schemaDefinitions = {
  ...portableJsonSchemas,
  "runtime-source": sourceDefinition,
  "resolved-feed-loader": resolvedFeedLoaderDefinition,
  "field-transforms": fieldTransformsDefinition,
  "radar-page-param": radarPageParamDefinition,
}
