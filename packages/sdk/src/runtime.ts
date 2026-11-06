import type { SdkTransport } from "./client.js"
import type { CallOptions } from "./types.js"
import { NewsNextClient } from "./client.js"

export type { SdkTransport } from "./client.js"
export { createFetch } from "./fetch.js"
export { NewsNextError, prepareRequest } from "./protocol.js"
export type * from "./types.js"

/** Creates a client using the host's transport without starting a CLI process. */
export function createClientWithTransport(transport: SdkTransport, options: CallOptions = {}): NewsNextClient {
  return new NewsNextClient(options, transport)
}
