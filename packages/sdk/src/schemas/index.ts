import type { TSchema } from "typebox"
import * as Value from "typebox/value"
import { compiledChecks } from "./compiled/index.gen"
import { portableJsonSchemas } from "./definitions"

export { portableJsonSchemas } from "./definitions"
// Re-export directly so Web catalogs do not load TypeBox diagnostics.
export { Check as checkParamsSchema } from "./compiled/params.gen"

export const {
  action: actionManifestSchema,
  params: paramsSchema,
  plugin: pluginManifestSchema,
  source: sourceManifestSchema,
  feed: feedConfigSchema,
  widget: widgetManifestSchema,
} = portableJsonSchemas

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

export { rssConfigDefinition } from "./feed"
export { fieldTransformsDefinition } from "./source-fields"
export { radarPageParamDefinition } from "./source-radar"
export { compileFeedRegex, validateFeedRegexInput } from "./source-regex"
