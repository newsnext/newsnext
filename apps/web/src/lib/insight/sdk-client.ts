import { createClientWithTransport, prepareRequest } from "@newsnext/sdk/runtime"
import { daemonInsight } from "../daemon"

export function createDaemonClient(): ReturnType<typeof createClientWithTransport> {
  return createClientWithTransport(async function* (request, options) {
    const preparedRequest = prepareRequest(request, options.timeoutMs)
    yield* await daemonInsight(preparedRequest.payload, options.signal)
  })
}
