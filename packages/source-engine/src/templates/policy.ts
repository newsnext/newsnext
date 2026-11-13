export type FeedTemplateSlot
  = | "field"
    | "jsonField"
    | "radarMetadata"
    | "radarParams"
    | "request"
    | "metadata"

const feedPaths = ["feed.params", "feed.paramLabels"] as const
const fieldPaths = [...feedPaths, "request.url", "field.value"] as const
const radarPaths = ["radar.path", "radar.query"] as const

export const feedTemplatePaths = {
  field: fieldPaths,
  jsonField: ["item", ...fieldPaths],
  radarMetadata: [...feedPaths, "radar.page", ...radarPaths],
  radarParams: radarPaths,
  request: ["feed.params"],
  metadata: feedPaths,
} as const satisfies Record<FeedTemplateSlot, readonly string[]>
