import type { KyInstance } from "ky"
import type { FeedLoaderOutput, FeedLoaderResult, FeedParamSchemaMap, FeedSecrets, InferFeedParams } from "../models/index.js"

export type FeedFetch = KyInstance

export interface FeedLoaderContext {
  /**
   * Browser-backed ky client with the execution signal, request queue, and capability checks.
   * Local JavaScript callbacks may use `fetch.extend({ fetch: globalThis.fetch })`
   * for host-side networking while retaining ky's execution signal, retries, and timeout.
   * Native requests do not use browser cookies, request rules, or network permission checks.
   * Direct global fetch is also supported locally; pass `signal` explicitly.
   */
  fetch: FeedFetch
  secrets?: FeedSecrets
  signal: AbortSignal
  updateSecrets?: (secrets: FeedSecrets) => Promise<void>
}

export type FeedLoaderDefinition<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> = (
  params: InferFeedParams<TParams>,
  context: FeedLoaderContext,
) => Promise<FeedLoaderOutput>

export type FeedLoader<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> = (
  params: InferFeedParams<TParams>,
  context: FeedLoaderContext,
) => Promise<FeedLoaderResult>
