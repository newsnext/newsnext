import type { FeedParamSchemaMap } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import {
  coerceFeedParamValue,
  parseFeedParamValue,
  validateFeedParamPatch,
  validateFeedParamValue,
} from "./index"

const params = {
  id: {
    type: "text",
    title: "ID",
    default: "42",
    required: true,
    validate: { format: "digits" },
  },
  page: {
    type: "number",
    title: "Page",
    default: 1,
    min: 1,
    max: 10,
  },
} satisfies FeedParamSchemaMap

describe("source parameter validation", () => {
  it("converts saved overrides independently of form constraints", () => {
    expect(coerceFeedParamValue("number", " 20 ")).toBe(20)
    expect(validateFeedParamValue(params.page, " 20 ").valid).toBe(false)
    expect(coerceFeedParamValue("text", " abc ")).toBe("abc")
    expect(validateFeedParamValue(params.id, " abc ").valid).toBe(false)
    expect(coerceFeedParamValue("switch", "no")).toBeUndefined()
    for (const value of ["x", "Infinity", NaN]) {
      expect(coerceFeedParamValue("number", value)).toBeUndefined()
      expect(validateFeedParamValue(params.page, value)).toEqual({ valid: false, error: "Invalid value for 'Page': expected a number" })
    }
    expect(validateFeedParamValue({ ...params.page, min: 0, required: true }, "   ").valid).toBe(false)
  })

  it("rejects empty multiselect entries before checking subsequent values", () => {
    const tags = { type: "multiselect", title: "Tags", default: [] as string[], values: [{ value: "a", label: "A" }] } satisfies FeedParamSchemaMap[string]
    expect(parseFeedParamValue(tags, [])).toEqual([])
    expect(parseFeedParamValue(tags, " , a, ")).toEqual(["a"])
    for (const input of [[""], ["", "unknown"]]) {
      expect(() => parseFeedParamValue(tags, input)).toThrow("Invalid value '' for 'Tags'")
    }
  })
  it("normalizes and validates one value through the shared API", () => {
    expect(validateFeedParamValue(params.id, " 123 ")).toEqual({
      valid: true,
      value: "123",
    })
    expect(validateFeedParamValue(params.id, "abc")).toEqual({
      valid: false,
      error: "Invalid value for 'ID': expected digits",
    })
  })

  it("validates and normalizes an explicit sparse parameter patch", () => {
    expect(validateFeedParamPatch(params, {
      id: " 123 ",
      unknown: "ignored",
    })).toEqual({
      valid: true,
      errors: {},
      values: { id: "123" },
    })

    expect(validateFeedParamPatch(params, {
      id: "invalid",
      page: 20,
    })).toEqual({
      valid: false,
      errors: {
        id: "Invalid value for 'ID': expected digits",
        page: "Invalid value for 'Page': expected a number <= 10",
      },
    })

    expect(validateFeedParamPatch(params, {
      id: undefined,
      ignored: null,
      page: "2",
    })).toEqual({
      valid: true,
      errors: {},
      values: { page: 2 },
    })
    expect(parseFeedParamValue(params.id, null)).toBe("42")
  })

  it("supports optional empty values and bounded regex validation", () => {
    const optionalId = {
      ...params.id,
      default: "",
      required: false,
    } as const
    const topicId = {
      type: "text",
      title: "Topic ID",
      default: "100808abc",
      validate: { regex: "^100808[A-Za-z0-9]+$" },
    } as const

    expect(parseFeedParamValue(optionalId, "")).toBe("")
    expect(validateFeedParamValue(topicId, "100808xyz").valid).toBe(true)
    expect(validateFeedParamValue(topicId, "xyz").valid).toBe(false)
    expect(validateFeedParamValue(topicId, "a".repeat(20_001))).toEqual({
      valid: false,
      error: "Invalid value for 'Topic ID'",
    })
  })

  it("supports required trimmed text without a duplicate regex", () => {
    const keyword = {
      type: "text",
      title: "Keyword",
      default: "news",
      required: true,
    } satisfies FeedParamSchemaMap[string]

    expect(parseFeedParamValue(keyword, "  radar  ")).toBe("radar")
    expect(validateFeedParamValue(keyword, "   ")).toEqual({
      valid: false,
      error: "Invalid value for 'Keyword': expected a non-empty value",
    })
  })

  it("strictly validates URL and switch inputs", () => {
    const url = {
      type: "url",
      title: "Feed URL",
      default: "https://example.com/feed.xml",
    } as const
    const enabled = {
      type: "switch",
      title: "Enabled",
      default: false,
    } as const

    expect(validateFeedParamValue(url, "https://news.example/feed").valid).toBe(true)
    expect(validateFeedParamValue(url, "javascript:alert(1)").valid).toBe(false)
    expect(parseFeedParamValue(enabled, "0")).toBe(false)
    expect(validateFeedParamValue(enabled, "yes").valid).toBe(false)
  })
})
