import type { WidgetDataResult } from "../client/types.js"
import type { FeedFetchResult, FeedInspection, InspectDeveloperFeedInput, RunDeveloperFeedInput } from "../models/index.js"
import * as Type from "typebox"
import { logEntrySchema, logsSetLevelParamsSchema, widgetCatalogEntrySchema } from "../models/service"
import { feedLoadResponseSchema, liveCardReadResultSchema, liveCardSummarySchema, newsItemSchema } from "../schemas/collection.js"
import { strictObject } from "../schemas/common.js"
import { feedMetadataDefinition } from "../schemas/source-metadata.js"
import { defineActionContract } from "./definition.js"
import { EmptyObject, Identifier, LiveWidgetIdParam, RecordValue, stringEnum } from "./schema.js"

const DeveloperRunFeedParams = Type.Unsafe<RunDeveloperFeedInput>(Type.Union([
  Type.Object({
    debug: Type.Boolean(),
    params: Type.Optional(RecordValue),
    feedId: Identifier,
  }, { additionalProperties: false }),
  Type.Object({
    debug: Type.Boolean(),
    params: Type.Optional(RecordValue),
    source: RecordValue,
    sourceId: Identifier,
    feedId: Identifier,
    useSourceSecrets: Type.Optional(Type.Boolean()),
  }, { additionalProperties: false }),
]))

// The developer sees normalized items before collection ordering and wrapping.
const DeveloperRunFeedResult = strictObject({
  data: Type.Array(newsItemSchema),
  metadata: Type.Optional(feedMetadataDefinition),
  execution: strictObject({
    durationMs: Type.Number(),
    loadedAt: Type.Number(),
    params: RecordValue,
    sourceId: Type.String(),
    feedId: Type.String(),
    feedVersion: Type.Number(),
  }),
  fetches: Type.Optional(Type.Array(Type.Unsafe<FeedFetchResult>(RecordValue))),
})

const developerRunFeedAction = defineActionContract({
  name: "developer.runFeed",
  kind: "command",
  description: "Run a registered or supplied Feed and inspect its results.",
  params: DeveloperRunFeedParams,
  result: DeveloperRunFeedResult,
})

const developerInspectFeedAction = defineActionContract({
  name: "developer.inspectFeed",
  kind: "query",
  description: "Inspect expanded Feed authoring configuration, field origins and omissions without executing loaders.",
  params: Type.Unsafe<InspectDeveloperFeedInput>(Type.Union([
    Type.Object({ feedId: Identifier }, { additionalProperties: false }),
    Type.Object({ sourceId: Identifier, source: RecordValue, feedId: Identifier }, { additionalProperties: false }),
  ])),
  result: Type.Unsafe<FeedInspection>(Type.Object({
    feedId: Identifier,
    config: RecordValue,
    origins: Type.Record(Type.String(), Type.String()),
    omitted: Type.Array(Type.String()),
  }, { additionalProperties: false })),
})

const feedLoadAction = defineActionContract({
  name: "feed.load",
  kind: "command",
  description: "Load one configured Feed through the daemon Feed runtime.",
  params: Type.Object({
    params: Type.Optional(RecordValue),
    requestId: Type.Optional(Identifier),
    browserConnectionId: Type.Optional(Identifier),
    feedId: Identifier,
  }, { additionalProperties: false }),
  result: feedLoadResponseSchema,
})

const feedCancelAction = defineActionContract({
  name: "feed.cancel",
  kind: "command",
  description: "Cancel an active daemon Feed load.",
  params: Type.Object({ requestId: Identifier }, { additionalProperties: false }),
  result: EmptyObject,
})

const daemonGetWidgetsAction = defineActionContract({
  name: "daemon.getWidgets",
  kind: "query",
  description: "List Widget definitions, including data-only definitions and root-relative view entry paths.",
  params: EmptyObject,
  result: Type.Array(widgetCatalogEntrySchema),
})

const daemonGetLogsAction = defineActionContract({
  name: "daemon.getLogs",
  kind: "query",
  description: "Get recent NewsNext daemon logs.",
  params: EmptyObject,
  result: Type.Array(logEntrySchema),
})

const daemonSetLogLevelAction = defineActionContract({
  name: "daemon.setLogLevel",
  kind: "mutation",
  description: "Set the NewsNext daemon log level (off disables logging entirely).",
  params: logsSetLevelParamsSchema,
  result: EmptyObject,
})

const liveCardLoadAction = defineActionContract({
  name: "liveCard.load",
  kind: "query",
  description: "Refresh a LiveCard and return its resolved presentation and content; unavailable definitions retain readable cached content.",
  params: Type.Object({ cardId: Identifier }, { additionalProperties: false }),
  result: liveCardReadResultSchema,
})

const liveCardReadSnapshotAction = defineActionContract({
  name: "liveCard.readSnapshot",
  kind: "query",
  description: "Read cached LiveCard presentation and content without executing its Source. Definition availability is explicit.",
  params: Type.Object({ cardId: Identifier }, { additionalProperties: false }),
  result: liveCardReadResultSchema,
})

const liveCardReadSummariesAction = defineActionContract({
  name: "liveCard.readSummaries",
  kind: "query",
  description: "Read presentation summaries for configured LiveCards without loading their Feeds or returning items.",
  params: Type.Object({ cardIds: Type.Array(Identifier, { uniqueItems: true }) }, { additionalProperties: false }),
  result: Type.Array(liveCardSummarySchema),
})

const WidgetDataResultSchema = Type.Unsafe<WidgetDataResult>(Type.Object({
  data: Type.Unknown(),
  liveCardQuery: Type.Optional(Type.String()),
  blockedCount: Type.Optional(Type.Integer({ minimum: 1 })),
  refreshedAt: Type.Number(),
  errors: Type.Array(Type.Unknown()),
}, { additionalProperties: false }))

const liveWidgetReadSnapshotAction = defineActionContract({
  name: "liveWidget.readSnapshot",
  kind: "query",
  description: "Read the saved result for a LiveWidget's current Board and parameters without running its loader. Returns null when no snapshot exists.",
  params: Type.Object({ liveWidgetId: LiveWidgetIdParam }, { additionalProperties: false }),
  result: Type.Union([WidgetDataResultSchema, Type.Null()]),
})

const liveWidgetLoadAction = defineActionContract({
  name: "liveWidget.load",
  kind: "query",
  description: "Refresh a LiveWidget using its saved parameters and Board scope. Defaults to manual refresh. Visible refresh follows the Widget's visibility policy.",
  params: Type.Object({
    liveWidgetId: LiveWidgetIdParam,
    trigger: Type.Optional(stringEnum(["manual", "visible"] as const)),
  }, { additionalProperties: false }),
  result: WidgetDataResultSchema,
})

export const daemonActionContracts = [
  developerRunFeedAction,
  developerInspectFeedAction,
  feedLoadAction,
  feedCancelAction,
  daemonGetWidgetsAction,
  daemonGetLogsAction,
  daemonSetLogLevelAction,
  liveCardLoadAction,
  liveCardReadSnapshotAction,
  liveCardReadSummariesAction,
  liveWidgetReadSnapshotAction,
  liveWidgetLoadAction,
] as const
