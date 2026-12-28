import { actionContracts } from "@newsnext/sdk/actions"
import { APPLICATION_DATA_VERSION } from "@newsnext/sdk/models"
import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import { eventPayloadSchemas } from "./events"

describe("event catalog", () => {
  it("scopes Widget updates to the loaded input", () => {
    const schema = eventPayloadSchemas["widget.changed"]
    expect(Value.Check(schema, { widgetId: "clock", inputKey: "abcdef0123456789" })).toBe(true)
    expect(Value.Check(schema, { widgetId: "clock" })).toBe(false)
    expect(Value.Check(schema, { widgetId: "clock", inputKey: "short" })).toBe(false)
  })

  it("scopes storage changes to the placed LiveWidget", () => {
    const schema = eventPayloadSchemas["widget.storageChanged"]
    expect(Value.Check(schema, { liveWidgetId: "first", keys: ["timezone"] })).toBe(true)
    expect(Value.Check(schema, { widgetId: "clock", keys: ["timezone"] })).toBe(false)
  })

  it("shares application and LiveCard schemas with their Action contracts", () => {
    expect(eventPayloadSchemas.state.properties.data).toBe(actionContracts["application.replace"].params)
    expect(eventPayloadSchemas["liveCard.changed"].properties.state).toBe(actionContracts["liveCard.readSnapshot"].result)
  })

  it("checks revisioned state envelopes without duplicating application settings", () => {
    const data = { version: APPLICATION_DATA_VERSION, boardOrder: [], boards: {}, liveCards: {}, liveWidgets: {} }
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
