import type { FeedLoaderResult } from "./feed.js"

export interface FetchResponse {
  status: number
  statusText: string
  headers: [string, string][]
  /** Base64-encoded response bytes. */
  body: string
  url: string
}
export interface FeedFetchResult {
  durationMs: number
  request: {
    method: string
    url: string
  }
  response: FetchResponse & {
    url: string
  }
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

export interface FetchRequest {
  /** Base64-encoded request bytes. */
  body?: string
  headers: [string, string][]
  method: string
  url: string
  redirect?: "follow" | "manual" | "error"
  credentials?: "include" | "omit" | "same-origin"
}

export interface ConnectedFetchInput extends FetchRequest {
  timeoutMs: number
}
