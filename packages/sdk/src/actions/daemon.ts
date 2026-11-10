import type { DaemonStatus, FeedLoadResponse, LiveCardReadResult, LiveCardSummary, RunDeveloperFeedInput, RunDeveloperFeedOutput } from "../models/index.js"
import Type from "typebox"
import { insightCatalogEntrySchema, logEntrySchema, logsSetLevelParamsSchema } from "../models/service"
import { defineActionContract } from "./definition.js"
import { EmptyObject, Identifier, RecordValue, stringEnum } from "./schema.js"

const FeedLoadResponseResult = Type.Unsafe<FeedLoadResponse>(Type.Object({
  fetchProtected: Type.Boolean(),
  fetchedAt: Type.Number(),
  loadedAt: Type.Number(),
  params: RecordValue,
  result: Type.Object({}, { additionalProperties: true }),
}, { additionalProperties: false }))

const LiveCardReadResultSchema = Type.Unsafe<LiveCardReadResult>(Type.Object({
  definition: Type.Optional(Type.Union([Type.Object({}, { additionalProperties: true }), Type.Null()])),
  snapshot: Type.Union([FeedLoadResponseResult, Type.Null()]),
  checkedAt: Type.Number(),
  request: Type.Object({
    feedId: Identifier,
    params: RecordValue,
    initialMetadata: Type.Optional(RecordValue),
  }, { additionalProperties: false }),
  metadata: Type.Optional(RecordValue),
}, { additionalProperties: false }))

const DaemonStatusResult = Type.Unsafe<DaemonStatus>(Type.Object({
  ready: Type.Boolean(),
  daemonVersion: Type.Optional(Type.String()),
  capabilities: Type.Array(Type.String()),
  state: stringEnum(["connected", "serviceNotRunning"] as const),
  insightServerOrigin: Type.Optional(Type.String()),
}, { additionalProperties: false }))

const developerConnectFetchAction = defineActionContract({
  name: "developer.connectFetch",
  kind: "command",
  description: "Create a short-lived, single-request binary HTTP transport through the selected browser.",
  params: Type.Object({
    url: Identifier,
    method: Identifier,
    headers: Type.Array(Type.Tuple([Type.String(), Type.String()]), { maxItems: 128 }),
    credentials: Type.Optional(stringEnum(["include", "omit", "same-origin"] as const)),
    redirect: Type.Optional(stringEnum(["follow", "manual", "error"] as const)),
  }, { additionalProperties: false }),
  result: Type.Object({ url: Type.String(), token: Type.String() }, { additionalProperties: false }),
})

const browserOpenLoginAction = defineActionContract({
  name: "browser.openLogin",
  kind: "command",
  description: "Open a website login tab in the selected browser profile.",
  params: Type.Object({ url: Identifier }, { additionalProperties: false }),
  result: Type.Object({}, { additionalProperties: false }),
})

const browserReadPageAction = defineActionContract({
  name: "browser.readPage",
  kind: "command",
  description: "Read bounded DOM selections from an already open page in the selected browser. Does not navigate or execute supplied code.",
  params: Type.Object({
    url: Identifier,
    selectors: Type.Array(Type.Object({
      select: Type.String({ minLength: 1, maxLength: 1024 }),
      attr: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
      content: Type.Optional(stringEnum(["text", "html"] as const)),
      all: Type.Optional(Type.Boolean()),
    }, { additionalProperties: false }), { minItems: 1, maxItems: 32 }),
  }, { additionalProperties: false }),
  result: Type.Object({ url: Type.String(), title: Type.String(), values: Type.Array(Type.Array(Type.String())), truncated: Type.Boolean() }, { additionalProperties: false }),
})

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

const DeveloperRunFeedResult = Type.Unsafe<RunDeveloperFeedOutput>(Type.Object({
  data: Type.Array(Type.Unknown()),
  execution: Type.Object({
    durationMs: Type.Number(),
    loadedAt: Type.Number(),
    params: RecordValue,
    sourceId: Type.String(),
    feedId: Type.String(),
    feedVersion: Type.Number(),
  }),
  fetches: Type.Optional(Type.Array(Type.Unknown())),
}, { additionalProperties: true }))

const developerRunFeedAction = defineActionContract({
  name: "developer.runFeed",
  kind: "command",
  description: "Run a registered or supplied Feed and inspect its results.",
  params: DeveloperRunFeedParams,
  result: DeveloperRunFeedResult,
})

const feedLoadAction = defineActionContract({
  name: "feed.load",
  kind: "command",
  description: "Load one configured Feed through the daemon Feed runtime.",
  params: Type.Object({
    params: Type.Optional(RecordValue),
    requestId: Type.Optional(Identifier),
    feedId: Identifier,
  }, { additionalProperties: false }),
  result: FeedLoadResponseResult,
})

const feedCancelAction = defineActionContract({
  name: "feed.cancel",
  kind: "command",
  description: "Cancel an active daemon Feed load.",
  params: Type.Object({ requestId: Identifier }, { additionalProperties: false }),
  result: EmptyObject,
})

const daemonGetStatusAction = defineActionContract({
  name: "daemon.getStatus",
  kind: "query",
  description: "Get the local NewsNext daemon connection status.",
  params: EmptyObject,
  result: DaemonStatusResult,
})

const daemonGetInsightsAction = defineActionContract({
  name: "daemon.getInsights",
  kind: "query",
  description: "List the renderable Insight definitions the daemon last published, including their entry URLs.",
  params: EmptyObject,
  result: Type.Array(insightCatalogEntrySchema),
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
  description: "Refresh a LiveCard and return its current definition and latest snapshot; unavailable definitions retain readable cached content.",
  params: Type.Object({ cardId: Identifier }, { additionalProperties: false }),
  result: LiveCardReadResultSchema,
})

const liveCardReadSnapshotAction = defineActionContract({
  name: "liveCard.readSnapshot",
  kind: "query",
  description: "Read cached LiveCard presentation without executing its Source. Definition is omitted while unresolved and null when unavailable.",
  params: Type.Object({ cardId: Identifier }, { additionalProperties: false }),
  result: LiveCardReadResultSchema,
})

const liveCardReadSummariesAction = defineActionContract({
  name: "liveCard.readSummaries",
  kind: "query",
  description: "Read presentation summaries for configured LiveCards without loading their Feeds or returning items.",
  params: Type.Object({ cardIds: Type.Array(Identifier, { uniqueItems: true }) }, { additionalProperties: false }),
  result: Type.Unsafe<LiveCardSummary[]>(Type.Array(Type.Object({
    cardId: Identifier,
    checkedAt: Type.Number(),
    loadedAt: Type.Union([Type.Number(), Type.Null()]),
    definitionAvailable: Type.Boolean(),
    feed: Type.Union([Type.Object({}, { additionalProperties: true }), Type.Null()]),
    metadata: Type.Optional(Type.Object({}, { additionalProperties: true })),
  }, { additionalProperties: false }))),
})

export const daemonActionContracts = [
  developerConnectFetchAction,
  browserOpenLoginAction,
  browserReadPageAction,
  developerRunFeedAction,
  feedLoadAction,
  feedCancelAction,
  daemonGetStatusAction,
  daemonGetInsightsAction,
  daemonGetLogsAction,
  daemonSetLogLevelAction,
  liveCardLoadAction,
  liveCardReadSnapshotAction,
  liveCardReadSummariesAction,
] as const
