import type { EmbeddedJsonOptions } from "@newsnext/sdk/models"
import type { SourceRuntime } from "../types"

/** Parse one JSON document from HTML. Missing elements and invalid JSON fail explicitly. */
export function parseEmbeddedJson(html: string, options: EmbeddedJsonOptions, extractHtml: SourceRuntime["extractHtml"]): unknown {
  if (!options.select.trim()) throw new Error("Embedded JSON requires a CSS selector")
  const { items } = extractHtml(html, {
    items: options.select,
    limit: 1,
    // Empty attribute names never match; still distinguish a missing element.
    fields: options.attr === "" ? {} : { json: { rawText: true, attr: options.attr } },
  })
  const element = items[0]
  if (!element) throw new Error(`Embedded JSON element not found: ${options.select}`)
  const text = element.json
  if (typeof text !== "string" || !text.trim()) throw new Error(`Embedded JSON content is empty: ${options.select}`)
  try {
    return JSON.parse(text) as unknown
  } catch (cause) {
    throw new Error(`Invalid embedded JSON: ${options.select}`, { cause })
  }
}
