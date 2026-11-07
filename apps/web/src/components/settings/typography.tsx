import { DEFAULT_FONT_SIZE, MAX_FONT_SIZE, MIN_FONT_SIZE } from "@newsnext/application/settings/persisted-settings"
import { Button } from "@newsnext/ui/components/button"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { useQuery } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { useI18n } from "@/hooks/use-i18n"
import { fontFamilyStyle } from "@/lib/appearance/typography"
import { displayQuery } from "@/lib/display-query"
import { Desktop } from "@/lib/mygo.gen"
import { fontFamily, fontSize, setFontFamily, setFontSize } from "@/store/settings"

const FONT_SIZES = Array.from({ length: MAX_FONT_SIZE - MIN_FONT_SIZE + 1 }, (_, index) => MIN_FONT_SIZE + index)

export function TypographySettings() {
  const i18n = useI18n()
  const fonts = displayQuery(useQuery(() => ({
    queryKey: ["desktop-font-families"],
    queryFn: () => Desktop.getFontFamilies(),
    networkMode: "always",
    staleTime: Infinity,
    retry: false,
  })))
  const fontOptions = createMemo(() => {
    const family = fontFamily()
    const families = fonts.data ?? []
    const available = family && !families.includes(family) ? [family, ...families] : families
    return [
      { value: "", label: i18n.t("systemFont") },
      ...available.map(name => ({ value: name, label: <span class="truncate" style={{ "font-family": fontFamilyStyle(name) }}>{name}</span> })),
    ]
  })
  return (
    <div class="space-y-6">
      <ConfigSection variant="field" for="app-font-family" title={i18n.t("font")}>
        <Select options={fontOptions()} value={fontFamily()} disabled={!fonts.data} onValueChange={setFontFamily}>
          <SelectTrigger id="app-font-family" class="w-full min-w-0"><SelectValue class="min-w-0 truncate" /></SelectTrigger>
          <SelectContent class="max-h-72" />
        </Select>
        {fonts.isError && (
          <div class="flex items-center justify-between gap-2">
            <p role="alert" class="text-xs text-destructive">{i18n.t("readFontsFailed")}</p>
            <Button variant="secondary" size="sm" disabled={fonts.isFetching} onClick={() => void fonts.refetch()}>{i18n.t("retry")}</Button>
          </div>
        )}
      </ConfigSection>
      <ConfigSection variant="field" for="app-font-size" title={i18n.t("fontSize")}>
        <Select
          options={FONT_SIZES.map(size => ({ value: String(size), label: size === DEFAULT_FONT_SIZE ? i18n.t("defaultFontSize") : `${size}px` }))}
          value={String(fontSize())}
          onValueChange={value => setFontSize(Number(value))}
        >
          <SelectTrigger id="app-font-size" class="w-40"><SelectValue /></SelectTrigger>
          <SelectContent class="max-h-72" />
        </Select>
      </ConfigSection>
    </div>
  )
}
