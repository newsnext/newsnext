import type { KyInstance } from "ky"
import type { FeedLoaderOutput, FeedLoaderResult, FeedParamSchemaMap, FeedSecrets, InferFeedParams } from "../models/index.js"

export type FeedFetch = KyInstance

export interface FeedLoaderContext {
  /** Resolve a completed root-relative URL using this Source; returned results stay literal. */
  resolveUrl: (url: string) => string
  /**
   * Ky client using the selected browser's fetch implementation and execution signal.
   * Browser and native fetch share declared network capabilities and the daemon's hostname queue.
   * Local JavaScript callbacks may use `fetch.extend({ fetch: globalThis.fetch })`
   * for host-side networking while retaining ky's execution signal, retries, and timeout.
   * Native requests do not use browser cookies or extension request rules.
   * Direct global fetch is also supported locally; pass `signal` explicitly.
   */
  fetch: FeedFetch
  /**
   * Mutable credentials for this execution. Assign properties to refresh values;
   * delete a property or assign undefined to clear its browser-session override.
   * Declared, cacheable changes return to the same browser when the loader settles.
   */
  readonly secrets: FeedSecrets
  signal: AbortSignal
}

export type FeedLoaderDefinition<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> = (
  params: InferFeedParams<TParams>,
  context: FeedLoaderContext,
) => Promise<FeedLoaderOutput>

export type FeedLoader<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> = (
  params: InferFeedParams<TParams>,
  context: FeedLoaderContext,
) => Promise<FeedLoaderResult>
