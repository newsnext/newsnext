import { describe, expect, it } from "vitest"
import { resolveJsonMetadata } from "./json"

describe("resolveJsonMetadata", () => {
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
