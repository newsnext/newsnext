import type { FeedLoaderOutput } from "@newsnext/sdk/models"
import type { LoaderContext, SourceRuntime } from "../types"
import { completeLoaderInformation, completeLoaderItem } from "./shared"

/** RSS parsing produces declared URL fields just like JSON/HTML extraction. */
export async function loadRss(url: string, context: LoaderContext, runtime: SourceRuntime): Promise<FeedLoaderOutput> {
  const result = await runtime.fetchRss(url, context)
  if (!result?.items.length) throw new Error("Cannot fetch RSS data")
  return {
    ...result,
    metadata: completeLoaderInformation(result.metadata, context.resolveField),
    items: result.items.map(item => completeLoaderItem(item, context.resolveField)),
  }
}
