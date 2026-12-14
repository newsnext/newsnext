import type { CallOptions } from "./client/types.js"
import { NewsNextClient as BaseClient } from "./client/index.js"
import { browserFetch } from "./client/transports/host-fetch.js"
import { transport } from "./client/transports/host.js"

export type * from "./client/actions.js"
export { NewsNextError } from "./client/protocol.js"
export type * from "./client/types.js"
export { createFetch } from "./fetch.js"

/** Client for the execution-local NewsNext host. */
export class NewsNextClient extends BaseClient {
  constructor(options: CallOptions = {}) {
    super(options, transport, browserFetch)
  }
}

export function createClient(options: CallOptions = {}): NewsNextClient {
  return new NewsNextClient(options)
}

export const client = createClient()
