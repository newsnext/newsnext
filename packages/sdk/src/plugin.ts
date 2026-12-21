import type { Static, TObject, TSchema } from "typebox"
import type { CallOptions, JsonObject } from "./client/types.js"
import type { FetchInstance } from "./fetch.js"
import type { FeedNetworkRule } from "./models/feed.js"

export interface PluginActionContext {
  fetch: FetchInstance
  signal: AbortSignal
}

export interface PluginActionOptions {
  description?: string
  inputSchema?: JsonObject | TSchema
  outputSchema?: JsonObject | TSchema
}

export type PluginHandler<Input extends object> = ((input: Input, context: PluginActionContext) => unknown) & {
  readonly contract?: PluginActionOptions
}

type ClientMethod<Handler extends PluginHandler<never>> = (
  ...args: Parameters<Handler> extends [] ? [input?: Record<string, never>, options?: CallOptions]
    : [input: Parameters<Handler>[0], options?: CallOptions]
) => Promise<Awaited<ReturnType<Handler>>>

/** Derive client methods from the same object passed to registerActions. */
export type PluginMethods<Actions extends Record<string, PluginHandler<never>>> = {
  [Key in keyof Actions]: ClientMethod<Actions[Key]>
}

/** Keep the handler callable locally. The daemon checks schemas at the Action boundary. */
export function defineAction<
  const Params extends TObject,
  const Result extends TSchema,
  Output extends Static<Result> | Promise<Static<Result>>,
>(definition: {
  description?: string
  params: Params
  result: Result
  run: (input: Static<Params>, context: PluginActionContext) => Output
}) {
  const { description, params, result, run } = definition
  return Object.assign((input: Static<Params>, context: PluginActionContext) => run(input, context), {
    contract: { description, inputSchema: params, outputSchema: result },
  })
}

export interface PluginSetup {
  registerActions: <Inputs extends Record<string, unknown>>(actions: {
    [Key in keyof Inputs]: PluginHandler<Inputs[Key] & object>
  }) => void
  registerAction: <Input extends object = JsonObject>(
    name: string,
    handler: PluginHandler<Input>,
    options?: PluginActionOptions,
  ) => void
}

export interface PluginDefinition {
  network?: FeedNetworkRule[]
  /** Register synchronously at discovery and on first use in each calling script. */
  setup: (context: PluginSetup) => void
}

export function definePlugin(definition: PluginDefinition): PluginDefinition {
  return definition
}
