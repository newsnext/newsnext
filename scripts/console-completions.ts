import type { NewsNextClient } from "@newsnext/sdk"
import { actionContracts } from "@newsnext/sdk/actions"

// Public entry points are checked against the SDK. Action methods are proxies,
// so their names and object parameters come from the Action contracts.
type Methods<T> = { [K in keyof T as T[K] extends (...args: never[]) => unknown ? K : never]: string }
type Members = {
  [K in keyof NewsNextClient]: K extends "fetch" ? Partial<Methods<NewsNextClient[K]>>
    : NewsNextClient[K] extends (...args: never[]) => unknown ? string : Methods<NewsNextClient[K]>
}
const members = {
  actions: { list: "options?", execute: "name, input, options?" },
  browser: { openLogin: "url, options?", readPage: "input, options?" },
  cache: { getMany: "query, options?", putMany: "query, options?", getOrComputeMany: "query, compute, options?" },
  fetch: {
    get: "url, options?", post: "url, options?", put: "url, options?", patch: "url, options?",
    delete: "url, options?", head: "url, options?", create: "options?", extend: "options",
  },
  history: {
    latest: "query?, options?", search: "query, options?", datasetPage: "query?, options?",
    datasets: "query?, options?", observations: "query, options?", get: "datasetId, observedAt, options?",
    compare: "query, options?", export: "query, options?",
  },
  liveCards: { data: "query, options?" },
  localActions: { list: "options?", execute: "name, input?, options?", runDirectory: "directory, input?, options?" },
  plugins: { list: "options?", actions: "options?", execute: "name, input?, options?" },
  run: "input, options?",
  status: "options?",
  widgets: { data: "query, options?", readSnapshot: "query, options?" },
} satisfies Members

function argumentsHint(schema: object): string {
  if ("anyOf" in schema && Array.isArray(schema.anyOf))
    return schema.anyOf.map(argumentsHint).join(" | ")
  if (!("properties" in schema) || !schema.properties) return "params"
  const required = new Set("required" in schema && Array.isArray(schema.required) ? schema.required : [])
  const keys = Object.keys(schema.properties)
  if (!keys.length) return ""
  const fields = keys.map(key => required.has(key) ? key : `${key}?`)
  return `{ ${fields.join(", ")} }`
}

export function consoleCompletionsGo(): string {
  const entries = new Map<string, string>()
  for (const [group, methods] of Object.entries(members)) {
    if (typeof methods === "string") entries.set(group, methods)
    else for (const [method, params] of Object.entries(methods)) entries.set(`${group}.${method}`, params)
  }
  for (const { name, params } of Object.values(actionContracts))
    entries.set(`actions.${name}`, argumentsHint(params))
  const rows = [...entries].map(([path, hint]) => `{${JSON.stringify(path)}, ${JSON.stringify(hint)}},`)
  return `// Code generated from the SDK console catalog. DO NOT EDIT.
package app

var consoleMethods = [...]struct{ path, hint string }{
${rows.join("\n")}
}
`
}
