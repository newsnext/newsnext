import type { ClientOptions } from "./client/types.js"
import { NewsNextClient as BaseClient } from "./client/index.js"
import { createHttpFetch } from "./client/transports/http-fetch.js"
import { stream } from "./client/transports/process.js"

export type * from "./client/actions.js"
export { NewsNextError } from "./client/protocol.js"
export type * from "./client/types.js"
export { createFetch } from "./fetch.js"

export class NewsNextClient extends BaseClient {
  constructor(options: ClientOptions = {}) {
    const transport = (request: object, callOptions: import("./client/types.js").CallOptions) => stream(options, request, callOptions)
    super(options, transport, createHttpFetch(transport))
  }
}

export function createClient(options: ClientOptions = {}): NewsNextClient {
  return new NewsNextClient(options)
}

export { createClientWithTransport } from "./runtime.js"
