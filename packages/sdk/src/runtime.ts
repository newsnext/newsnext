import type { SdkTransport } from "./client/index.js"
import type { CallOptions } from "./client/types.js"
import { NewsNextClient } from "./client/index.js"

export { NewsNextClient } from "./client/index.js"
export type { CallOptions, WidgetDataResult } from "./client/types.js"

/** Creates an internal client for an application-owned transport. */
export function createClientWithTransport(transport: SdkTransport, options: CallOptions = {}): NewsNextClient {
  return new NewsNextClient(options, transport)
}
