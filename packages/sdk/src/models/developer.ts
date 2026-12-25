import type { FeedLoaderResult, FeedNetworkTransport } from "./feed.js"

export interface FeedFetchResult {
  transport: FeedNetworkTransport
  browserConnectionId?: string
  stage: "connection" | "queue" | "request" | "body" | "complete" | "closed" | "error"
  queueMs?: number
  durationMs: number
  headersMs?: number
  bytes: number
  complete: boolean
  error?: { code: string, message: string }
  request: { method: string, url: string }
  response?: { status: number, url: string, headers: [string, string][] }
}

interface RunDeveloperFeedOptions {
  debug: boolean
  params?: Record<string, unknown>
  feedId: string
}

export type RunDeveloperFeedInput = RunDeveloperFeedOptions & (
  | {
    source?: never
    sourceId?: never
    useSourceSecrets?: never
  }
  | {
    source: unknown
    sourceId: string
    useSourceSecrets?: boolean
  }
)

export interface RunDeveloperFeedOutput extends Omit<FeedLoaderResult, "items"> {
  data: FeedLoaderResult["items"]
  execution: {
    durationMs: number
    loadedAt: number
    params: Record<string, unknown>
    sourceId: string
    feedId: string
    feedVersion: number
  }
  fetches?: FeedFetchResult[]
}

/** Expanded authoring configuration; origin keys and omissions use JSON Pointer paths. */
export interface FeedInspection {
  feedId: string
  config: Record<string, unknown>
  origins: Record<string, string>
  omitted: string[]
}

export type InspectDeveloperFeedInput = { feedId: string } & (
  | { sourceId?: never, source?: never }
  | { sourceId: string, source: unknown }
)
