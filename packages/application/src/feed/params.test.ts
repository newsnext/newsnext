import type { FeedParamSchema } from "@newsnext/sdk/models"
import { mergeFeedParamValues, sanitizeFeedParamPatch } from "@newsnext/application/feed/params"
import { describe, expect, it } from "bun:test"

const params = {
  topic: {
    type: "text",
    title: "Topic",
    default: "technology",
  },
  page: {
    type: "number",
    title: "Page",
    default: 1,
  },
} satisfies Record<string, FeedParamSchema>

describe("sanitizeFeedParamPatch", () => {
  it("preserves only explicitly supplied known parameters", () => {
    expect(sanitizeFeedParamPatch({
      topic: "science",
      unknown: "value",
    }, params)).toEqual({
      topic: "science",
    })
  })

  it("preserves an explicit value that matches the default", () => {
    expect(sanitizeFeedParamPatch({
      topic: "technology",
    }, params)).toEqual({
      topic: "technology",
    })
  })

  it("does not materialize defaults for a missing patch", () => {
    expect(sanitizeFeedParamPatch(undefined, params)).toEqual({})
  })
})

describe("mergeFeedParamValues", () => {
  it("applies defined shallow overrides without concatenating arrays", () => {
    expect(mergeFeedParamValues(
      {
        empty: "default",
        enabled: true,
        ignored: "current",
        items: ["current"],
        page: 1,
      },
      {
        empty: "",
        enabled: false,
        ignored: undefined,
        items: [],
        missing: null,
        page: 0,
      },
    )).toEqual({
      empty: "",
      enabled: false,
      ignored: "current",
      items: [],
      page: 0,
    })
  })
})
