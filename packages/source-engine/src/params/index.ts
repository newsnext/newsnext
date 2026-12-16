import type { FeedParamSchema, FeedParamSchemaMap, InferFeedParams, InferFeedParamValue } from "@newsnext/sdk/models"

import { FeedParamValueError } from "@newsnext/sdk/models"
import { checkParamsSchema, compileFeedRegex, validateFeedRegexInput } from "@newsnext/sdk/schemas"
import { assertFeedParamDefinitionsShape } from "./schema"

export type FeedParamValidationResult<TValue> =
  | { valid: true, value: TValue }
  | { error: string, valid: false }

export type FeedParamsValidationResult<TParams extends FeedParamSchemaMap> =
  | {
    errors: Partial<Record<keyof TParams, string>>
    valid: true
    values: Partial<InferFeedParams<TParams>>
  }
  | {
    errors: Partial<Record<keyof TParams, string>>
    valid: false
  }

function trimFeedParamInput(value: unknown): unknown {
  if (typeof value === "string") return value.trim()
  if (Array.isArray(value)) {
    return value.map(item => typeof item === "string" ? item.trim() : item)
  }
  return value
}

function assertFeedParamValue<TParam extends FeedParamSchema>(
  param: TParam,
  value: InferFeedParamValue<TParam>,
): InferFeedParamValue<TParam> {
  if (param.type === "number") {
    const numericValue = value as number
    if (!Number.isFinite(numericValue)) {
      throw new FeedParamValueError(`Invalid value for '${param.title}': expected a number`)
    }
    if (param.min !== undefined && numericValue < param.min) {
      throw new FeedParamValueError(`Invalid value for '${param.title}': expected a number >= ${param.min}`)
    }
    if (param.max !== undefined && numericValue > param.max) {
      throw new FeedParamValueError(`Invalid value for '${param.title}': expected a number <= ${param.max}`)
    }
  }

  if (param.type === "select") {
    const allowedValues = new Set(param.values.map(option => option.value))
    if (!allowedValues.has(value as string)) {
      throw new FeedParamValueError(`Invalid value for '${param.title}'`)
    }
  }

  if (param.type === "multiselect") {
    const allowedValues = new Set(param.values.map(option => option.value))
    const values = value as string[]
    const invalidValue = values.find(option => !allowedValues.has(option))
    if (invalidValue !== undefined) {
      throw new FeedParamValueError(`Invalid value '${invalidValue}' for '${param.title}'`)
    }
  }

  if (param.type === "url") {
    let url: URL
    try {
      url = new URL(value as string)
    } catch {
      throw new FeedParamValueError(`Invalid value for '${param.title}': expected an HTTP(S) URL`)
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new FeedParamValueError(`Invalid value for '${param.title}': expected an HTTP(S) URL`)
    }
  }

  if (param.validate) {
    const stringValues: string[] = Array.isArray(value) ? value.map(String) : [String(value)]
    // WHY: empty strings are "unset", not invalid; validating them would make optional params un-clearable.
    const valuesToValidate = stringValues.filter(item => item !== "")
    if ("format" in param.validate) {
      if (param.validate.format === "digits" && valuesToValidate.some(item => !/^\d+$/.test(item))) {
        throw new FeedParamValueError(`Invalid value for '${param.title}': expected digits`)
      }
    }
    if ("regex" in param.validate) {
      const regex = compileFeedRegex(param.validate.regex)
      const matches = valuesToValidate.every((item) => {
        try {
          validateFeedRegexInput(item)
          return regex.test(item)
        } catch {
          return false
        }
      })
      if (!matches) {
        throw new FeedParamValueError(`Invalid value for '${param.title}'`)
      }
    }
  }

  return value
}

function parseSwitchValue(param: FeedParamSchema, value: unknown): boolean {
  if (value === true || value === "true" || value === "1" || value === 1) return true
  if (value === false || value === "false" || value === "0" || value === 0) return false
  throw new FeedParamValueError(`Invalid value for '${param.title}': expected a switch value`)
}

export function parseFeedParamValue<TParam extends FeedParamSchema>(
  param: TParam,
  value: unknown,
): InferFeedParamValue<TParam> {
  const input = value ?? param.default
  const normalizedInput = trimFeedParamInput(input)
  if (
    param.required
    && (normalizedInput === "" || (Array.isArray(normalizedInput) && normalizedInput.length === 0))
  ) {
    throw new FeedParamValueError(`Invalid value for '${param.title}': expected a non-empty value`)
  }

  switch (param.type) {
    case "number":
      return assertFeedParamValue(param, Number(normalizedInput) as InferFeedParamValue<TParam>)
    case "switch":
      return assertFeedParamValue(
        param,
        parseSwitchValue(param, normalizedInput) as InferFeedParamValue<TParam>,
      )
    case "multiselect":
      return assertFeedParamValue(
        param,
        (
          Array.isArray(normalizedInput)
            ? normalizedInput.map(String)
            : String(normalizedInput).split(",").map(item => item.trim()).filter(Boolean)
        ) as InferFeedParamValue<TParam>,
      )
    case "text":
    case "url":
    case "select":
      return assertFeedParamValue(param, String(normalizedInput) as InferFeedParamValue<TParam>)
    default:
      return assertFeedParamValue(param, normalizedInput as InferFeedParamValue<TParam>)
  }
}

