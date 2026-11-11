import { describe, expect, it } from "vitest"
import { resolveJsonMetadata, validateJsonExpression } from "./json"

describe("resolveJsonMetadata", () => {
  it("decodes escaped backslashes in a JMESPath raw string", () => {
    const json = {}
    expect(resolveJsonMetadata(json, { description: String.raw`'\\'` }, {
      vars: {},
      json,
      index: 0,
      params: {},
      requestUrl: "https://example.com/",
    })?.description).toBe("\\")
  })

  it("accepts standard raw strings and JSON string literals", () => {
    const json = {}
    for (const description of ["'Existing label'", "`\"Existing label\"`"]) {
      expect(resolveJsonMetadata(json, { description }, {
        vars: {},
        json,
        index: 0,
        params: {},
        requestUrl: "https://example.com/",
      })?.description).toBe("Existing label")
    }
  })

  it("selects display metadata from the complete response", () => {
    const json = {
      result: {
        coverImgUrl: "https://example.com/cover.jpg",
        description: "Frequently updated tracks",
        homeUrl: "https://example.com/charts/rising",
        name: "Rising Chart",
      },
    }
    expect(resolveJsonMetadata(json, {
      description: "result.description",
      url: "result.homeUrl",
      title: [{ name: "result.name" }],
      info: {
        feed: {
          name: "result.name",
          icon: "result.coverImgUrl",
        },
      },
    }, {
      vars: {},
      json,
      index: 0,
      params: {},
      requestUrl: "https://example.com/playlist",
    })).toEqual({
      description: "Frequently updated tracks",
      url: "https://example.com/charts/rising",
      title: [{ name: "Rising Chart" }],
      info: {
        feed: {
          name: "Rising Chart",
          icon: "https://example.com/cover.jpg",
        },
      },
    })
  })
})

describe("validateJsonExpression", () => {
  it("rejects legacy unquoted backtick strings", () => {
    expect(() => validateJsonExpression("`Existing label`")).toThrow()
  })

  it.each([
    "__proto__",
    "\"constructor\"",
    "items[].prototype",
    "map(&constructor, items)",
    "{value: items[0].__proto__}",
  ])("rejects protected property access in %s", (expression) => {
    expect(() => validateJsonExpression(expression)).toThrow(/JMESPath property .* is not allowed/)
  })

  it("allows protected names as literal data", () => {
    expect(() => validateJsonExpression("'constructor'")).not.toThrow()
  })

  it("rejects oversized expressions before parsing", () => {
    expect(() => validateJsonExpression("a".repeat(2_001))).toThrow("JMESPath expression exceeds 2000 characters")
  })
})
