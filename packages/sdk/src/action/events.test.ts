import { describe, expect, it } from "vitest"
import { createEventCatalog, defineEventContract } from "./definition.js"
import { EmptyObject } from "./schema.js"

describe("event catalog", () => {
  const statusChanged = defineEventContract({
    description: "Status changed",
    name: "daemon.statusChanged",
    payload: EmptyObject,
  })

  it("indexes contracts by their declared names", () => {
    const catalog = createEventCatalog([statusChanged])

    expect(Object.keys(catalog)).toEqual(["daemon.statusChanged"])
    expect(catalog["daemon.statusChanged"]).toBe(statusChanged)
  })

  it("rejects duplicate names instead of replacing a contract", () => {
    expect(() => createEventCatalog([statusChanged, { ...statusChanged }]))
      .toThrow("Duplicate Event name 'daemon.statusChanged'")
  })
})
