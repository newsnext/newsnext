import type { FeedLoaderOutput } from "../models/feed"
import type { HtmlLoaderOptions, JsonLoaderOptions } from "./definition"
import type { FeedLoaderContext } from "./types"
import { feedLoaderRuntime } from "./loader-runtime"

/** Load JSON with the current Source execution's transport, params and capabilities. */
export async function loadJson(options: JsonLoaderOptions, context: FeedLoaderContext): Promise<FeedLoaderOutput> {
  return feedLoaderRuntime(context).loadJson(options)
}

/** Load HTML with the current Source execution's transport, params and capabilities. */
export async function loadHtml(options: HtmlLoaderOptions, context: FeedLoaderContext): Promise<FeedLoaderOutput> {
  return feedLoaderRuntime(context).loadHtml(options)
}

/** Load RSS/Atom/JSON Feed through the current Source execution and Go parser. */
export async function loadRss(url: string, context: FeedLoaderContext): Promise<FeedLoaderOutput> {
  return feedLoaderRuntime(context).loadRss(url)
}
