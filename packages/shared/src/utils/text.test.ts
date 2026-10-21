import { describe, expect, it } from "vitest"
import { isSourceAnnotation, isSourceText, omitSourceText, sourceText } from "./text"

describe("semantic Source text", () => {
  it("composes populated parts with the shared separator", () => {
    const parts = [{ field: "author.name", text: " Alice " }, { text: "" }, { text: "Latest" }]
    expect(sourceText(parts)).toBe("Alice · Latest")
  })
  it("omits only the same explicitly represented field and value", () => {
    const header = [{ field: "author.name", text: "Alice" }]
    expect(omitSourceText([{ field: "author.name", text: " Alice " }, { field: "attributes.topic", text: "Alice" }, { text: "Alice" }], header))
      .toEqual([{ field: "attributes.topic", text: "Alice" }, { text: "Alice" }])
    expect(omitSourceText([{ field: "author.name", text: "Bob" }], header)).toEqual([{ field: "author.name", text: "Bob" }])
    expect(omitSourceText("Alice", header)).toBe("Alice")
  })
  it("restores complete annotations outside the card context", () => {
    const annotation = [{ field: "author.name", text: "Alice" }]
    expect(omitSourceText(annotation, [])).toEqual(annotation)
  })
  it("rejects unsupported paths and malformed or oversized parts", () => {
    expect(isSourceText([{ field: "attributes.topic", text: "Tech" }])).toBe(true)
    expect(isSourceText([{ field: "__proto__.name", text: "Alice" }])).toBe(false)
    expect(isSourceText([{ field: "author.name", text: 2 }])).toBe(false)
    expect(isSourceText([{}])).toBe(false)
    expect(isSourceText([{ field: "author.name" }, "Latest"])).toBe(false)
    expect(isSourceAnnotation([{ field: "author.name" }, "Latest"])).toBe(true)
    expect(isSourceText(Array.from({ length: 33 }, () => ({ text: "x" })))).toBe(false)
  })
  it("keeps literal strings opaque even when their text matches a semantic value", () => {
    const header = [{ field: "author.name", text: "Bob" }]
    expect(omitSourceText([{ field: "author.name", text: "Bob" }, "Bob"], header)).toEqual(["Bob"])
    expect(omitSourceText([{ field: "author.name", text: "Alice" }], header)).toEqual([{ field: "author.name", text: "Alice" }])
  })
})
