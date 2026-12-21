import { feedDefinition } from "./feed"
import { paramsDefinition } from "./params"
import { sourceManifestDefinition } from "./source"
import { widgetManifestDefinition } from "./widget"

const jsonSchemaDraft = "https://json-schema.org/draft/2020-12/schema"
const generatedSchemaComment = "Generated from @newsnext/sdk TypeBox definitions; do not edit directly."
const portableJsonSchema = <TSchema extends object>(schema: TSchema) => ({
  $schema: jsonSchemaDraft,
  $comment: generatedSchemaComment,
  ...schema,
})

export const portableJsonSchemas = {
  params: portableJsonSchema(paramsDefinition),
  source: portableJsonSchema(sourceManifestDefinition),
  feed: portableJsonSchema(feedDefinition),
  widget: portableJsonSchema(widgetManifestDefinition),
}
