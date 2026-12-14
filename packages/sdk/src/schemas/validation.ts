import type { TSchema } from "typebox"
import * as Value from "typebox/value"
import { Check as checkParams } from "./compiled/params.gen"
import { paramsDefinition } from "./params"

export function firstSchemaError(schema: object, value: unknown) {
  const issue = Value.Errors(schema as TSchema, value)[0]
  return issue === undefined
    ? undefined
    : { instancePath: issue.instancePath, message: issue.message }
}

// Widget catalogs only need parameter validation. Keep the full registry out of the Web bundle.
export function firstParamsSchemaIssue(value: unknown) {
  if (checkParams(value)) return undefined
  return firstSchemaError(paramsDefinition, value)
}
