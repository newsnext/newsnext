import type { FeedDescriptor } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { parseFeedParams } from "./index"

describe("feed parameter coercion", () => {
  it("normalizes parameter values using source parameter definitions", () => {
    const feedDefinition = {
      params: {
        page: { type: "number", default: 1, title: "Page" },
        latest: { type: "switch", default: false as boolean, title: "Latest" },
        q: { type: "text", default: "top", title: "Query" },
      },
    } satisfies Pick<FeedDescriptor, "params">

    expect(parseFeedParams(feedDefinition.params, {
      page: "2",
      latest: "1",
      q: " top ",
    })).toEqual({
      page: 2,
      latest: true,
      q: "top",
    })
  })

  it("normalizes multiselect values using parameter helpers", () => {
    const feedDefinition = {
      params: {
        tags: {
          type: "multiselect",
          default: ["tech"],
          values: [
            { label: "Tech", value: "tech" },
            { label: "World", value: "world" },
          ],
          title: "Tags",
        },
      },
    } satisfies Pick<FeedDescriptor, "params">

    expect(parseFeedParams(feedDefinition.params, {
      tags: "tech,world",
    })).toEqual({
      tags: ["tech", "world"],
    })

    expect(parseFeedParams(feedDefinition.params, {
      tags: [" tech ", "world "],
    })).toEqual({
      tags: ["tech", "world"],
    })
  })
})
