import type { FeedText, FeedTextPart } from "../typings/text"

export function feedTextParts(value: FeedText | undefined): FeedTextPart[] {
  const parts = typeof value === "string" ? [value] : value ?? []
  return parts.flatMap((part) => {
    const entry = typeof part === "string" ? { text: part } : part
    const text = entry.text.trim()
    return text ? [{ ...entry, text }] : []
  })
}

export function feedText(value: FeedText | undefined): string {
  return feedTextParts(value).map(part => part.text).join(" · ")
}
