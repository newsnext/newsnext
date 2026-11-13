import type { FeedDescriptor, FeedMetadata, FeedMetadataInput } from "@newsnext/sdk/models"
import { parseFeedParamValue, resolveFeedParamLabels, validateFeedParamValue } from "../params/index"
import { compileFeedTemplateValue } from "../templates/index"
import { resolveFeedMetadataUrls } from "./base-url"
import { normalizeInformation } from "./information"

type MetadataDefinition = Pick<FeedDescriptor, "baseUrl" | "params"> & { metadata?: FeedMetadataInput }

/** Resolve definition defaults once; page/response facts and user overrides remain literal values. */
export function compileFeedMetadata(feed: MetadataDefinition, location = "feed.metadata") {
  const template = compileFeedTemplateValue(feed.metadata ?? {}, { location, slot: "metadata", params: feed.params ?? {} })
  const definitions = Object.entries(feed.params ?? {})
  return {
    render(params: Record<string, unknown> = {}): FeedMetadata {
      const values = Object.fromEntries(definitions.map(([key, param]) => {
        const parsed = validateFeedParamValue(param, params[key])
        return [key, parsed.valid ? parsed.value : parseFeedParamValue(param, undefined)]
      }))
      const value = template.render({ feed: { params: values, paramLabels: resolveFeedParamLabels(feed.params, values) } })
      return resolveFeedMetadataUrls(normalizeInformation(value) as FeedMetadata, feed.baseUrl)
    },
  }
}

export function resolveFeedMetadata(feed: MetadataDefinition, params?: Record<string, unknown>): FeedMetadata {
  return compileFeedMetadata(feed).render(params)
}
