import Type from "typebox"
import { nonBlank, schemaRef, strictObject } from "./common"

const transport = Type.Optional(Type.Union([Type.Literal("browser"), Type.Literal("native")]))
const loaderCommon = {
  transport,
  url: nonBlank(),
  query: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]))),
}
const structuredCommon = {
  ...loaderCommon,
  fetchOptions: Type.Optional(Type.Object({}, { additionalProperties: true })),
  items: Type.Optional(Type.String()),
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
  customLoader: strictObject({ type: Type.Literal("custom"), transport, load: sourceFunctionReference }),
}

/** Complete static loader, including explicit callback module references. */
export const feedLoader = Type.Union(Object.keys(loaderDefs).map(schemaRef))
