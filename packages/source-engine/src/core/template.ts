import type { FeedTemplateVars } from "@newsnext/sdk/models"
import type { CompiledInterpolation } from "./interpolation"
import type { FeedTemplateSlot } from "./template-policy"
import type { CompiledTemplateValue } from "./template-tree"
import { compileInterpolation } from "./interpolation"
import { feedTemplatePaths } from "./template-policy"
import { compileTemplateTree } from "./template-tree"

export type { FeedTemplateSlot } from "./template-policy"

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
}

const CACHE_LIMIT = 256
const reportedTemplateErrors = new Map<string, true>()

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

  setCached(reportedTemplateErrors, key, true)
  console.error("Feed template failed", error)
}

const feedTemplatePrograms = new Map<string, CompiledInterpolation>()
const feedTemplateBindings = new Map<string, CompiledFeedTemplate>()

export { isTemplate } from "./template-tree"

export function compileFeedTemplate(
  template: string,
  options: FeedTemplateCompileOptions,
): CompiledFeedTemplate {
  const { location, slot, output = "plain" } = options
  const programKey = `${slot}\0${output}\0${template}`
  const bindingKey = `${programKey}\0${location}`
  const cachedBinding = feedTemplateBindings.get(bindingKey)
  if (cachedBinding) return cachedBinding

  const program = getFeedTemplateProgram(template, options)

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
  setCached(feedTemplateBindings, bindingKey, compiled)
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
  const cached = feedTemplatePrograms.get(key)
  if (cached) return cached
  try {
    const program = compileInterpolation(template, output === "html", feedTemplatePaths[slot])
    setCached(feedTemplatePrograms, key, program)
    return program
  } catch (error) {
    throw new TemplateValidationError(location, error)
  }
}

export function createFeedTemplateScope(
  vars: FeedTemplateVars | undefined,
  scope: object,
): object {
  return {
    scope,
    source: {
      vars: vars ?? {},
    },
  }
}

function setCached<T>(cache: Map<string, T>, key: string, value: T): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldestKey = cache.keys().next().value
    if (oldestKey !== undefined) {
      cache.delete(oldestKey)
    }
  }
  cache.set(key, value)
}
