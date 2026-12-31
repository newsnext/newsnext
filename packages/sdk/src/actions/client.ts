import type {
  ActionName,
  ActionParamsOf,
  ActionResultOf,
  ActionShape,
} from "./definition.js"

import { builtinActions, widgetLoaderActions, widgetViewActions } from "./methods.gen.js"

type Domain<Name extends string> = Name extends `${infer Value}.${string}` ? Value : never
type Verb<Name extends string, SelectedDomain extends string> = Name extends `${SelectedDomain}.${infer Value}`
  ? Value
  : never
type DefinitionFor<
  Definitions extends readonly ActionShape[],
  Name extends string,
> = Extract<Definitions[number], { name: Name }>
type Method<Definition extends ActionShape, Options> = Record<never, never> extends ActionParamsOf<Definition>
  ? (params?: keyof ActionParamsOf<Definition> extends never ? Record<string, never> : ActionParamsOf<Definition>, options?: Options) => Promise<ActionResultOf<Definition>>
  : (params: ActionParamsOf<Definition>, options?: Options) => Promise<ActionResultOf<Definition>>

export type ActionsClient<Definitions extends readonly ActionShape[], Options = never> = {
  [SelectedDomain in Domain<ActionName<Definitions[number]>>]: {
    [SelectedVerb in Verb<ActionName<Definitions[number]>, SelectedDomain>]: Method<DefinitionFor<
      Definitions,
      `${SelectedDomain}.${SelectedVerb}`
    >, Options>
  }
}

export function createActionsClient<Definitions extends readonly ActionShape[], Options = never>(
  execute: (name: string, params: unknown, options?: Options) => Promise<unknown>,
  scope: "trusted" | "loader" | "view" = "trusted",
): ActionsClient<Definitions, Options> {
  const names = { trusted: builtinActions, loader: widgetLoaderActions, view: widgetViewActions }[scope]
  const actions: Record<string, Record<string, unknown>> = Object.create(null)
  for (const name of names) {
    const dot = name.indexOf(".")
    const domain = actions[name.slice(0, dot)] ??= Object.create(null)
    domain[name.slice(dot + 1)] = (value: unknown = {}, options?: Options) => execute(name, value, options)
  }
  return actions as ActionsClient<Definitions, Options>
}

// Installed plugins can change independently of the bundled SDK.
export function createPluginClient<Options>(
  execute: (name: string, params: unknown, options?: Options) => Promise<unknown>,
) {
  const domains = new Map<string, object>()
  return new Proxy({}, {
    get(_target, domainProperty) {
      if (typeof domainProperty !== "string" || domainProperty === "then") return undefined
      const existing = domains.get(domainProperty)
      if (existing) return existing
      const domain = new Proxy({}, {
        get(_domainTarget, verbProperty) {
          if (typeof verbProperty !== "string" || verbProperty === "then") return undefined
          return (value: unknown = {}, options?: Options) => execute(`${domainProperty}.${verbProperty}`, value, options)
        },
      })
      domains.set(domainProperty, domain)
      return domain
    },
  })
}
