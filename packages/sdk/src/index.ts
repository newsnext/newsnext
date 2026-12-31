import type { CallOptions } from "./client/types.js"
import { NewsNextClient as BaseClient } from "./client/index.js"
import { transport, widgetLoader } from "./client/transports/host.js"

export { defineAction, definePlugin } from "./plugin.js"
export type * from "./plugin.js"
export type { ActionInput, ActionName, ActionResult } from "./actions/index.js"
export { NewsNextError } from "./client/protocol.js"
export type * from "./client/types.js"
export { createFetch } from "./fetch.js"

/** Extend this interface with the typed namespaces of installed Plugins. */
export interface PluginActions {}

/** Client for the execution-local NewsNext host. */
export class NewsNextClient extends BaseClient {
  declare readonly plugins: BaseClient["plugins"] & PluginActions

  constructor(options: CallOptions = {}) {
    super(options, transport, widgetLoader ? "loader" : "trusted")
  }
}

export function createClient(options: CallOptions = {}): NewsNextClient {
  return new NewsNextClient(options)
}

export const client = createClient()
