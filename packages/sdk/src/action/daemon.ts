import type { ConnectedFetchInput, DaemonStatus, FeedLoadResponse, FetchResponse, LiveCardReadResult, LiveCardSummary, RunDeveloperFeedInput, RunDeveloperFeedOutput } from "../models/index.js"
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
  definition: Type.Union([Type.Object({}, { additionalProperties: true }), Type.Null()]),
  snapshot: Type.Union([FeedLoadResponseResult, Type.Null()]),
  checkedAt: Type.Number(),
}, { additionalProperties: false }))

const DaemonStatusResult = Type.Unsafe<DaemonStatus>(Type.Object({
  ready: Type.Boolean(),
  daemonVersion: Type.Optional(Type.String()),
  capabilities: Type.Array(Type.String()),
  state: stringEnum(["connected", "serviceNotRunning"] as const),
  insightServerOrigin: Type.Optional(Type.String()),
}, { additionalProperties: false }))

const FetchParams = Type.Unsafe<ConnectedFetchInput>(Type.Object({
  body: Type.Optional(Type.String()),
  headers: Type.Array(Type.Tuple([Type.String(), Type.String()])),
  method: Identifier,
  timeoutMs: Type.Number({ exclusiveMinimum: 0 }),
  url: Identifier,
  searchParams: Type.Optional(Type.Union([
    Type.Record(Type.String(), Type.Union([
      Type.String(),
      Type.Number(),
      Type.Boolean(),
    ])),
    Type.Array(Type.Tuple([Type.String(), Type.String()])),
  ])),
  json: Type.Optional(Type.Unknown()),
  retry: Type.Optional(Type.Integer({ minimum: 0, maximum: 10 })),
  throwHttpErrors: Type.Optional(Type.Boolean()),
  redirect: Type.Optional(stringEnum(["follow", "manual", "error"] as const)),
  credentials: Type.Optional(stringEnum(["include", "omit", "same-origin"] as const)),
}, { additionalProperties: false }))

const developerFetchAction = defineActionContract({
  name: "developer.fetch",
  kind: "command",
  description: "Fetch an HTTP(S) URL through a connected browser session for Feed development.",
  params: FetchParams,
  result: Type.Unsafe<FetchResponse>(Type.Object({
    body: Type.String(),
    headers: Type.Array(Type.Tuple([Type.String(), Type.String()])),
    status: Type.Number(),
    statusText: Type.String(),
    url: Type.String(),
  }, { additionalProperties: false })),
  validate(input) {
    validateFetch(input)
  },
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
  description: "Run a registered or supplied Feed for development and debugging.",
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
  description: "Get the local NewsNext CLI connection status.",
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
  description: "Get recent NewsNext CLI service logs.",
  params: EmptyObject,
  result: Type.Array(logEntrySchema),
})

const daemonSetLogLevelAction = defineActionContract({
  name: "daemon.setLogLevel",
  kind: "mutation",
  description: "Set the NewsNext CLI service log level (off disables logging entirely).",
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
  description: "Read a LiveCard's current definition and compatible last successful snapshot, including when its Source is unavailable.",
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

function validateFetch(input: ConnectedFetchInput): void {
  if (!isFeedFetchUrl(input.url)) {
    throw new Error("Fetch URL must be HTTP(S) without embedded credentials")
  }
  const method = input.method.toUpperCase()
  if (!isFeedFetchMethod(method)) throw new Error("Fetch method is invalid or unsupported")
  for (const [name, value] of input.headers) {
    if (!isHttpToken(name) || /[\r\n]/.test(value)) {
      throw new Error("'headers' contains an invalid HTTP header")
    }
    if (name.toLowerCase() === "cookie") {
      throw new Error("The Cookie header is browser-managed and cannot be overridden")
    }
  }
  if (input.body !== undefined && ["GET", "HEAD"].includes(method)) {
    throw new Error(`${method} requests cannot have a body`)
  }
  if (input.json !== undefined && ["GET", "HEAD"].includes(method)) {
    throw new Error(`${method} requests cannot have a JSON body`)
  }
  if (input.body !== undefined && input.json !== undefined) {
    throw new Error("'body' and 'json' are mutually exclusive")
  }
  if (input.searchParams !== undefined) {
    const entries = Array.isArray(input.searchParams) ? input.searchParams : Object.entries(input.searchParams)
    for (const [name, value] of entries) {
      if (typeof name !== "string" || name.length === 0) {
        throw new Error("'searchParams' contains an invalid parameter name")
      }
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
        throw new TypeError("'searchParams' contains an invalid parameter value")
      }
    }
  }
}

function isFeedFetchUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}

function isFeedFetchMethod(value: string): boolean {
  return isHttpToken(value) && !["CONNECT", "TRACE", "TRACK"].includes(value)
}

function isHttpToken(value: string): boolean {
  return /^[!#$%&'*+.^\w`|~-]+$/.test(value)
}

export const daemonActionContracts = [
  developerFetchAction,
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
