import type { KyInstance, Options } from "ky"
import ky from "ky"

export { browserFetch, rssFetch } from "./client/transports/host-fetch.js"

export { HTTPError, isHTTPError, isTimeoutError, TimeoutError } from "ky"
export type { Options as FetchOptions, KyInstance } from "ky"

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_RETRY_COUNT = 3

const baseFetch = ky.create({
  credentials: "include",
  fetch: (input, init) => globalThis.fetch(input, init),
  timeout: DEFAULT_TIMEOUT_MS,
  retry: {
    afterStatusCodes: [429, 503],
    backoffLimit: DEFAULT_TIMEOUT_MS,
    jitter: true,
    limit: DEFAULT_RETRY_COUNT,
    maxRetryAfter: DEFAULT_TIMEOUT_MS,
    methods: ["get"],
    statusCodes: [429, 500, 502, 503, 504],
  },
})

/** Shared HTTP defaults for SDK requests and Feed loaders. */
export function createFetch(options: Options = {}): KyInstance {
  return baseFetch.extend(options)
}
