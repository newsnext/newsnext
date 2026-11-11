import { client } from "@newsnext/sdk"

export async function execute(input: { kind: string, entry?: string, script?: string, input?: unknown, context?: Record<string, unknown> }) {
  const signal = new AbortController().signal
  if (input.kind === "eval") {
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
    const result = await new AsyncFunction("client", `'use strict'\n${input.script}`)(client)
    return { hasResult: result !== undefined, result: result ?? null }
  }
  if (!input.entry) throw new Error("Script entry is required")
  const module = await import(input.entry)
  if (typeof module.default !== "function") throw new TypeError("Entry must default-export a function")
  if (input.kind === "insight") return module.default({ ...input.context, client, signal })
  return module.default(input.input ?? {}, { client, signal })
}
