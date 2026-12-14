import type { BoardLayer } from "@newsnext/sdk/models"

export interface AppRouteSearch {
  layer?: BoardLayer
}
export function validateAppRouteSearch(search: Record<string, unknown>): AppRouteSearch {
  return { layer: search.layer === "now" || search.layer === "next" ? search.layer : undefined }
}
