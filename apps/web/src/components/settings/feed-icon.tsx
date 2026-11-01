import type { JSX } from "@solidjs/web"
import type { FeedIconService } from "@/lib/feed"
import { Input } from "@newsnext/ui/components/input"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { Select, SelectContent, SelectTrigger } from "@newsnext/ui/components/select"
import { createMemo } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { useI18n } from "@/hooks/use-i18n"
import { DEFAULT_FEED_ICON_SETTINGS, FEED_ICON_PRESETS, resolveFeedIcon } from "@/lib/feed"
import { feedIconSettings as storeFeedIconSettings, setFeedIconSettings as storeSetFeedIconSettings } from "@/store/settings"

const FEED_OPTIONS = [
  { label: FEED_ICON_PRESETS.faviconIm.label, value: "faviconIm" },
  { label: FEED_ICON_PRESETS.google.label, value: "google" },
  { label: FEED_ICON_PRESETS.vemetric.label, value: "vemetric" },
  { label: FEED_ICON_PRESETS.duckDuckGo.label, value: "duckDuckGo" },
  { label: "Custom", value: "custom" },
] as const satisfies ReadonlyArray<{
  label: string
  value: FeedIconService
}>
export function FeedIconSettings(): JSX.Element {
  const i18n = useI18n()
  const [settings, setSettings] = [storeFeedIconSettings, storeSetFeedIconSettings]
  const feedLabel = createMemo(() => FEED_OPTIONS.find(option => option.value === settings().source)?.label
    ?? i18n.t("custom"))
  const preview = createMemo(() => resolveFeedIcon(undefined, "https://google.com/search", settings().template))
  const handleFeedChange = (source: FeedIconService | null): void => {
    if (!source) {
      return
    }
    const preset = source === "custom" ? undefined : FEED_ICON_PRESETS[source]
    setSettings({
      source,
      template: preset?.template ?? settings().template,
    })
  }
  return (
    <ConfigSection title={i18n.t("liveCardIcons")} surfaceClassName="gap-4 p-4">
      <ConfigSection variant="field" title={i18n.t("iconFeed")} for="source-icon-service" surface={false}>
        <Select
          value={settings().source}
          onValueChange={handleFeedChange}
          options={FEED_OPTIONS.map(option => ({ value: option.value, label: option.value === "custom" ? i18n.t("custom") : option.label }))}
          placement="bottom-start"
        >
          <SelectTrigger id="source-icon-service" class="w-56">
            <span class="flex-1 truncate text-left">{feedLabel()}</span>
          </SelectTrigger>
          <SelectContent />
        </Select>
      </ConfigSection>

      {settings().source === "custom" && (
        <ConfigSection
          variant="field"
          title={i18n.t("urlTemplate")}
          for="source-icon-template"
          surface={false}
          description={i18n.t("urlTemplateDescription", {
            hostname: "{hostname}",
            origin: "{origin}",
            url: "{url}",
          })}
        >
          <div class="flex gap-1 items-center">
            {preview() && (<ProxiedImage src={preview()!} alt="" class="size-[2em] rounded-sm" />)}
            <Input
              id="source-icon-template"
              value={settings().template}
              placeholder={DEFAULT_FEED_ICON_SETTINGS.template}
              spellcheck={false}
              onInput={(event) => {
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
