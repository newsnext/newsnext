import * as Type from "typebox"
import { nonBlank, schemaRef, strictObject } from "./common"

const loaderCommon = {
  url: nonBlank(),
  query: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]))),
}
const structuredRequest = {
  ...loaderCommon,
  fetchOptions: Type.Optional(Type.Object({}, { additionalProperties: true })),
  items: Type.Optional(Type.String()),
}
const structuredCommon = {
  ...structuredRequest,
  sortByTimestamp: Type.Optional(Type.Boolean()),
}
const sourceFunctionReference = Type.String({
  pattern: "^\\./(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\\.(?:js|mjs|ts)#[A-Za-z_$][A-Za-z0-9_$]*$",
})

const requestReference = Type.Optional(sourceFunctionReference)
export const loaderDefs = {
  jsonLoader: Type.Object({
    ...structuredCommon,
    request: requestReference,
    type: Type.Literal("json"),
    fields: schemaRef("jsonFields"),
    metadata: Type.Optional(schemaRef("jsonMetadataFields")),
    embeddedJson: Type.Optional(strictObject({ select: nonBlank(), attr: Type.Optional(nonBlank()) })),
  }, { additionalProperties: false, not: { required: ["request", "fetchOptions"] } }),
  htmlLoader: Type.Object({
    ...structuredCommon,
    request: requestReference,
    type: Type.Literal("html"),
    fields: schemaRef("htmlFields"),
    metadata: Type.Optional(schemaRef("htmlMetadataFields")),
    decoding: Type.Optional(nonBlank()),
  }, { additionalProperties: false, not: { required: ["request", "fetchOptions"] } }),
  rssLoader: strictObject({ ...loaderCommon, type: Type.Literal("rss") }),
  customLoader: strictObject({ type: Type.Literal("custom"), load: sourceFunctionReference }),
}

/** Complete static loader, including explicit callback module references. */
export const feedLoader = Type.Union(Object.keys(loaderDefs).map(schemaRef))

// Without a LiveCard, JSON and HTML extraction can project arbitrary named fields.
export const widgetFieldLoaders = [
  Type.Object({
    ...structuredRequest,
    type: Type.Literal("json"),
    request: requestReference,
    embeddedJson: loaderDefs.jsonLoader.properties.embeddedJson,
    fields: Type.Record(nonBlank(), schemaRef("jsonField"), { minProperties: 1 }),
  }, { additionalProperties: false, not: { required: ["request", "fetchOptions"] } }),
  Type.Object({
    ...structuredRequest,
    type: Type.Literal("html"),
    request: requestReference,
    decoding: loaderDefs.htmlLoader.properties.decoding,
    fields: Type.Record(nonBlank(), schemaRef("htmlField"), { minProperties: 1 }),
  }, { additionalProperties: false, not: { required: ["request", "fetchOptions"] } }),
]
