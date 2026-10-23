import type { FeedLoaderOutput, FeedLoaderResult } from "@newsnext/sdk/models"
import type { FeedLoader, FeedLoaderContext, SourceConfig } from "@newsnext/sdk/source"

import type { Application } from "./application.ts"
import type { FeedResponseTransport } from "./source/local/index"
import { FeedLoginRequiredError } from "@newsnext/sdk/source"
import { createId } from "./identity.ts"
import { bindLocalSource as bindSourceDefinition, decodeFeedResponse, encodeFeedResponse } from "./source/local/index"

type FunctionCall = { type: "load", functionId: string } | { type: "request", functionId: string, url: string }
interface LocalExecution {
  context: FeedLoaderContext
  execute: () => Promise<FeedLoaderResult>
  started: boolean
  outcome?: {
    result: FeedLoaderResult
  } | {
    error: unknown
  }
  call: (call: FunctionCall) => Promise<unknown>
}
/** Own callback sessions and execution tokens for exactly one application. */
export function createLocalFeedRunner(host: Application) {
  const executions = new Map<string, LocalExecution>()
  const executionSignals = new WeakMap<AbortSignal, LocalExecution>()
  function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value)
  }
  function unwrapResult<T>(value: unknown): T {
    if (!isRecord(value))
      throw new Error("Invalid local Feed reply")
    if (isRecord(value.error)) {
      if (value.error.code === "FEED_LOGIN_REQUIRED" && typeof value.error.loginUrl === "string") {
        throw new FeedLoginRequiredError(value.error.loginUrl)
      }
      throw Object.assign(new Error(String(value.error.message)), { name: value.error.name, code: value.error.code })
    }
    if (!("result" in value))
      throw new Error("Missing local Feed result")
    return value.result as T
  }
  function executionFor(signal?: AbortSignal): LocalExecution {
    const execution = signal && executionSignals.get(signal)
    if (!execution)
      throw new Error("Local Feed execution expired")
    execution.context.signal.throwIfAborted()
    return execution
  }
  /** Only the callback slots cross the host boundary; all Feed compilation stays here. */
  function bindLocalSource(value: unknown): {
    source: SourceConfig
    requiresSession: (feedKey: string) => boolean
  } {
    const sources = new Set<string>()
    let defaultFunctions = false
    const source = bindSourceDefinition(value, (reference, source) => {
      if (source === undefined)
        defaultFunctions = true
      else
        sources.add(source)
      const functionId = reference.$feedFunction
      if (reference.kind === "load") {
        return async (_params: unknown, context: FeedLoaderContext): Promise<FeedLoaderOutput> => await executionFor(context.signal).call({ type: "load", functionId }) as FeedLoaderOutput
      }
      if (reference.kind === "request") {
        return async ({ url, signal }: {
          url: string
          signal?: AbortSignal
        }): Promise<Response> => decodeFeedResponse(await executionFor(signal).call({ type: "request", functionId, url }) as FeedResponseTransport)
      }
      throw new Error("Unsupported Feed callback")
    })
    return { source, requiresSession: feedKey => defaultFunctions || sources.has(feedKey) }
  }
  /** Keep one local module session alive while the daemon runs its usual loader pipeline. */
  function createLocalFeedLoader(feedId: string, revision: string, loader: FeedLoader): FeedLoader {
    return async (params, context) => {
      context.signal.throwIfAborted()
      const [sourceId, feedKey] = feedId.split(":")
      const source = host.catalog.sources.get(sourceId!)
      if (!source?.entry)
        throw new Error("Local Feed module is missing")
      const executionId = createId()
      const controller = new AbortController()
      const bound = { ...context, signal: controller.signal }
      const execution: LocalExecution = {
        context: bound,
        execute: () => loader(params, bound),
        started: false,
        call: async (call) => {
          bound.signal.throwIfAborted()
          return unwrapResult(await host.runtime.callFeed(executionId, "daemon", call))
        },
      }
      executions.set(executionId, execution)
      executionSignals.set(bound.signal, execution)
      let onAbort: () => void = () => { }
      let loadSettled = false
      try {
        const aborted = new Promise<never>((_, reject) => {
          onAbort = () => {
            controller.abort(context.signal.reason)
            reject(context.signal.reason)
          }
          context.signal.addEventListener("abort", onAbort, { once: true })
        })
        await Promise.race([
          host.runtime.execute({ kind: "source", entry: source.entry, revision, hashes: Object.fromEntries(source.hashes), sourceId, feedKey, params, secrets: context.secrets ?? {}, workerId: "daemon", executionId }, 60000, { signal: bound.signal }).finally(() => {
            loadSettled = true
          }),
          aborted,
        ])
        if (!execution.outcome)
          throw new Error("Local Feed pipeline did not complete")
        if ("error" in execution.outcome)
          throw execution.outcome.error
        return execution.outcome.result
      } finally {
        context.signal.removeEventListener("abort", onAbort)
        executions.delete(executionId)
        executionSignals.delete(bound.signal)
        controller.abort()
        if (!loadSettled)
          host.runtime.cancelFeed(executionId, "daemon")
      }
    }
  }
  /** Only active, daemon-created execution tokens can use the bound Feed context. */
  async function executeLocalFeedContext(executionId: string, operation: unknown): Promise<unknown> {
    const execution = executions.get(executionId)
    if (!execution)
      throw new Error("Local Feed execution expired")
    const { context } = execution
    context.signal.throwIfAborted()
    if (!isRecord(operation))
      throw new Error("Invalid local Feed operation")
    if (operation.type === "execute") {
      if (execution.started)
        throw new Error("Local Feed pipeline already started")
      execution.started = true
      try {
        execution.outcome = { result: await execution.execute() }
      } catch (error) {
        execution.outcome = { error }
      }
      // Acknowledge session completion; normalized content never makes a round trip through the host.
      return null
    }
    if (operation.type === "updateSecrets") {
      if (!isRecord(operation.secrets) || !Object.values(operation.secrets).every(value => typeof value === "string")) {
        throw new Error("Invalid local Feed secrets")
      }
      await context.updateSecrets?.(operation.secrets as Record<string, string>)
      return null
    }
    if (operation.type !== "fetch" || typeof operation.url !== "string" || typeof operation.method !== "string"
      || !Array.isArray(operation.headers) || !operation.headers.every(header => Array.isArray(header) && header.length === 2 && header.every(item => typeof item === "string"))
      || (operation.body !== undefined && typeof operation.body !== "string")
      || !["include", "omit", "same-origin"].includes(String(operation.credentials))
      || !["follow", "error", "manual"].includes(String(operation.redirect))) {
      throw new Error("Invalid local Feed fetch")
    }
    const body = typeof operation.body === "string"
      ? Uint8Array.from(atob(operation.body), character => character.charCodeAt(0))
      : undefined
    const response = await context.fetch(operation.url, {
      signal: context.signal,
      method: operation.method,
      headers: operation.headers as [
        string,
        string,
      ][],
      body,
      credentials: operation.credentials as RequestCredentials,
      redirect: operation.redirect as RequestRedirect,
      // Local ky hooks still run next to author code; that client owns its retry/timeout policy.
      retry: 0,
      timeout: false,
      throwHttpErrors: false,
    })
    return encodeFeedResponse(response)
  }

  return { bindLocalSource, createLocalFeedLoader, executeLocalFeedContext }
}
