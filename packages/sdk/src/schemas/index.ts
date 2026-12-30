import type { ValidateFunction } from "ajv"
import type { NewsItem } from "../models/items"
import type { TSchema } from "typebox"
import * as Value from "typebox/value"
import validate from "./compiled/news-item.gen"
import { portableJsonSchemas } from "./definitions"

export { portableJsonSchemas } from "./definitions"
// Used for local samples, pages retained across a view change and Feed parity tests.
export const checkNewsItem = validate as ValidateFunction<NewsItem>

export const {
  params: paramsSchema,
  source: sourceManifestSchema,
  feed: feedConfigSchema,
  widget: widgetManifestSchema,
} = portableJsonSchemas

/** Validate a schema without changing the input value. */
export function firstJsonSchemaIssue(
  schema: object,
  value: unknown,
): { instancePath: string, message: string } | undefined {
  const issue = Value.Errors(schema as TSchema, value)[0]
  return issue === undefined
    ? undefined
    : { instancePath: issue.instancePath, message: issue.message }
}

export { networkRules, rssConfigDefinition } from "./feed"
export { feedCollectionSchema, loaderMetadataSchema, newsItemSchema } from "./collection"
export { compileFeedRegex, validateFeedRegexInput } from "./source-regex"
