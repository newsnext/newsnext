import type { AllActionContract } from "./index.js"
import { describe, expect, it, vi } from "bun:test"
import { actionContracts } from "./index.js"
import { createActionsClient } from "./client.js"

describe("actions Client", () => {
  it("maps nested domain methods to canonical Action names", async () => {
    const execute = vi.fn(async () => ({ id: "reading" }))
    const actions = createActionsClient<readonly AllActionContract[]>(execute)

    const names = Object.entries(actions).flatMap(([domain, methods]) => Object.keys(methods).map(verb => `${domain}.${verb}`))
    expect(names.sort()).toEqual(Object.keys(actionContracts).sort())
    expect(Reflect.get(actions, "missing")).toBeUndefined()
    expect(Reflect.get(actions.feed, "run")).toBeUndefined()
    expect(actions.feed.list).toBe(actions.feed.list)

    await actions.board.create({ name: "Reading" })
    await actions.feed.list()

    expect(execute).toHaveBeenNthCalledWith(1, "board.create", { name: "Reading" }, undefined)
    expect(execute).toHaveBeenNthCalledWith(2, "feed.list", {}, undefined)
  })
})
