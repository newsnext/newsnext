import type { CallOptions, ScriptExec } from "./client/types.js"
import type { FetchInstance } from "./fetch.js"
import { NewsNextClient as BaseClient } from "./client/index.js"
import { transport } from "./client/transports/host.js"

export type * from "./client/actions.js"
export { NewsNextError } from "./client/protocol.js"
export type * from "./client/types.js"
export { createFetch } from "./fetch.js"

/** Client for the execution-local NewsNext host. */
export class NewsNextClient extends BaseClient {
  constructor(options: CallOptions = {}) {
    super(options, transport)
  }
}

/** Script Actions receive data from their caller and have no NewsNext client. */
export interface ActionContext {
  fetch: FetchInstance
  exec: ScriptExec
  signal: AbortSignal
}

export function createClient(options: CallOptions = {}): NewsNextClient {
  return new NewsNextClient(options)
}

export const client = createClient()
