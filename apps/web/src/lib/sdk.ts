import { createClientWithTransport, prepareRequest } from "@newsnext/sdk/runtime"
import { daemonFetch } from "./daemon"

export function createDaemonClient(): ReturnType<typeof createClientWithTransport> {
  return createClientWithTransport(async function* (request, options) {
    const { serialized } = prepareRequest(request, options.timeoutMs)
    yield* await fetchInsightFrames(serialized, options.signal)
  })
}

export async function fetchInsightFrames(body: string, signal?: AbortSignal): Promise<unknown[]> {
  const response = await daemonFetch("/api/insight", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal })
  const frame = await response.json() as { result: unknown[], error?: { message: string, code?: string } }
  if (!response.ok || frame.error) throw Object.assign(new Error(frame.error?.message ?? "SDK request failed"), { code: frame.error?.code })
  return frame.result
}
