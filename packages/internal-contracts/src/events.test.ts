import { actionContracts } from "@newsnext/sdk/actions"
import * as Type from "typebox"
import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import { createEventCatalog, defineEventContract } from "./event-definition.js"
import { eventPayloadSchemas } from "./events"

const EmptyObject = Type.Object({}, { additionalProperties: false })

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

  it("shares application and LiveCard schemas with their Action contracts", () => {
    expect(eventPayloadSchemas.state.properties.data).toBe(actionContracts["application.replace"].params)
    expect(eventPayloadSchemas["liveCard.changed"].properties.state).toBe(actionContracts["liveCard.readSnapshot"].result)
  })

  it("checks revisioned state envelopes without duplicating application settings", () => {
    const data = { version: 15, boardOrder: [], boards: {}, liveCards: {}, liveWidgets: {} }
    expect(Value.Check(eventPayloadSchemas.state, { revision: 1, data, settings: {} })).toBe(true)
    expect(Value.Check(eventPayloadSchemas["settings.changed"], { revision: 2, settings: { appearance: { themeMode: "dark" } } })).toBe(true)
    for (const payload of [{ revision: -1, settings: {} }, { revision: 0.5, settings: {} }, { revision: 1, settings: [] }, { revision: 1, settings: {}, data }])
      expect(Value.Check(eventPayloadSchemas["settings.changed"], payload)).toBe(false)
    expect(Value.Check(eventPayloadSchemas.state, { revision: 1, data: {}, settings: {} })).toBe(false)
  })

  it("validates Feed-scoped item deltas, collection signals and Web listener ports", () => {
    expect(Value.Check(eventPayloadSchemas.itemsRead, { feedId: "feed", itemIds: ["item"] })).toBe(true)
    expect(Value.Check(eventPayloadSchemas.itemsRead, { feedId: "feed", itemIds: [1] })).toBe(false)
    expect(Value.Check(eventPayloadSchemas["collection.changed"], {})).toBe(true)
    expect(Value.Check(eventPayloadSchemas["collection.changed"], { cards: [] })).toBe(false)
    expect(Value.Check(eventPayloadSchemas["daemon.webServerChanged"], { port: 2333 })).toBe(true)
    for (const port of [0, 65536, 1.5, "2333"])
      expect(Value.Check(eventPayloadSchemas["daemon.webServerChanged"], { port })).toBe(false)
  })
})
