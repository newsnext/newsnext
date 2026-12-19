import type { KyInstance } from "ky"
import type { FeedLoaderOutput, FeedParamSchemaMap, FeedSecrets, InferFeedParams } from "../models/index.js"

export interface FeedLoaderContext {
  /** Resolve a completed root-relative URL using this Source; returned results stay literal. */
  resolveUrl: (url: string) => string
  /**
   * Ky client using the selected browser's fetch implementation and execution signal.
   * Browser and native fetch share declared network capabilities and the daemon's hostname queue.
   * Requests must match a declared network rule. Use resolveUrl for root-relative paths.
   */
  fetch: KyInstance
  /** Execute an allowed local command directly on the daemon host. */
  exec: (command: string, args?: readonly string[]) => Promise<{ stdout: string, stderr: string, exitCode: number }>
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

/** Widget loaders share the Feed callback signature and can also query local data. */
export interface WidgetLoaderContext extends FeedLoaderContext {
  client: import("../index").NewsNextClient
  queries: Record<string, import("../client/types").JsonValue>
  widgetId: string
  event: { name: "visible" | "manual" | "schedule" | "data_changed" }
}
