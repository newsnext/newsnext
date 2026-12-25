import { describe, expect, it } from "bun:test"
import { browserOperationSchema, nativeHelloSchema, parseHostMessage, parseNativeValue, PROTOCOL_VERSION } from "./native-protocol"

const hello = { type: "hello", protocolVersion: PROTOCOL_VERSION, browser: { installationId: "install", browser: "chrome", extensionVersion: "1.0" } } as const

describe("native wire validation", () => {
  it("accepts browser identity without Workspace and rejects obsolete registration payloads", () => {
    expect(parseNativeValue(nativeHelloSchema, hello)).toEqual(hello)
    expect(() => parseNativeValue(nativeHelloSchema, { ...hello, browser: { id: "old", browser: "chrome", extensionVersion: "1.0" } })).toThrow()
    expect(() => parseNativeValue(nativeHelloSchema, { ...hello, workspace: {} })).toThrow()
    expect(() => parseNativeValue(nativeHelloSchema, { ...hello, browser: { ...hello.browser, extensionVersion: null } })).toThrow()
    expect(parseHostMessage({ type: "ready", protocolVersion: PROTOCOL_VERSION, daemonVersion: "1.0", url: "http://127.0.0.1:1234", ticket: "ticket" }).type).toBe("ready")
  })

  it("only accepts browser environment operations", () => {
    for (const name of ["browser.fetch", "browser.rules", "browser.secrets", "browser.radar"] as const) {
      expect(parseNativeValue(browserOperationSchema, { name, input: {} }).name).toBe(name)
    }
    for (const value of [{ name: "board.list", input: {} }, { name: "feed.load", input: {} }, { name: "developer.runFeed", input: {} }, { name: "browser.fetch", input: null }, { type: "action.execute", id: "old", name: "browser.fetch", input: {} }]) {
      expect(() => parseNativeValue(browserOperationSchema, value)).toThrow()
    }
  })

  it("accepts only complete authentication frames and validates their fields", () => {
    const frame = { type: "ready", protocolVersion: PROTOCOL_VERSION + 1, daemonVersion: "1.0", url: "http://127.0.0.1:1234", ticket: "ticket" } as const
    expect(parseHostMessage(frame)).toEqual(frame)
    expect(parseHostMessage({ type: "error", code: "PROTOCOL_INCOMPATIBLE", message: "Reload" })).toEqual({ type: "error", code: "PROTOCOL_INCOMPATIBLE", message: "Reload" })
    expect(() => parseHostMessage({ type: "rpc" })).toThrow()
    expect(() => parseHostMessage({ type: "initializing" })).toThrow()
    expect(() => parseHostMessage({ type: "error", message: "Missing code" })).toThrow()
    expect(() => parseHostMessage({ ...frame, ticket: "" })).toThrow()
    expect(() => parseHostMessage({ ...frame, requestId: null })).toThrow()
  })
})
