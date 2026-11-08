import type { CallOptions } from "@newsnext/sdk/runtime"
import { NewsNextClient as BaseClient } from "@newsnext/sdk/runtime"
import { browserFetch, transport } from "./host-bridge"

export * from "@newsnext/sdk/runtime"
export class NewsNextClient extends BaseClient {
  constructor(options: CallOptions = {}) {
    super(options, transport, browserFetch)
  }
}
export function createClient(options: CallOptions = {}) {
  return new NewsNextClient(options)
}
