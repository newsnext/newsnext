import type { HistoryRequest } from "./database/history.ts"
import type { CallOptions } from "./rpc.ts"
import { AppError } from "./errors.ts"
import { createId } from "./identity.ts"

export type SdkCall = (method: string, params: unknown, options: CallOptions) => Promise<unknown>

export async function* sdkStream(request: Record<string, unknown>, options: { call: SdkCall, signal?: AbortSignal }): AsyncGenerator<unknown> {
  if (request.version !== 1) throw new Error("Unsupported SDK protocol version")
  const timeoutMs = request.timeoutMs === undefined ? 60000 : Number(request.timeoutMs)
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000) throw new Error("Invalid SDK timeoutMs")
  const call = (method: string, params: unknown) => options.call(method, params, { timeoutMs, signal: options.signal })
  if (request.method === "history.export") {
    let cursor: number | undefined
    let to = request.to as number | undefined
    while (true) {
      const page = await call("history.query", { type: "observations", datasetId: request.datasetId, from: request.from, to, cursor, limit: 250 }) as { completeness: { complete: boolean }, dataset?: { lastObservedAt: number }, observations: { observedAt: number }[], hasMore: boolean, nextCursor?: number }
      if (!page.completeness.complete) throw new Error("History is incomplete")
      if (!page.dataset) throw Object.assign(new Error("History dataset not found"), { code: "DATASET_NOT_FOUND" })
      to = Math.min(to ?? page.dataset.lastObservedAt, page.dataset.lastObservedAt)
      for (const summary of page.observations) {
        const result = await call("history.query", { type: "get", datasetId: request.datasetId, observedAt: summary.observedAt }) as { completeness: { complete: boolean }, observation?: unknown }
        if (!result.completeness.complete || !result.observation) throw new Error("History changed during export")
        yield result.observation
      }
      if (!page.hasMore) return
      if (page.nextCursor === undefined || page.nextCursor <= (cursor ?? -1)) throw new Error("History cursor did not advance")
      cursor = page.nextCursor
    }
  }
  if (request.method === "history.query") {
    const query = request.query as HistoryRequest
    if ("limit" in query && query.limit !== undefined && (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 250)) throw new Error("limit must be between 1 and 250")
    if (query.type === "observations" && query.from !== undefined && query.to !== undefined && query.from > query.to) throw new Error("from must not exceed to")
    if (query.type === "compare" && query.before > query.after) throw new Error("before must not exceed after")
    yield await call("history.query", query)
    return
  }
  const { method, version: _version, timeoutMs: _timeout, ...params } = request
  if (method === "actions.list" || method === "actions.execute") {
    const request = method === "actions.list" ? { type: "action.list", id: createId() } : { type: "action.execute", id: createId(), name: params.name, input: params.input ?? {} }
    const result = await call("actions.execute", { workerId: params.workerId, request, timeoutMs }) as { result: { ok: boolean, data?: unknown, error?: { code?: string, message: string } } }
    if (!result.result.ok) throw new AppError(result.result.error?.code ?? "ACTION_EXECUTION_FAILED", result.result.error?.message ?? "Action failed")
    yield result.result.data ?? null
    return
  }
  if (method === "plugins.execute" || method === "localActions.execute") {
    yield await call(method, { ...params, timeoutMs })
    return
  }
  if (method === "liveWidgets.data" || method === "liveWidgets.readSnapshot") {
    yield await call(method === "liveWidgets.data" ? "insights.data" : "insights.readSnapshot", params)
    return
  }
  yield await call(String(method), params)
}
