/**
 * Shared HTTP request policy for Feed loading and `client.fetch`.
 * Both paths use the same per-attempt timeout, retry budget, and per-host
 * request spacing; keep them here so the two runtimes cannot drift apart.
 */
export const FEED_HOST_REQUEST_INTERVAL_MS = 500
export const FEED_REQUEST_RETRY_COUNT = 3
export const FEED_REQUEST_TIMEOUT_MS = 10_000

/** Reuse a successful Feed result for this interval within its browser session. */
export const FEED_REQUEST_PROTECTION_MS = 60_000
