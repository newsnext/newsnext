import * as Type from "typebox"
import { nonBlank, schemaRef, strictObject } from "./common"

const sourceFunctionReference = Type.String({
  pattern: "^\\./(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\\.(?:js|ts)#[A-Za-z_$][A-Za-z0-9_$]*$",
  // JSON Schema patterns lack flags. Match node_modules on case-insensitive volumes too.
  not: { pattern: "/[nN][oO][dD][eE]_[mM][oO][dD][uU][lL][eE][sS]/" },
})

const input = {
  request: Type.Optional(sourceFunctionReference),
  fetchOptions: Type.Optional(Type.Object({
    method: Type.Optional(nonBlank()),
    headers: Type.Optional(Type.Record(nonBlank(), Type.String())),
    timeout: Type.Optional(Type.Integer({ minimum: 1, maximum: 60000 })),
    retry: Type.Optional(Type.Integer({ minimum: 0, maximum: 63 })),
    body: Type.Optional(Type.String()),
    json: Type.Optional(Type.Unknown()),
  }, { additionalProperties: false, not: { required: ["body", "json"] } })),
  url: Type.Optional(nonBlank()),
  exec: Type.Optional(Type.Array(Type.String({ maxLength: 4096 }), { minItems: 1, maxItems: 129 })),
  query: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]))),
}
// Transport and extraction are independent.
const inputPolicy = {
  additionalProperties: false,
  oneOf: ["url", "exec", "request"].map(key => ({ required: [key] })),
  if: { not: { required: ["url"] } },
  then: { not: { anyOf: ["query", "fetchOptions"].map(key => ({ required: [key] })) } },
}
const feedExtraction = {
  ...input,
  items: Type.Optional(Type.String()),
  sortByTimestamp: Type.Optional(Type.Boolean()),
  allowEmpty: Type.Optional(Type.Boolean()),
}
export const loaderDefs = {
  jsonLoader: Type.Object({
    ...feedExtraction,
    type: Type.Literal("json"),
    fields: schemaRef("jsonFields"),
    metadata: Type.Optional(schemaRef("jsonMetadataFields")),
    embeddedJson: Type.Optional(strictObject({ select: nonBlank(), attr: Type.Optional(nonBlank()) })),
  }, inputPolicy),
  htmlLoader: Type.Object({
    ...feedExtraction,
    type: Type.Literal("html"),
    fields: schemaRef("htmlFields"),
    metadata: Type.Optional(schemaRef("htmlMetadataFields")),
    decoding: Type.Optional(nonBlank()),
  }, inputPolicy),
  rssLoader: Type.Object({ ...input, type: Type.Literal("rss") }, inputPolicy),
  customLoader: strictObject({ type: Type.Literal("custom"), load: sourceFunctionReference }),
}

/** Complete static loader, including explicit callback module references. */
export const feedLoader = Type.Union(Object.keys(loaderDefs).map(schemaRef))
