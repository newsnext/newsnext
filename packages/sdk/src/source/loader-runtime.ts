import type { FeedLoaderOutput } from "../models/feed"
import type { HtmlLoaderOptions, JsonLoaderOptions } from "./definition"
import type { FeedLoaderContext } from "./types"

/** Private adapter supplied by the Source executor; never attached to authored contexts. */
export interface FeedLoaderRuntime {
  loadJson: (options: JsonLoaderOptions) => Promise<FeedLoaderOutput>
  loadHtml: (options: HtmlLoaderOptions) => Promise<FeedLoaderOutput>
  loadRss: (url: string) => Promise<FeedLoaderOutput>
}

const runtimes = new WeakMap<FeedLoaderContext, FeedLoaderRuntime>()

export function feedLoaderRuntime(context: FeedLoaderContext): FeedLoaderRuntime {
  const runtime = runtimes.get(context)
  if (!runtime) throw new Error("Structured loaders require an active Source execution context")
  return runtime
}

export async function withFeedLoaderRuntime<T>(context: FeedLoaderContext, runtime: FeedLoaderRuntime, execute: () => Promise<T>): Promise<T> {
  runtimes.set(context, runtime)
  try {
    return await execute()
  } finally {
    runtimes.delete(context)
  }
}
