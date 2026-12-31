import type { ActionsClient } from "../actions/client.js"
import type { widgetLoaderActions } from "../actions/index.js"
import type { NewsNextClient } from "../index.js"
import type { CallOptions, JsonValue, ScriptExec } from "../client/types.js"
import type { FetchInstance } from "../fetch.js"
import type { FeedLoaderOutput, FeedParamSchemaMap, FeedSecrets, InferFeedParams } from "../models/index.js"

export interface FeedLoaderContext {
  /** Resolve a completed root-relative URL using this Source; returned results stay literal. */
  resolveUrl: (url: string) => string
  /**
   * Fetch with the execution signal and Source network policy.
   * Browser and native fetch share declared network capabilities and the daemon's hostname queue.
   * Requests must match a declared network rule. Use resolveUrl for root-relative paths.
   */
  fetch: FetchInstance
  /** Execute an allowed local command directly on the daemon host. */
  exec: ScriptExec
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

type WidgetBackendClient = ActionsClient<typeof widgetLoaderActions, CallOptions>
  & Pick<NewsNextClient, "help" | "cache" | "plugins" | "history">

/** Widget loaders share the Feed callback signature and can also query local data. */
export interface WidgetLoaderContext extends FeedLoaderContext {
  client: WidgetBackendClient
  queries: Record<string, JsonValue>
  widgetId: string
  event: { name: "visible" | "manual" | "schedule" | "data_changed" }
}

export interface WidgetActionContext extends FeedLoaderContext {
  client: WidgetBackendClient
  widgetId: string
  liveWidgetId: string
  params: Record<string, JsonValue>
  storage: {
    get: (key: string) => Promise<JsonValue>
    set: (key: string, value: JsonValue) => Promise<void>
    delete: (key: string) => Promise<void>
  }
}
