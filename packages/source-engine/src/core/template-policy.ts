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
    "scope.request.url",
    "scope.value",
    "source.vars",
  ],
  jsonField: [
    "scope.index",
    "scope.item",
    "scope.params",
    "scope.request.url",
    "scope.response.json",
    "scope.value",
    "source.vars",
  ],
  radarMetadata: [
    "scope.params",
    "scope.page",
    "scope.path",
    "scope.query",
    "source.vars",
  ],
  radarParams: [
    "scope.path",
    "scope.query",
    "source.vars",
  ],
  request: ["scope.params", "source.vars"],
  metadata: ["scope.params", "source.vars"],
} as const satisfies Record<FeedTemplateSlot, readonly string[]>
