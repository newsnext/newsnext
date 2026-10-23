import Type from "typebox"
import { expect, it, vi } from "vitest"
import { defineAction } from "./action-definition"

it("rejects invalid Action parameters before calling the handler and reports the field", async () => {
  const handler = vi.fn(() => ({}))
  const action = defineAction({ name: "example", kind: "query", description: "Example", params: Type.Object({ feedId: Type.String() }), result: Type.Object({}) }, handler)
  await expect(action.execute({ feedId: 0 }, undefined)).rejects.toThrow("Invalid Action parameters at '/feedId': must be string")
  expect(handler).not.toHaveBeenCalled()
})

it("reports the field when an Action returns data outside its result contract", async () => {
  const action = defineAction({ name: "example", kind: "query", description: "Example", params: Type.Object({}), result: Type.Object({ count: Type.Number() }) }, () => ({ count: "invalid" } as unknown as { count: number }))
  await expect(action.execute({}, undefined)).rejects.toThrow("Invalid Action result at '/count': must be number")
})
