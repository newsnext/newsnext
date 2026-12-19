/// <reference lib="es2024.string" />

import type { FeedLoaderOutput } from "../models/feed"
import { processingHost } from "./processing"

function text(value: unknown): string {
  return value == null ? "" : String(value)
}

/** Parse a publication date as Unix milliseconds. Invalid dates are absent. */
export function parseDate(value: unknown, options?: { format?: string, timezone?: string }): number | undefined {
  const input = text(value)
  const host = processingHost()
  if (!options?.format && !options?.timezone) return host.dateToMs(input)
  return host.dateToMs(input, options.format ?? "", options.timezone ?? "Asia/Shanghai")
}

/** Parse a relative label as Unix milliseconds. Invalid dates are absent. */
export function parseRelativeDate(date: string, timezone = "UTC", referenceDate?: Date): number | undefined {
  const referenceMs = referenceDate === undefined ? Date.now() : referenceDate.getTime()
  return processingHost().relativeDateToMs(date, timezone, referenceMs)
}

/** Remove markup without normalizing whitespace or decoding entities. */
export function stripHtml(value: unknown): string {
  return processingHost().stripHtml(text(value))
}

const whitespace = /\s+/g
const maxTextBytes = 16 << 20

/** Trim and collapse whitespace without changing markup. */
export function normalizeWhitespace(value: unknown): string {
  const result = text(value).trim().replace(whitespace, " ")
  // A UTF-16 code unit needs at most three UTF-8 bytes.
  if (result.length * 3 > maxTextBytes && Buffer.byteLength(result) > maxTextBytes) {
    throw new Error("Field transform result exceeds 16 MiB")
  }
  // Match the Go string boundary for unpaired surrogates.
  return result.toWellFormed()
}

/** Parse a number or a count with a K/M/B/T or 千/万/亿 suffix. */
export function parseCompactNumber(value: unknown): number | undefined {
  return processingHost().parseCompactNumber(typeof value === "number" ? value : text(value))
}

/** Convert HTML to Markdown; an explicit base URL resolves links and images. */
export function htmlToMarkdown(html: string, baseUrl?: string): string {
  return processingHost().htmlToMarkdown(html, baseUrl)
}

/** Parse RSS, Atom or JSON Feed data without fetching or rewriting its URLs. Throws on invalid input. */
export function parseRss(data: string | Uint8Array): FeedLoaderOutput {
  return processingHost().parseRss(data)
}
