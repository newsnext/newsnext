import type { TSchema } from "typebox"
import Value from "typebox/value"
import { compiledChecks } from "./compiled/index.gen"
import { portableJsonSchemas, schemaDefinitions } from "./definitions"

export { portableJsonSchemas } from "./definitions"

export const {
  action: actionManifestSchema,
  params: paramsSchema,
  plugin: pluginManifestSchema,
  source: sourceManifestSchema,
  insight: insightManifestSchema,
} = portableJsonSchemas

export const sourceSchema = schemaDefinitions["runtime-source"]
export const resolvedFeedLoaderSchema = schemaDefinitions["resolved-feed-loader"]

/** Validate a schema without changing the input value. */
export function firstJsonSchemaIssue(
  schema: object,
  value: unknown,
): { instancePath: string, message: string } | undefined {
  if (compiledChecks.get(schema)?.(value)) return undefined
  const issue = Value.Errors(schema as TSchema, value)[0]
  return issue === undefined
    ? undefined
    : { instancePath: issue.instancePath, message: issue.message }
}

export { fieldTransformsDefinition } from "./source-fields"
export { radarPageParamDefinition } from "./source-radar"
export { compileFeedRegex, validateFeedRegexInput } from "./source-regex"