export function validateFeedParamValue<TParam extends FeedParamSchema>(
  param: TParam,
  value: unknown,
): FeedParamValidationResult<InferFeedParamValue<TParam>> {
  try {
    return { valid: true, value: parseFeedParamValue(param, value) }
  } catch (error) {
    if (error instanceof FeedParamValueError) {
      return { error: error.message, valid: false }
    }
    throw error
  }
}

export function validateFeedParamPatch<TParams extends FeedParamSchemaMap>(
  params: TParams | undefined,
  rawValues: Record<string, unknown> = {},
): FeedParamsValidationResult<TParams> {
  if (!params) return { errors: {}, valid: true, values: {} }

  const errors: Partial<Record<keyof TParams, string>> = {}
  const values: Partial<InferFeedParams<TParams>> = {}
  for (const [key, value] of Object.entries(rawValues)) {
    // WHY: patches are partial overlays; unknown/null keys mean "not set", so ignoring them keeps old params intact.
    if (!Object.hasOwn(params, key) || value === undefined || value === null) continue
    const result = validateFeedParamValue(params[key] as FeedParamSchema, value)
    if (result.valid) {
      values[key as keyof TParams] = result.value as InferFeedParams<TParams>[keyof TParams]
    } else {
      errors[key as keyof TParams] = result.error
    }
  }

  return Object.keys(errors).length === 0
    ? { errors, valid: true, values }
    : { errors, valid: false }
}

export function validateFeedParamDefinitions(
  params: unknown,
  location: string,
): void {
  if (params === undefined) return
  assertFeedParamDefinitionsShape(params, location)
  validateParamConstraints(params, location)
}

// Catalogs use the compiled schema without bundling the authoring diagnostics.
export function parseCatalogParams(params: unknown, location: string): FeedParamSchemaMap | undefined {
  if (params === undefined) return
  if (!checkParamsSchema(params)) throw new TypeError(`Invalid parameter definitions at ${location}`)
  return validateParamConstraints(params as FeedParamSchemaMap, location)
}

function validateParamConstraints(params: FeedParamSchemaMap, location: string): FeedParamSchemaMap {
  for (const [key, value] of Object.entries(params)) {
    const paramLocation = `${location}.${key}`
    if (value.type === "number" && value.min !== undefined && value.max !== undefined && value.min > value.max) {
      throw new TypeError(`${paramLocation}.min must not exceed max`)
    }
    if (value.type === "select" || value.type === "multiselect") {
      const optionValues = value.values.map(option => option.value)
      if (new Set(optionValues).size !== optionValues.length) {
        throw new TypeError(`${paramLocation}.values must contain unique values`)
      }
    }
    if (value.validate && "regex" in value.validate) {
      try {
        compileFeedRegex(value.validate.regex)
      } catch (error) {
        throw new TypeError(`${paramLocation}.validate.regex is invalid`, { cause: error })
      }
    }

    try {
      parseFeedParamValue(value, undefined)
    } catch (error) {
      throw new TypeError(`${paramLocation}.default is invalid`, { cause: error })
    }
  }
  return params
}

export function parseFeedParams<TParams extends FeedParamSchemaMap>(
  params: TParams | undefined,
  rawValues: Record<string, unknown> = {},
): InferFeedParams<TParams> {
  if (!params) {
    return {} as InferFeedParams<TParams>
  }

  return Object.fromEntries(
    Object.entries(params).map(([key, param]) => [
      key,
      parseFeedParamValue(param, rawValues[key]),
    ]),
  ) as InferFeedParams<TParams>
}

/** Display labels for validated select values; other parameter kinds have no option label. */
export function resolveFeedParamLabels(
  definitions: FeedParamSchemaMap | undefined,
  values: Record<string, unknown>,
): Record<string, string> {
  return Object.fromEntries(Object.entries(definitions ?? {}).flatMap(([key, param]) => {
    if (param.type !== "select") return []
    const option = param.values.find(option => option.value === values[key])
    return option ? [[key, option.label]] : []
  }))
}
