import {
  DEFAULT_FAVICON_URL_TEMPLATE,
  getFavicon,
} from "@newsnext/shared/favicon"

export type FeedIconService = "faviconIm" | "google" | "vemetric" | "duckDuckGo" | "custom"

export interface FeedIconSettings {
  source: FeedIconService
  template: string
}

export const DEFAULT_FEED_ICON_SETTINGS: FeedIconSettings = {
  source: "faviconIm",
  template: DEFAULT_FAVICON_URL_TEMPLATE,
}

export function resolveFeedIcon(
  sourceIcon: string | undefined,
  feedHome: string | undefined,
  template = DEFAULT_FEED_ICON_SETTINGS.template,
): string | undefined {
  if (sourceIcon) {
    return sourceIcon
  }

  if (!feedHome || !template.trim()) {
    return undefined
  }

  return getFavicon(feedHome, template) || undefined
}
