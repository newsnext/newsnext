import { describe, expect, it } from "vitest"
import { browserOperationSchema, nativeHelloSchema, parseHostMessage, parseNativeValue, PROTOCOL_VERSION, workspaceSchema } from "./native-protocol"

const card = { createdAt: 1, cardId: "card", historyScopeId: "daemon", patch: {}, source: null, feedId: "rss:feed" }
const board = { color: "slate", createdAt: 1, layer: "now", id: "board", name: "News", nowLayer: { liveCards: ["card"] }, nextLayer: { liveWidgets: [] } }
const workspace = { revision: 0, updatedAt: 1, boardOrder: ["board"], boards: { board }, liveCards: { card }, liveWidgets: {}, settings: "{}" }
const hello = { type: "hello", protocolVersion: PROTOCOL_VERSION, browser: { id: "worker", browser: "chrome", extensionVersion: "1.0" } }

describe("native wire validation", () => {
  it("accepts browser identity without Workspace and rejects obsolete registration payloads", () => {
    expect(parseNativeValue(nativeHelloSchema, hello)).toEqual(hello)
    expect(() => parseNativeValue(nativeHelloSchema, { ...hello, workspace })).toThrow()
    expect(() => parseNativeValue(nativeHelloSchema, { ...hello, browser: { ...hello.browser, extensionVersion: null } })).toThrow()
    expect(parseHostMessage({ type: "ready", protocolVersion: PROTOCOL_VERSION, daemonVersion: "1.0" }).type).toBe("ready")
  })

  it("validates daemon Workspace data independently of the browser transport", () => {
    expect(parseNativeValue(workspaceSchema, workspace)).toEqual(workspace)
    for (const invalidCard of [{ ...card, createdAt: -1 }, { ...card, patch: [] }, { ...card, historyScopeId: "" }, { ...card, feedId: 42 }]) {
      expect(() => parseNativeValue(workspaceSchema, { ...workspace, liveCards: { card: invalidCard } })).toThrow()
    }
    expect(() => parseNativeValue(workspaceSchema, { ...workspace, boardOrder: ["board", "board"] })).toThrow()
  })

  it("only accepts browser environment operations", () => {
    for (const name of ["browser.fetch", "browser.rules", "browser.secrets", "browser.radar"]) {
      expect(parseNativeValue(browserOperationSchema, { name, input: {} }).name).toBe(name)
    }
    for (const value of [{ name: "board.list", input: {} }, { name: "feed.load", input: {} }, { name: "developer.runFeed", input: {} }, { name: "browser.fetch", input: null }, { type: "action.execute", id: "old", name: "browser.fetch", input: {} }]) {
      expect(() => parseNativeValue(browserOperationSchema, value)).toThrow()
    }
  })

  it("rejects impossible progress while allowing version negotiation after parsing", () => {
    const frame = { type: "initializing", protocolVersion: PROTOCOL_VERSION + 1, daemonVersion: "1.0", pid: 1, logs: [], progress: { id: "index", label: "Index", stage: "build", completedSteps: 2, totalSteps: 1, startedAt: 1, elapsedMs: 0 } }
    expect(() => parseHostMessage(frame)).toThrow("completed steps")
    expect(parseHostMessage({ ...frame, progress: null })).toEqual({ ...frame, progress: null })
    expect(() => parseHostMessage({ type: "rpc" })).toThrow()
    expect(parseHostMessage({ ...frame, progress: null, futureCapability: true })).toEqual({ ...frame, progress: null, futureCapability: true })
  })
})
