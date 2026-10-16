import type { Json } from "../src/identity.ts"
import { describe, expect, it } from "vitest"
import { canonicalJson, fingerprint, fingerprintStoredJson, sourceRequestKey, storedJsonFields } from "../src/identity.ts"

describe("canonical JSON", () => {
  it("sorts nested and numeric-looking keys lexically", () => {
    expect(canonicalJson({ 2: 2, 10: 10, z: { b: 1, a: 2 } })).toBe("{\"10\":10,\"2\":2,\"z\":{\"a\":2,\"b\":1}}")
  })

  it("sorts non-ASCII keys in UTF-8 byte order", () => {
    expect(canonicalJson({ "𐀀": 1, "\uE000": 2 })).toBe("{\"\uE000\":2,\"𐀀\":1}")
  })

  it.each<[Json, string]>([
    [null, "null"],
    [[true, null, "新闻"], "[true,null,\"新闻\"]"],
    [0.000001234, "1.234e-6"],
    [-0.000001234, "-1.234e-6"],
    [0.00001, "0.00001"],
    [-0, "0"],
    [Number.MAX_SAFE_INTEGER, "9007199254740991"],
  ])("encodes %j as %s", (value, expected) => {
    expect(canonicalJson(value)).toBe(expected)
  })

  it.each([NaN, Infinity, -Infinity])("rejects non-finite numbers (%s)", (value) => {
    expect(() => canonicalJson({ nested: [value] })).toThrow(/finite/)
  })

  it.each([Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1])("rejects unsafe integers (%s)", (value) => {
    expect(() => canonicalJson(value)).toThrow(/safe integer/)
  })
})

describe("stored JSON and fingerprints", () => {
  it("retains the existing Rust-authored float fingerprint", () => {
    expect(fingerprintStoredJson("history-metrics", "{\"views\":2010.0}")).toBe("b8baadf1e67b975c73a473477bdca2e66d514e82b124165f5c3c39b78860021b")
    expect(fingerprint("history-metrics", { views: 2010 })).not.toBe(fingerprintStoredJson("history-metrics", "{\"views\":2010.0}"))
  })

  it("ignores object order while preserving array order and domains", () => {
    expect(fingerprint("content", { a: 1, b: 2 })).toBe(fingerprint("content", { b: 2, a: 1 }))
    expect(fingerprint("content", [1, 2])).not.toBe(fingerprint("content", [2, 1]))
    expect(fingerprint("content", { a: 1 })).not.toBe(fingerprint("metrics", { a: 1 }))
  })

  it("extracts nested fields without losing numeric tokens or prototype keys", () => {
    const fields = storedJsonFields("{\"__proto__\":{\"ok\":true},\"stats\":{\"z\":1e+2,\"a\":[2010.0,-0]},\"title\":\"新闻\"}")
    expect(Object.getPrototypeOf(fields)).toBeNull()
    expect(Object.getOwnPropertyDescriptor(fields, "__proto__")?.value).toBe("{\"ok\":true}")
    expect(fields.stats).toBe("{\"a\":[2010.0,-0],\"z\":1e+2}")
    expect(fields.title).toBe("\"新闻\"")
  })

  it.each(["null", "[]", "1", "true", "false", "\"text\""])("rejects non-object stored content %s", (json) => {
    expect(() => storedJsonFields(json)).toThrow(/object/)
  })

  it("normalizes stored key order without normalizing numeric tokens", () => {
    expect(fingerprintStoredJson("metrics", "{\"b\":2,\"a\":1.0}")).toBe(fingerprintStoredJson("metrics", "{\"a\":1.0,\"b\":2}"))
    expect(fingerprintStoredJson("metrics", "{\"a\":1e2}")).not.toBe(fingerprintStoredJson("metrics", "{\"a\":100}"))
  })

  it("isolates Source requests by Worker, Source and parameters", () => {
    const key = sourceRequestKey("worker", "source:feed", { a: 1, b: 2 })
    expect(sourceRequestKey("worker", "source:feed", { b: 2, a: 1 })).toBe(key)
    expect(sourceRequestKey("other", "source:feed", { a: 1, b: 2 })).not.toBe(key)
    expect(sourceRequestKey("worker", "other:feed", { a: 1, b: 2 })).not.toBe(key)
    expect(sourceRequestKey("worker", "source:feed", { a: 2, b: 2 })).not.toBe(key)
  })
})
