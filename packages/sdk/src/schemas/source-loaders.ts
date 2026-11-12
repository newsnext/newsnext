import Type from "typebox"
import { nonBlank, schemaRef, strictObject } from "./common"
import { extractionDefs } from "./source-fields"

const loaderCommon = {
  url: Type.Optional(nonBlank()),
  query: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]))),
}
const structuredCommon = {
  ...loaderCommon,
  fetchOptions: Type.Optional(Type.Object({}, { additionalProperties: true })),
  items: Type.Optional(Type.String()),
  sortByTimestamp: Type.Optional(Type.Boolean()),
}
export const sourceFunctionReference = Type.String({
  pattern: "^\\./(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\\.(?:js|mjs|ts)#[A-Za-z_$][A-Za-z0-9_$]*$",
})

const requestReference = Type.Optional(sourceFunctionReference)
const loaderDefinitions = {
  json: strictObject({
    ...structuredCommon,
    request: requestReference,
    type: Type.Optional(Type.Literal("json")),
    fields: Type.Optional(schemaRef("jsonFields")),
    metadata: Type.Optional(schemaRef("jsonMetadataFields")),
    embeddedJson: Type.Optional(strictObject({ select: nonBlank(), attr: Type.Optional(nonBlank()) })),
  }),
  html: strictObject({
    ...structuredCommon,
    request: requestReference,
    type: Type.Optional(Type.Literal("html")),
    fields: Type.Optional(schemaRef("htmlFields")),
    metadata: Type.Optional(schemaRef("htmlMetadataFields")),
    decoding: Type.Optional(nonBlank()),
  }),
  rss: strictObject({ ...loaderCommon, type: Type.Optional(Type.Literal("rss")) }),
}
type StructuredLoaderType = keyof typeof loaderDefinitions
type LoaderType = StructuredLoaderType | "custom"
const loaderTypes = Object.keys(loaderDefinitions) as StructuredLoaderType[]
const loaderReference = (type: LoaderType) => schemaRef(`${type}Loader`)
export const loaderDefs = {
  ...Object.fromEntries(loaderTypes.map(type => [`${type}Loader`, loaderDefinitions[type]])),
  customLoader: strictObject({ type: Type.Optional(Type.Literal("custom")), load: Type.Optional(sourceFunctionReference) }),
}
const manifestLoaderTypes: LoaderType[] = [...loaderTypes, "custom"]
export const feedLoader = Type.Union(manifestLoaderTypes.map(loaderReference))

function completeLoaderVariants(types: LoaderType[]) {
  return {
    type: "object",
    required: ["type"],
    properties: { type: Type.Union(types.map(type => Type.Literal(type))) },
    allOf: types.map(type => ({
      if: { properties: { type: { const: type } }, required: ["type"] },
      then: {
        allOf: [loaderReference(type), {
          required: type === "custom" ? ["load"] : type === "rss" ? ["url"] : ["url", "fields"],
          ...(type === "json" || type === "html"
            ? {
                properties: { fields: { required: ["title", "url"], properties: { mark: { required: ["src"] } } } },
                not: { required: ["request", "fetchOptions"] },
              }
            : {}),
        }],
      },
    })),
  }
}
export const completePortableLoader = completeLoaderVariants(manifestLoaderTypes)
const request = Type.Optional(Type.Function([], Type.Unknown()))
export const runtimeLoaderDefs = {
  ...loaderDefs,
  jsonLoader: strictObject({ ...loaderDefinitions.json.properties, request }),
  htmlLoader: strictObject({ ...loaderDefinitions.html.properties, request }),
  customLoader: strictObject({ type: Type.Optional(Type.Literal("custom")), load: Type.Optional(Type.Function([], Type.Unknown())) }),
}
const runtimeLoaderTypes: LoaderType[] = [...loaderTypes, "custom"]
const completeRuntimeLoader = completeLoaderVariants(runtimeLoaderTypes)

/** Validate a complete loader after Source defaults have been applied. */
export const resolvedFeedLoaderDefinition = Type.Unsafe({
  ...completeRuntimeLoader,
  $defs: { ...extractionDefs, ...runtimeLoaderDefs },
})
