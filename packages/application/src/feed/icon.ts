import {
  DEFAULT_FAVICON_URL_TEMPLATE,
  getFavicon,
} from "@newsnext/shared/favicon"

export const FEED_ICON_PRESETS = {
  faviconIm: {
    label: "Favicon.im",
    template: DEFAULT_FAVICON_URL_TEMPLATE,
  },
  google: {
    label: "Google",
    template: "https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url={origin}&size=128",
  },
  duckDuckGo: {
    label: "DuckDuckGo",
    template: "https://icons.duckduckgo.com/ip3/{hostname}.ico",
  },
  vemetric: {
    label: "Vemetric",
    template: "https://favicon.vemetric.com/{hostname}?size=128&format=webp",
  },
} as const

export type FeedIconService = keyof typeof FEED_ICON_PRESETS | "custom"

export interface FeedIconSettings {
  source: FeedIconService
  template: string
}

export const DEFAULT_FEED_ICON_SETTINGS: FeedIconSettings = {
  source: "faviconIm",
  template: FEED_ICON_PRESETS.faviconIm.template,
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
