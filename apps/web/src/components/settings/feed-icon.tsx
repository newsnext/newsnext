import type { FeedIconService } from "@/lib/feed"
import { Input } from "@newsnext/ui/components/input"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@newsnext/ui/components/select"
import { useAtom } from "jotai"
import { ConfigSection } from "@/components/common/config-section"
import { useI18n } from "@/hooks/use-i18n"
import {
  DEFAULT_FEED_ICON_SETTINGS,
  FEED_ICON_PRESETS,
  resolveFeedIcon,
} from "@/lib/feed"
import { feedIconSettingsAtom } from "@/store/settings"

const FEED_OPTIONS = [
  { label: FEED_ICON_PRESETS.faviconIm.label, value: "faviconIm" },
  { label: FEED_ICON_PRESETS.google.label, value: "google" },
  { label: FEED_ICON_PRESETS.vemetric.label, value: "vemetric" },
  { label: FEED_ICON_PRESETS.duckDuckGo.label, value: "duckDuckGo" },
  { label: "Custom", value: "custom" },
] as const satisfies ReadonlyArray<{ label: string, value: FeedIconService }>

export function FeedIconSettings(): React.JSX.Element {
  const { t } = useI18n()
  const [settings, setSettings] = useAtom(feedIconSettingsAtom)
  const feedLabel = FEED_OPTIONS.find(option => option.value === settings.source)?.label
    ?? t("custom")
  const preview = resolveFeedIcon(
    undefined,
    "https://google.com/search",
    settings.template,
  )

  const handleFeedChange = (source: FeedIconService | null): void => {
    if (!source) {
      return
    }

    const preset = source === "custom" ? undefined : FEED_ICON_PRESETS[source]
    setSettings({
      source,
      template: preset?.template ?? settings.template,
    })
  }

  return (
    <ConfigSection
      title={t("liveCardIcons")}
      surfaceClassName="gap-4 p-4"
    >
      <ConfigSection
        variant="field"
        title={t("iconFeed")}
        htmlFor="source-icon-service"
        surface={false}
      >
        <Select value={settings.source} onValueChange={handleFeedChange}>
          <SelectTrigger id="source-icon-service" className="w-56">
            <span className="flex-1 truncate text-left">{feedLabel}</span>
          </SelectTrigger>
          <SelectContent align="start">
            {FEED_OPTIONS.map(option => (
              <SelectItem key={option.value} value={option.value}>
                {option.value === "custom" ? t("custom") : option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ConfigSection>

      {settings.source === "custom" && (
        <ConfigSection
          variant="field"
          title={t("urlTemplate")}
          htmlFor="source-icon-template"
          surface={false}
          description={t("urlTemplateDescription", {
            hostname: "{hostname}",
            origin: "{origin}",
            url: "{url}",
          })}
        >
          <div className="flex gap-1 items-center">
            {preview && (
              <ProxiedImage
                src={preview}
                alt=""
                className="size-[2em] rounded-sm"
              />
            )}
            <Input
              id="source-icon-template"
              value={settings.template}
              placeholder={DEFAULT_FEED_ICON_SETTINGS.template}
              spellCheck={false}
              onChange={(event) => {
                setSettings({
                  source: "custom",
                  template: event.target.value,
                })
              }}
            />
          </div>
        </ConfigSection>
      )}
    </ConfigSection>
  )
}
