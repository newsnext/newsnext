import { describe, expect, it } from "bun:test"
import { historyTime, NewsNextError, parseFrameValue, prepareRequest, singleResponse, timeRange } from "./protocol.js"

describe("history time boundaries", () => {
  it("normalizes milliseconds, UTC dates and explicit offsets", () => {
    expect(historyTime("1970-01-02")).toBe(86_400_000)
    expect(historyTime("1970-01-01T08:00:01+08:00")).toBe(1000)
    expect(historyTime("1000")).toBe(1000)
    expect(historyTime(new Date(1000))).toBe(1000)
    expect(timeRange("1970-01-01", new Date(1000))).toEqual({ from: 0, to: 1000 })
  })
  it("rejects ambiguous, negative and unsafe times", () => {
    for (const time of ["2026-09-08T12:00:00", "yesterday", "2026-02-30", "2026-02-30T00:00:00Z", -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => historyTime(time)).toThrow()
    }
  })
})

describe("SDK protocol frames", () => {
  it("requires exactly one result for unary calls", async () => {
    for (const values of [[], [null, null]]) {
      await expect(singleResponse((async function* () {
        yield* values
      })())).rejects.toMatchObject({ code: "SDK_PROTOCOL_ERROR" })
    }
  })
  it("preserves structured errors and unicode data", () => {
    expect(parseFrameValue({ version: 1, type: "data", data: { title: "微博" } })).toEqual({ type: "data", data: { title: "微博" } })
    expect(parseFrameValue({ version: 1, type: "error", error: { code: "HISTORY_INCOMPLETE", message: "Missing revision" } })).toEqual({ type: "error", error: { code: "HISTORY_INCOMPLETE", message: "Missing revision" } })
  })
  it("preserves login metadata and rejects invalid login URLs in error frames", () => {
    const error = { code: "FEED_LOGIN_REQUIRED", message: "Sign in", loginUrl: "https://example.com/login" }
    expect(parseFrameValue({ version: 1, type: "error", error })).toEqual({ type: "error", error })
    expect(() => parseFrameValue({ version: 1, type: "error", error: { ...error, loginUrl: 42 } })).toThrow(NewsNextError)
  })
  it("rejects incompatible versions and malformed envelopes", () => {
    expect(() => parseFrameValue("not JSON")).toThrow(NewsNextError)
    for (const value of [null, {}, { version: 2, type: "end" }, { version: 1, type: "data" }, { version: 1, type: "error", error: "failed" }]) {
      expect(() => parseFrameValue(value)).toThrow(NewsNextError)
    }
  })
})

describe("sdk request limits", () => {
  it("validates timeouts and protects protocol envelope fields", () => {
    for (const timeout of [0, -1, 600001, 1.5, NaN, Infinity]) {
      expect(() => prepareRequest({ method: "status" }, timeout)).toThrow(RangeError)
    }
    const { payload, serialized } = prepareRequest({ method: "status", version: 2, timeoutMs: -1 })
    expect(payload).toEqual<typeof payload & { method: string }>({ method: "status", version: 1, timeoutMs: 60000 })
    expect(JSON.parse(serialized)).toEqual(payload)
  })

  it("measures request size in UTF-8 bytes", () => {
    const available = 8 * 1024 * 1024 - prepareRequest({ data: "" }).serialized.length
    const data = "界".repeat(Math.floor(available / 3)) + "a".repeat(available % 3)
    expect(() => prepareRequest({ data })).not.toThrow()
    expect(() => prepareRequest({ data: `${data}a` })).toThrow("8 MiB")
  })
})
