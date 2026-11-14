import type { SourceRuntime } from "../types"
import { withoutEmptyValues } from "../feed/information"

export function prepareFeedLoaderHtml(value: unknown, convert: SourceRuntime["htmlToMarkdown"]): unknown {
  if (!isRecord(value) || !Array.isArray(value.items)) return value
  return { ...value, items: value.items.map(item => prepareCollectedItemHtml(item, convert)) }
}

function prepareCollectedItemHtml(value: unknown, convert: SourceRuntime["htmlToMarkdown"]): unknown {
  if (!isRecord(value) || !isRecord(value.content)) return value
  const content = withoutEmptyValues(value.content)
  const bodies = ["markdown", "text", "html"].filter(key => content[key] !== undefined)
  if (bodies.length > 1) throwInvalidLoaderResult("content must contain only one of markdown, text, or html")
  if (content.html !== undefined && typeof content.html !== "string") throwInvalidLoaderResult("content.html must be a string")
  if (typeof content.html === "string") {
    content.markdown = convert(content.html)
  }
  delete content.html
  return { ...value, content }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function throwInvalidLoaderResult(message: string): never {
  throw new TypeError(`Invalid Feed loader result: ${message}`)
}
