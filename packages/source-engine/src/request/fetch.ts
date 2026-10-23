import type { FeedFetch } from "@newsnext/sdk/source"
import type { Input, Options } from "ky"

import {
  FEED_REQUEST_RETRY_COUNT,
  FEED_REQUEST_TIMEOUT_MS,
} from "@newsnext/shared/constants"
import ky from "ky"
import { scheduleHostRequest } from "./queue"

function getRequestHostname(input: Input): string | undefined {
  try {
    const url = new URL(input instanceof Request ? input.url : input)
    return ["http:", "https:"].includes(url.protocol)
      ? url.hostname.toLowerCase()
      : undefined
  } catch {
    return undefined
  }
}

function queuedFetch(input: Input, init?: RequestInit): Promise<Response> {
  const hostname = getRequestHostname(input)
  const execute = () => globalThis.fetch(input, init)
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  return hostname
    ? scheduleHostRequest(hostname, execute, signal)
    : execute()
}

const baseFeedFetch: FeedFetch = ky.create({
  // WHY: Include session cookies when the daemon delegates to browser fetch; anonymous calls can use credentials "omit".
  credentials: "include",
  fetch: queuedFetch,
  timeout: FEED_REQUEST_TIMEOUT_MS,
  retry: {
    afterStatusCodes: [429, 503],
    backoffLimit: FEED_REQUEST_TIMEOUT_MS,
    jitter: true,
    limit: FEED_REQUEST_RETRY_COUNT,
    maxRetryAfter: FEED_REQUEST_TIMEOUT_MS,
    methods: ["get"],
    statusCodes: [429, 500, 502, 503, 504],
  },
})

export function createFeedFetch(
  signal?: AbortSignal,
  validateUrl?: (url: string) => void,
): FeedFetch {
  if (!signal && !validateUrl) return baseFeedFetch

  const options: Options = {}
  if (signal) options.signal = signal
  if (validateUrl) {
    options.hooks = {
      beforeRequest: [({ request }) => validateUrl(request.url)],
    }
  }
  return baseFeedFetch.extend(options)
}
