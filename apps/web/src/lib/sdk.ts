import { createClientWithTransport, prepareRequest } from "@newsnext/sdk/runtime"
import { daemonFetch } from "./daemon"

export function createDaemonClient(): ReturnType<typeof createClientWithTransport> {
  return createClientWithTransport(async function* (request, options) {
    const { serialized } = prepareRequest(request, options.timeoutMs)
    const response = await daemonFetch("/api/widget", { method: "POST", headers: { "Content-Type": "application/json" }, body: serialized, signal: options.signal })
    const frame = await response.json() as { result: unknown[], error?: { message: string, code?: string } }
    if (!response.ok || frame.error) throw Object.assign(new Error(frame.error?.message ?? "SDK request failed"), { code: frame.error?.code })
    yield* frame.result
  })
}
