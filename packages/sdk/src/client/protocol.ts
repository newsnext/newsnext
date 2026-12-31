import type { FeedFetchResult } from "../models/feed.js"
import type { HistoryTime } from "./types.js"

const DEFAULT_TIMEOUT_MS = 60_000
const MAX_REQUEST_BYTES = 8 * 1024 * 1024

/** Shared request envelope and limits for embedded and Widget transports. */
export function prepareRequest(request: object, timeoutMs = DEFAULT_TIMEOUT_MS): {
  payload: { version: number, timeoutMs: number }
  serialized: string
} {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000) {
    throw new RangeError("timeoutMs must be an integer between 1 and 600000")
  }
  const payload = { ...request, version: 1, timeoutMs }
  const serialized = JSON.stringify(payload)
  // Each UTF-16 code unit takes at most three UTF-8 bytes. Only encode
  // requests whose actual size could fall on either side of the limit.
  if (serialized.length > MAX_REQUEST_BYTES || (serialized.length * 3 > MAX_REQUEST_BYTES && new TextEncoder().encode(serialized).byteLength > MAX_REQUEST_BYTES)) {
    throw new RangeError("SDK request exceeds 8 MiB")
  }
  return { payload, serialized }
}

export class NewsNextError extends Error {
  readonly code: string
  readonly loginUrl?: string
  readonly diagnostics?: FeedFetchResult[]
  constructor(code: string, message: string, details: { loginUrl?: string, diagnostics?: FeedFetchResult[] } = {}) {
    super(message)
    this.name = "NewsNextError"
    this.code = code
    this.loginUrl = details.loginUrl
    this.diagnostics = details.diagnostics
  }
}

export async function singleResponse<T>(responses: AsyncIterable<unknown>): Promise<T> {
  let result: unknown
  let count = 0
  for await (const value of responses) {
    result = value
    count++
  }
  if (count !== 1) throw new NewsNextError("SDK_PROTOCOL_ERROR", `Expected one response, received ${count}`)
  return result as T
}

type Frame = { type: "data", data: unknown } | { type: "end" } | { type: "error", error: { code: string, message: string, loginUrl?: string, diagnostics?: FeedFetchResult[] } }

export function parseFrameValue(value: unknown): Frame {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1 || !("type" in value)) {
    throw new NewsNextError("SDK_PROTOCOL_ERROR", "Invalid or unsupported SDK protocol frame")
  }
  if (value.type === "end") return { type: "end" }
  if (value.type === "data" && "data" in value) return { type: "data", data: value.data }
  if (value.type === "error" && "error" in value && value.error && typeof value.error === "object"
    && "code" in value.error && typeof value.error.code === "string"
    && "message" in value.error && typeof value.error.message === "string"
    && (!("loginUrl" in value.error) || typeof value.error.loginUrl === "string")) {
    return { type: "error", error: { code: value.error.code, message: value.error.message, ...("loginUrl" in value.error ? { loginUrl: value.error.loginUrl as string } : {}), ...("diagnostics" in value.error && Array.isArray(value.error.diagnostics) ? { diagnostics: value.error.diagnostics as FeedFetchResult[] } : {}) } }
  }
  throw new NewsNextError("SDK_PROTOCOL_ERROR", "Invalid SDK protocol frame")
}

/** Date-only strings mean midnight UTC; datetime strings must include an explicit zone. */
export function historyTime(value: HistoryTime, field = "time"): number {
  if (value === undefined) throw new NewsNextError("INVALID_PARAMS", `Missing ${field}.`)
  if (typeof value === "string" && !/^\d+$/.test(value)
    && !/^\d{4}-\d{2}-\d{2}$/.test(value)
    && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new NewsNextError("INVALID_PARAMS", `${field} must be Unix milliseconds, YYYY-MM-DD, or RFC 3339 with a timezone`)
  }
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const date = value.slice(0, 10)
    const midnight = new Date(`${date}T00:00:00Z`)
    if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) {
      throw new NewsNextError("INVALID_PARAMS", `Invalid calendar date for ${field}`)
    }
  }
  const timestamp = value instanceof Date ? value.getTime() : typeof value === "number" || /^\d+$/.test(value) ? Number(value) : Date.parse(value)
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new NewsNextError("INVALID_PARAMS", `${field} must be a nonnegative safe integer timestamp`)
  return timestamp
}

export function timeRange(from?: HistoryTime, to?: HistoryTime): { from?: number, to?: number } {
  return {
    from: from === undefined ? undefined : historyTime(from, "from"),
    to: to === undefined ? undefined : historyTime(to, "to"),
  }
}
