import type { RuntimeFeed } from "@newsnext/source-engine/types"
import { describe, expect, it } from "vitest"
import {
  FeedRuntimeError,
  normalizeFeedParams,
  parseFeedId,
} from "./request"

describe("source service", () => {
  it("parses source-qualified source IDs", () => {
    expect(parseFeedId("rss:latest")).toEqual({
      source: "rss",
      feed: "latest",
    })
  })

  it("throws for invalid source IDs", () => {
    for (const id of ["", "rss", "rss:latest:extra", "rss:bad id", "constructor:latest"]) {
      expect(() => parseFeedId(id)).toThrowError(FeedRuntimeError)
    }
  })

  it("normalizes parameter values using source parameter definitions", () => {
    const feedDefinition = {
      params: {
        page: { type: "number", default: 1, title: "Page" },
        latest: { type: "switch", default: false, title: "Latest" },
        q: { type: "text", default: "top", title: "Query" },
      },
    } satisfies Pick<RuntimeFeed, "params">

    expect(normalizeFeedParams(feedDefinition, {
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
    } satisfies Pick<RuntimeFeed, "params">

    expect(normalizeFeedParams(feedDefinition, {
      tags: "tech,world",
    })).toEqual({
      tags: ["tech", "world"],
    })

    expect(normalizeFeedParams(feedDefinition, {
      tags: [" tech ", "world "],
    })).toEqual({
      tags: ["tech", "world"],
    })
  })
})
