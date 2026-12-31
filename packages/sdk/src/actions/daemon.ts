import type { JsonValue } from "../client/types.js"
import type { FeedFetchResult, FeedInspection, InspectFeedInput, DebugFeedInput } from "../models/index.js"
import * as Type from "typebox"
import { widgetCatalogEntrySchema } from "../models/service"
import { feedLoadResponseSchema, liveCardReadResultSchema, liveCardSummarySchema, newsItemSchema, refreshed } from "../schemas/collection.js"
import { strictObject } from "../schemas/common.js"
import { feedMetadataDefinition } from "../schemas/source-metadata.js"
import { defineActionContract } from "./definition.js"
import { CardIdInput, CardIdParam, EmptyObject, Identifier, LiveWidgetIdInput, LiveWidgetIdParam, RecordValue, stringEnum, WidgetIdParam } from "./schema.js"

const FeedTarget = {
  feedId: Type.String({ minLength: 1, description: "Installed Feed ID (github:issues) or absolute Source directory or JSON manifest followed by the Feed key (/tmp/github:issues)." }),
}

const DebugExecution = {
  durationMs: Type.Number(),
  loadedAt: Type.Number(),
  params: RecordValue,
}
const DebugFetches = Type.Array(Type.Unsafe<FeedFetchResult>(RecordValue))

const FeedDebugResult = strictObject({
  items: Type.Array(newsItemSchema),
  metadata: Type.Optional(feedMetadataDefinition),
  execution: strictObject({
    ...DebugExecution,
    sourceId: Type.String(),
    feedId: Type.String(),
    feedVersion: Type.Number(),
  }),
  fetches: DebugFetches,
})

const feedDebugAction = defineActionContract({
  name: "feed.debug",
  kind: "command",
  description: "Debug a Feed (github:issues or /tmp/github:issues) without using its saved result. Returns normalized NewsItems before collection ordering and request traces in fetches.",
  params: Type.Unsafe<DebugFeedInput>(strictObject({
    ...FeedTarget,
    params: Type.Optional(RecordValue),
  })),
  result: FeedDebugResult,
})

const feedInspectAction = defineActionContract({
  name: "feed.inspect",
  kind: "query",
  description: "Inspect expanded configuration, field origins and omissions without executing loaders. Use github:issues for an installed Feed or /tmp/github:issues for a local Source.",
  params: Type.Unsafe<InspectFeedInput>(strictObject(FeedTarget)),
  result: Type.Unsafe<FeedInspection>(strictObject({
    feedId: Identifier,
    config: RecordValue,
    origins: Type.Record(Type.String(), Type.String()),
    omitted: Type.Array(Type.String()),
  })),
})

const feedLoadAction = defineActionContract({
  name: "feed.load",
  kind: "command",
  description: "Load a Feed with item positions and blocking applied. Cache hits have refreshed set to false.",
  params: strictObject({
    params: Type.Optional(RecordValue),
    requestId: Type.Optional(Identifier),
    browserConnectionId: Type.Optional(Identifier),
    feedId: Identifier,
  }),
  result: feedLoadResponseSchema,
})

const feedCancelAction = defineActionContract({
  name: "feed.cancel",
  kind: "command",
  description: "Cancel an active daemon Feed load.",
  params: strictObject({ requestId: Identifier }),
  result: EmptyObject,
})

const widgetListAction = defineActionContract({
  name: "widget.list",
  kind: "query",
  description: "List Widget definitions, including data-only definitions and root-relative view entry paths.",
  params: EmptyObject,
  result: Type.Array(widgetCatalogEntrySchema),
})

const liveCardLoadAction = defineActionContract({
  name: "liveCard.load",
  kind: "command",
  description: "Load a LiveCard using its saved settings. Cache hits and missing definitions have refreshed set to false.",
  params: CardIdInput,
  result: liveCardReadResultSchema,
})

