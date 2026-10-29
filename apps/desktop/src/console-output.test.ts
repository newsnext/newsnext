import { afterEach, expect, it, vi } from "vitest"
import { installConsoleSummaries, summarizeConsoleValue } from "./console-output.ts"

afterEach(() => vi.unstubAllGlobals())

it("summarizes DOM nodes without reading attached React internals", () => {
  class TestNode {
    nodeType = 1
    localName = "button"
    id = "search"
  }
  vi.stubGlobal("Node", TestNode)
  const node = new TestNode()
  const readFiber = vi.fn(() => {
    throw new Error("React fiber must not be traversed")
  })
  Object.defineProperty(node, "__reactFiber", { enumerable: true, get: readFiber })
  expect(summarizeConsoleValue(node)).toBe("<button#search>")
  expect(summarizeConsoleValue({ target: node })).toBe("{\"target\":\"<button#search>\"}")
  expect(readFiber).not.toHaveBeenCalled()
})

it("bounds deep, circular and long diagnostic objects", () => {
  const value: Record<string, unknown> = { detail: { nested: { more: { secret: "unreachable" } } } }
  value.self = value
  const text = summarizeConsoleValue(value) as string
  expect(text).toContain("[Circular]")
  expect(text).toContain("[truncated]")
  expect(text).not.toContain("unreachable")
  expect((summarizeConsoleValue({ text: "x".repeat(50000) }) as string).length).toBeLessThan(4200)
})

it("retains warning/error text and error stacks on their original console levels", () => {
  const target = { debug: vi.fn(), log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const warn = target.warn
  const error = target.error
  installConsoleSummaries(target)
  target.warn("Unknown attribute", { attribute: "invalid" })
  target.error("Request failed", new Error("Connection closed"))
  expect(warn).toHaveBeenCalledWith("Unknown attribute", "{\"attribute\":\"invalid\"}")
  expect(error).toHaveBeenCalledWith("Request failed", expect.stringContaining("Error: Connection closed"))
  expect(error.mock.calls[0]?.[1]).toContain("console-output.test.ts")
})
