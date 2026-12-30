import type { FeedParamSchema, FeedParamSchemaMap, InferFeedParams, InferFeedParamValue } from "@newsnext/sdk/models"

import { FeedParamValueError } from "@newsnext/sdk/models"
import { compileFeedRegex, validateFeedRegexInput } from "@newsnext/sdk/schemas"

type FeedParamValidationResult<TValue> =
  | { valid: true, value: TValue }
  | { error: string, valid: false }

type FeedParamsValidationResult<TParams extends FeedParamSchemaMap> =
  | {
    errors: Partial<Record<keyof TParams, string>>
    valid: true
    values: Partial<InferFeedParams<TParams>>
  }
  | {
    errors: Partial<Record<keyof TParams, string>>
    valid: false
  }

function trimInput(value: unknown): unknown {
  return typeof value === "string" ? value.trim() : value
}

function assertFeedParamValue<TParam extends FeedParamSchema>(
  param: TParam,
  value: InferFeedParamValue<TParam>,
): InferFeedParamValue<TParam> {
  if (param.type === "number") {
    const numericValue = value as number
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

/** Convert input for display and cache keys without running form constraints. */
export function coerceFeedParamValue(type: FeedParamSchema["type"], value: unknown) {
  if (type === "multiselect") {
    return Array.isArray(value)
      ? value.map(item => String(trimInput(item)))
      : String(value).split(",").map(item => item.trim()).filter(Boolean)
  }
  const input = Array.isArray(value) ? value.map(trimInput) : trimInput(value)
  switch (type) {
    case "number": {
      const number = Number(input)
      return Number.isFinite(number) ? number : undefined
    }
    case "switch":
      if (input === true || input === "true" || input === "1" || input === 1) return true
      if (input === false || input === "false" || input === "0" || input === 0) return false
      return undefined
    default:
      return String(input)
  }
}

export function parseFeedParamValue<TParam extends FeedParamSchema>(
  param: TParam,
  value: unknown,
): InferFeedParamValue<TParam> {
  const input = value ?? param.default
  if (
    param.required
    && ((typeof input === "string" && !input.trim()) || (Array.isArray(input) && input.length === 0))
  ) {
    throw new FeedParamValueError(`Invalid value for '${param.title}': expected a non-empty value`)
  }

  const normalized = coerceFeedParamValue(param.type, input)
  if (normalized === undefined) {
    const expected = param.type === "switch" ? "a switch value" : "a number"
    throw new FeedParamValueError(`Invalid value for '${param.title}': expected ${expected}`)
  }
  return assertFeedParamValue(param, normalized as InferFeedParamValue<TParam>)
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