const liveCardReadSnapshotAction = defineActionContract({
  name: "liveCard.readSnapshot",
  kind: "query",
  description: "Read saved content without running the Source. Check definitionStatus even when content is available.",
  params: CardIdInput,
  result: liveCardReadResultSchema,
})

const liveCardReadSummariesAction = defineActionContract({
  name: "liveCard.readSummaries",
  kind: "query",
  description: "Read presentation summaries for configured LiveCards without loading their Feeds or returning items.",
  params: strictObject({ cardIds: Type.Array(CardIdParam, { uniqueItems: true }) }),
  result: Type.Array(liveCardSummarySchema),
})

const WidgetInputs = {
  cardIds: Type.Optional(Type.Array(CardIdParam)),
  params: Type.Optional(RecordValue),
}
const WidgetTarget = { widgetId: WidgetIdParam, ...WidgetInputs }
const WidgetTrigger = Type.Optional(stringEnum(["manual", "visible"] as const))

const widgetDebugAction = defineActionContract({
  name: "widget.debug",
  kind: "command",
  description: "Debug a Widget loader by installed ID or absolute path (/tmp/notes). Returns data before view selection and request traces in fetches. Skips Widget snapshot reads and writes.",
  params: strictObject({
    widgetId: Type.String({ minLength: 1, description: "Installed Widget ID or absolute path to a Widget directory (/tmp/notes) or its widget.json." }),
    ...WidgetInputs,
  }),
  result: strictObject({
    data: Type.Unsafe<JsonValue>(Type.Unknown()),
    execution: strictObject({
      ...DebugExecution,
      widgetId: Type.String(),
      cardIds: Type.Array(CardIdParam),
    }),
    fetches: DebugFetches,
  }),
})

const WidgetDataResultSchema = strictObject({
  data: Type.Unsafe<JsonValue>(Type.Unknown()),
  liveCardQuery: Type.Optional(Type.String()),
  blockedCount: Type.Optional(Type.Integer({ minimum: 1 })),
  refreshedAt: Type.Number(),
  refreshed,
  refreshError: Type.Optional(Type.Literal("WIDGET_REFRESH_FAILED")),
})

const WidgetSnapshot = Type.Union([WidgetDataResultSchema, Type.Null()])

const widgetReadSnapshotAction = defineActionContract({
  name: "widget.readSnapshot",
  kind: "query",
  description: "Read saved data for these inputs, or null if absent. Background failures mark saved data with refreshError.",
  params: strictObject(WidgetTarget),
  result: WidgetSnapshot,
})

const widgetLoadAction = defineActionContract({
  name: "widget.load",
  kind: "command",
  description: "Run a Widget with optional cardIds and params. Defaults to manual. Visible loads can reuse saved data.",
  params: strictObject({ ...WidgetTarget, trigger: WidgetTrigger }),
  result: WidgetDataResultSchema,
})

const liveWidgetReadSnapshotAction = defineActionContract({
  name: "liveWidget.readSnapshot",
  kind: "query",
  description: "Read saved data for this placement, or null if absent. Background failures mark saved data with refreshError.",
  params: LiveWidgetIdInput,
  result: WidgetSnapshot,
})

const liveWidgetLoadAction = defineActionContract({
  name: "liveWidget.load",
  kind: "command",
  description: "Run a LiveWidget with its saved parameters and Board scope. Defaults to manual. Visible loads can reuse saved data.",
  params: strictObject({
    liveWidgetId: LiveWidgetIdParam,
    trigger: WidgetTrigger,
  }),
  result: WidgetDataResultSchema,
})

export const daemonActionContracts = [
  feedInspectAction,
  feedDebugAction,
  feedLoadAction,
  feedCancelAction,
  widgetListAction,
  widgetDebugAction,
  widgetLoadAction,
  widgetReadSnapshotAction,
  liveCardLoadAction,
  liveCardReadSnapshotAction,
  liveCardReadSummariesAction,
  liveWidgetReadSnapshotAction,
  liveWidgetLoadAction,
] as const
