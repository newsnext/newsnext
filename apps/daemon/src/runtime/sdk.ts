import type { CallOptions } from "@newsnext/sdk/runtime"
import { NewsNextClient as BaseClient } from "../../../../packages/sdk/src/client"
import { transport } from "./host"

export * from "../../../../packages/sdk/src/runtime"
export class NewsNextClient extends BaseClient {
  constructor(options: CallOptions = {}) {
    super(options, transport)
  }
}
export function createClient(options: CallOptions = {}) {
  return new NewsNextClient(options)
}
