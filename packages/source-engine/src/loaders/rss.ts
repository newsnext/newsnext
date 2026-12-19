import type { FeedLoaderOutput } from "@newsnext/sdk/models"
import type { LoaderContext } from "../types"
import { completeLoaderInformation, completeLoaderItem } from "./shared"

const maxRssBytes = 16 << 20

/** Bound the decoded body even when Content-Length is missing or describes compressed bytes. */
export async function readRssBytes(response: Response): Promise<Uint8Array> {
  if (!response.body || response.status === 204 || response.status === 205) {
    await response.body?.cancel()
    throw new Error("Cannot fetch RSS data")
  }
  const reader = response.body.getReader()
  let data = new Uint8Array(0)
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return data.subarray(0, size)
      const end = size + value.byteLength
      if (end > maxRssBytes) {
        await reader.cancel()
        throw new Error("RSS feed exceeds 16 MiB")
      }
      if (end > data.length) {
        const next = new Uint8Array(Math.min(maxRssBytes, Math.max(end, data.length * 2)))
        next.set(data)
        data = next
      }
      data.set(value, size)
      size = end
    }
  } finally {
    reader.releaseLock()
  }
}

/** RSS parsing produces declared URL fields just like JSON/HTML extraction. */
export function extractRss(result: FeedLoaderOutput, context: LoaderContext): FeedLoaderOutput {
  if (!result.items.length) throw new Error("Cannot fetch RSS data")
  return {
    ...result,
    metadata: completeLoaderInformation(result.metadata, context.resolveField),
    items: result.items.map(item => completeLoaderItem(item, context.resolveField)),
  }
}
