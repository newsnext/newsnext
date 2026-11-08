import type { SdkTransport } from "./client/index.js"
import type { CallOptions } from "./client/types.js"
import { NewsNextClient } from "./client/index.js"

export type { SdkTransport } from "./client/index.js"
export { NewsNextClient } from "./client/index.js"
export { NewsNextError, prepareRequest } from "./client/protocol.js"
export type * from "./client/types.js"
export { createFetch } from "./fetch.js"

/** Creates a client using the host's transport without starting a CLI process. */
export function createClientWithTransport(transport: SdkTransport, options: CallOptions = {}, fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>): NewsNextClient {
  return new NewsNextClient(options, transport, fetch)
}
