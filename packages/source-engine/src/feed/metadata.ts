import type { FeedDescriptor, FeedMetadata, FeedMetadataInput, SourceIdentity } from "@newsnext/sdk/models"
import { parseFeedParamValue, resolveFeedParamLabels, validateFeedParamValue } from "../params/index"
import { resolveSourceMetadata } from "../source/base-url"
import { compileFeedTemplateValue } from "../templates/index"
import { normalizeInformation } from "./information"

type MetadataDefinition = Pick<FeedDescriptor, "params"> & { metadata?: FeedMetadataInput, source?: Pick<SourceIdentity, "baseUrl"> }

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
      const metadata = normalizeInformation(value) as FeedMetadata
      return feed.source ? resolveSourceMetadata(metadata, feed.source.baseUrl) : metadata
    },
  }
}

export function resolveFeedMetadata(feed: MetadataDefinition, params?: Record<string, unknown>): FeedMetadata {
  return compileFeedMetadata(feed).render(params)
}
