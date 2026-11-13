import type { FeedParamSchemaMap } from "@newsnext/sdk/models"
import type { CompiledInterpolation } from "./interpolation"
import type { FeedTemplateSlot } from "./policy"
import type { CompiledTemplateValue } from "./tree"
import { LRUCache } from "@newsnext/shared/memory-cache"
import { compileInterpolation } from "./interpolation"
import { feedTemplatePaths } from "./policy"
import { compileTemplateTree } from "./tree"

export type { FeedTemplateSlot } from "./policy"

export type TemplateOutput = "html" | "plain"

export interface CompiledFeedTemplate {
  readonly location: string
  readonly output: TemplateOutput
  readonly render: (context: object) => string
  readonly slot: FeedTemplateSlot
}

export type CompiledFeedTemplateValue<T> = CompiledTemplateValue<T>

/** Text leaves render as strings; arrays and objects preserve their structure. */
export type InterpolatedValue<T>
  = T extends string ? string
    : T extends (...args: never[]) => unknown ? T
      : T extends object ? { [K in keyof T]: InterpolatedValue<T[K]> } : T

export interface FeedTemplateCompileOptions {
  location: string
  output?: TemplateOutput
  slot: FeedTemplateSlot
  params?: FeedParamSchemaMap
}

const CACHE_LIMIT = 256
const reportedTemplateErrors = new LRUCache<string, true>({ max: CACHE_LIMIT })

export class TemplateValidationError extends Error {
  location: string

  constructor(location: string, cause: unknown) {
    const detail = cause instanceof Error ? `: ${cause.message}` : ""
    super(`Invalid source template at ${location}${detail}`, { cause })
    this.name = "TemplateValidationError"
    this.location = location
  }
}

export class TemplateRenderError extends Error {
  readonly location: string
  readonly slot: FeedTemplateSlot

  constructor(location: string, slot: FeedTemplateSlot, cause: unknown) {
    const detail = cause instanceof Error ? `: ${cause.message}` : ""
    super(`Failed to render source template at ${location}${detail}`, { cause })
    this.name = "TemplateRenderError"
    this.location = location
    this.slot = slot
  }
}

export function reportTemplateError(error: unknown): void {
  const key = error instanceof Error
    ? `${error.name}\0${error.message}`
    : String(error)
  if (reportedTemplateErrors.has(key)) return

  reportedTemplateErrors.set(key, true)
  console.error("Feed template failed", error)
}

const feedTemplatePrograms = new LRUCache<string, CompiledInterpolation>({ max: CACHE_LIMIT })
const feedTemplateBindings = new LRUCache<string, CompiledFeedTemplate>({ max: CACHE_LIMIT })

export { isTemplate } from "./tree"

export function compileFeedTemplate(
  template: string,
  options: FeedTemplateCompileOptions,
): CompiledFeedTemplate {
  const { location, slot, output = "plain" } = options
  const programKey = `${slot}\0${output}\0${template}`
  const bindingKey = `${programKey}\0${location}`
  const program = getFeedTemplateProgram(template, options)
  const cachedBinding = feedTemplateBindings.get(bindingKey)
  if (cachedBinding) return cachedBinding

  const compiled = Object.freeze({
    location,
    output,
    render(context: object): string {
      try {
        return program.render(context)
      } catch (error) {
        throw new TemplateRenderError(location, slot, error)
      }
    },
    slot,
  } satisfies CompiledFeedTemplate)
  feedTemplateBindings.set(bindingKey, compiled)
  return compiled
}

export function compileFeedTemplateValue<T>(
  value: T,
  options: FeedTemplateCompileOptions,
): CompiledFeedTemplateValue<InterpolatedValue<T>> {
  const tree = compileTemplateTree(value, options, compileFeedTemplate)
  return tree as CompiledFeedTemplateValue<InterpolatedValue<T>>
}

export function getFeedTemplateProgram(template: string, options: FeedTemplateCompileOptions): CompiledInterpolation {
  const { slot, output = "plain", location } = options
  const key = `${slot}\0${output}\0${template}`
  try {
    let program = feedTemplatePrograms.get(key)
    if (!program) {
      program = compileInterpolation(template, output === "html", feedTemplatePaths[slot])
      feedTemplatePrograms.set(key, program)
    }
    if (options.params !== undefined) {
      for (const [root, group, name] of program.paths) {
        if (root !== "feed" || name === undefined || (group !== "params" && group !== "paramLabels")) continue
        const param = Object.hasOwn(options.params, name) ? options.params[name] : undefined
        if (!param) throw new Error(`Feed parameter "${name}" is not declared`)
        if (group === "paramLabels" && param.type !== "select") throw new Error(`Feed parameter "${name}" has no select label`)
      }
    }
    return program
  } catch (error) {
    throw new TemplateValidationError(location, error)
  }
}
