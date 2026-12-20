import type { ActionContext } from "@newsnext/sdk"
import { scriptContext } from "@newsnext/sdk/internal/host"

export async function runAction(input: { entry: string, input?: unknown }) {
  if (!input.entry) throw new Error("Script entry is required")
  const ctx: ActionContext = scriptContext()
  const module = await import(input.entry)
  if (typeof module.default !== "function") throw new TypeError("Entry must default-export a function")
  return module.default(input.input ?? {}, ctx)
}
