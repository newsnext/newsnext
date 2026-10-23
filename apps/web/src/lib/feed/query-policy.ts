import { FEED_REQUEST_PROTECTION_MS } from "@newsnext/shared/constants"
// Keep stale 10s beyond protection so revalidation still hits the window.
export const FEED_QUERY_STALE_TIME_MS = FEED_REQUEST_PROTECTION_MS + 10_000
export const FEED_QUERY_REFETCH_INTERVAL_MS = 5 * 60_000
export const FEED_QUERY_OFFSCREEN_RETENTION_MS = 60_000
export const FEED_QUERY_PRELOAD_MARGIN = "200px"
