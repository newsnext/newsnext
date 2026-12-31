import * as Type from "typebox"
import { strictObject } from "./common"
import { feedDescriptorFields } from "./feed"
import { paramsDefinition } from "./params"
import { sourceIdentityDefinition } from "./source"
import { extractionDefs } from "./source-fields"
import { feedMetadataDefinition } from "./source-metadata"
import { radarMetadataFields, radarRule } from "./source-radar"

// Detail results resolve local Radar references from the result root.
const $defs = {
  fieldTransforms: extractionDefs.fieldTransforms,
  htmlField: extractionDefs.htmlField,
  radarMetadataFields,
}

const feed = strictObject({
  ...feedDescriptorFields,
  id: Type.String({ pattern: "^[^:\\s]+:[^:\\s]+$" }),
  source: sourceIdentityDefinition,
  version: Type.Integer({ minimum: 1 }),
  metadata: feedMetadataDefinition,
  params: Type.Optional(paramsDefinition),
  radar: Type.Optional(Type.Array(radarRule)),
})
const source = strictObject({
  ...sourceIdentityDefinition.properties,
  id: Type.String({ minLength: 1 }),
  feeds: Type.Array(feed, { minItems: 1 }),
})

export const feedDescriptorSchema = { ...feed, $defs }
export const loadedFeedSchema = strictObject(Type.Pick(feed, ["id", "version", "source", "metadata", "network", "params"]).properties)
export const cardFeedSchema = strictObject(Type.Pick(feed, ["id", "version", "source"]).properties)
export const sourceDescriptorSchema = { ...source, $defs }
export const feedListSchema = Type.Array(strictObject(Type.Pick(feed, ["id", "name", "source", "version", "metadata"]).properties))
export const sourceListSchema = Type.Array(strictObject({
  ...sourceIdentityDefinition.properties,
  id: source.properties.id,
  feedIds: Type.Array(feed.properties.id, { minItems: 1 }),
}))
