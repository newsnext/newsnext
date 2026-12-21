import { expect, test } from "bun:test"
import { createFetch } from "./fetch.js"
import { defineAction, Type } from "./plugin-api.js"
import { createClientWithTransport } from "./runtime.js"

test("defined Actions compose locally with the supplied invocation context", async () => {
  const context = { fetch: createFetch(), signal: new AbortController().signal }
  const length = defineAction({
    params: Type.Object({ text: Type.String() }),
    result: Type.Integer(),
    run({ text }, ctx) {
      expect(ctx).toBe(context)
      return text.length
    },
  })
  const total = defineAction({
    params: Type.Object({ items: Type.Array(Type.String()) }),
    result: Type.Integer(),
    async run({ items }, ctx) {
      return items.reduce((sum, text) => sum + length({ text }, ctx), 0)
    },
  })
  expect(await total({ items: ["one", "two"] }, context)).toBe(6)
})

test("has requests only the exact name and forwards cancellation and timeout", async () => {
  const options = { signal: new AbortController().signal, timeoutMs: 250 }
  const client = createClientWithTransport(async function* (request, callOptions) {
    expect(request).toEqual({ method: "actions.list", name: "words.count" })
    expect(callOptions).toEqual(options)
    yield [{ name: "words.countAll" }]
  })
  expect(await client.actions.has("words.count", options)).toBe(false)
})
