import { client } from "@newsnext/sdk"
import { takeHostFetch } from "@newsnext/sdk/internal/host"

export async function evaluate(input: { script: string }) {
  takeHostFetch()
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  const run = new AsyncFunction("client", `'use strict'\n${input.script}`)
  const result = await run(client)
  return { hasResult: result !== undefined, result: result ?? null }
}
