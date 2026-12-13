import type { TSchema } from "typebox"
import * as Value from "typebox/value"
import { compiledChecks } from "./compiled/index.gen"
import { portableJsonSchemas } from "./definitions"

export { portableJsonSchemas } from "./definitions"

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

/** Diagnose the declared loader branch and identify unexpected keys in the authored object. */
export function firstFeedConfigIssue(value: unknown): ReturnType<typeof firstJsonSchemaIssue> {
  if (compiledChecks.get(feedConfigSchema)?.(value)) return undefined
  const schema = feedConfigSchema as unknown as TSchema & { properties: Record<string, TSchema>, $defs: Record<string, TSchema> }
  const type = (value as { loader?: { type?: unknown } } | null)?.loader?.type
  const definition = typeof type === "string" ? `${type}Loader` : ""
  const diagnosticsSchema = Object.hasOwn(schema.$defs, definition)
    ? { ...schema, properties: { ...schema.properties, loader: { $ref: `#/$defs/${definition}` } } }
    : schema
  const issues = Value.Errors(diagnosticsSchema, value)
  const issue = issues[0]
  if (!issue) return undefined

  const unknown = issues.find(error => error.keyword === "additionalProperties" && (
    error.schemaPath === issue.schemaPath || `${error.schemaPath}/additionalProperties` === issue.schemaPath
  ))
  const propertyPath = (path: string, key: string) => `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`
  if (unknown?.keyword === "additionalProperties") {
    const key = unknown.params.additionalProperties[0]!
    return { instancePath: propertyPath(unknown.instancePath, key), message: `unknown property '${key}'` }
  }
  const { instancePath, message } = issue
  if (issue.keyword === "required" && issue.params.requiredProperties.length === 1) {
    return { instancePath: propertyPath(instancePath, issue.params.requiredProperties[0]!), message }
  }
  return { instancePath, message }
}

export { fieldTransformsDefinition } from "./source-fields"
export { radarPageParamDefinition } from "./source-radar"
export { compileFeedRegex, validateFeedRegexInput } from "./source-regex"
