import { createClientWithTransport, prepareRequest } from "@newsnext/sdk/runtime"
import { daemonWidget } from "../daemon"

export function createDaemonClient(): ReturnType<typeof createClientWithTransport> {
  return createClientWithTransport(async function* (request, options) {
    const preparedRequest = prepareRequest(request, options.timeoutMs)
    yield* await daemonWidget(preparedRequest.payload, options.signal)
  })
}
