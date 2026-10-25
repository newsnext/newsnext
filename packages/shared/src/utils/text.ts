import type { FeedTitle } from "../typings/text"

/** Derive readable text at text-only boundaries; keep title segments intact in data. */
export function feedText(value: FeedTitle | string | undefined): string {
  const parts = typeof value === "string" ? [value] : value ?? []
  return parts.map(part => (typeof part === "string" ? part : part.name).trim()).filter(Boolean).join(" · ")
}
