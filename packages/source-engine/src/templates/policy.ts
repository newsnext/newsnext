export type FeedTemplateSlot
  = | "field"
    | "jsonField"
    | "radarMetadata"
    | "radarParams"
    | "request"
    | "metadata"

export const feedTemplatePaths = {
  field: [
    "scope.index",
    "scope.item",
    "scope.params",
    "scope.paramLabels",
    "scope.request.url",
    "scope.value",
  ],
  jsonField: [
    "scope.index",
    "scope.item",
    "scope.params",
    "scope.paramLabels",
    "scope.request.url",
    "scope.response.json",
    "scope.value",
  ],
  radarMetadata: [
    "scope.params",
    "scope.paramLabels",
    "scope.page",
    "scope.path",
    "scope.query",
  ],
  radarParams: [
    "scope.path",
    "scope.query",
  ],
  request: ["scope.params"],
  metadata: ["scope.params", "scope.paramLabels"],
} as const satisfies Record<FeedTemplateSlot, readonly string[]>
