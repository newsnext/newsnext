import type { FeedLoaderOutput } from "../models/feed"
import { processingHost } from "./processing"

/** Convert HTML to Markdown; an explicit base URL resolves links and images. */
export function htmlToMarkdown(html: string, baseUrl?: string): string {
  return processingHost().htmlToMarkdown(html, baseUrl)
}

/** Parse RSS, Atom or JSON Feed data without fetching or rewriting its URLs. Throws on invalid input. */
export function parseRss(data: string | Uint8Array): FeedLoaderOutput {
  return processingHost().parseRss(data)
}
