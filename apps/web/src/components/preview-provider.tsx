import type { QueryClient } from "@tanstack/solid-query"
import type { ParentProps } from "solid-js"
import { ImageProxyContext, ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { hashKey, QueryClientProvider } from "@tanstack/solid-query"
import { createEffect, onSettled } from "solid-js"
import { I18nProvider } from "@/components/i18n-provider"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { refreshNewsQueries } from "@/hooks/use-live-data"
import { useTypography } from "@/hooks/use-typography"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/appearance/theme"
import { loadProxyImage } from "@/lib/image"
import { applicationState } from "@/store/daemon-state"
import { blockRules } from "@/store/settings"

export function PreviewProvider(props: ParentProps<{ queryClient: QueryClient, imageRevision?: number }>) {
  useTypography()
  createEffect(() => {
    const rules = blockRules()
    const titles = rules.some(rule => rule.scope === "cardTitle")
      ? Object.entries(applicationState().data.liveCards).map(([id, card]) => [id, card.patch.metadata?.title])
      : undefined
    return [props.queryClient, hashKey([rules, titles])] as const
  }, ([client, key], previous) => {
    if (previous && previous[1] !== key) void refreshNewsQueries(client)
  })
  onSettled(() => {
    const preference = window.matchMedia("(prefers-color-scheme: dark)")
    const syncSystemTheme = (): void => {
      if ((localStorage.getItem(THEME_MODE_KEY) ?? "system") === "system")
        handleThemeModeSwitch("system")
    }
    syncSystemTheme()
    preference.addEventListener("change", syncSystemTheme)
    return () => preference.removeEventListener("change", syncSystemTheme)
  })
  return (
    <I18nProvider>
      <QueryClientProvider client={props.queryClient}>
        <ImageProxyContext value={loadProxyImage}>
          <ImageRequestContext value={{ get revision() {
            return props.imageRevision ?? 0
          } }}
          >
            <ItemPreviewProvider>{props.children}</ItemPreviewProvider>
          </ImageRequestContext>
        </ImageProxyContext>
      </QueryClientProvider>
    </I18nProvider>
  )
}
