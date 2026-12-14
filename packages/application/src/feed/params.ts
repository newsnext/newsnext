import type { FeedParamSchema } from "@newsnext/sdk/models"

export type FeedParamValues = Record<string, unknown>

export function mergeFeedParamValues(
  current: FeedParamValues | undefined,
  patch: FeedParamValues | undefined,
): FeedParamValues {
  const result: FeedParamValues = {}
  for (const values of [current, patch]) {
    for (const [key, value] of Object.entries(values ?? {})) {
      if (value !== undefined && value !== null) result[key] = value
    }
  }
  return result
}

export function sanitizeFeedParamPatch(
  values: FeedParamValues | undefined,
  params?: Record<string, FeedParamSchema>,
): FeedParamValues {
  if (!params || !values) {
    return {}
  }

  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) =>
      Object.hasOwn(params, key) && value !== undefined && value !== null),
  )
}
