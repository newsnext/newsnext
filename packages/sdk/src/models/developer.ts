import type { FeedLoaderResult } from "./feed.js"

export interface FetchResponse {
  status: number
  statusText: string
  headers: [string, string][]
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

export interface ConnectedFetchInput {
  body?: string
  headers: [string, string][]
  method: string
  timeoutMs: number
  url: string
  searchParams?: Record<string, string | number | boolean> | [string, string][]
  json?: unknown
  retry?: number
  throwHttpErrors?: boolean
  redirect?: "follow" | "manual" | "error"
  credentials?: "include" | "omit" | "same-origin"
}
