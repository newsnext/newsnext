import type { QueryClient } from "@tanstack/solid-query"
import type { ParentProps } from "solid-js"
import { ImageProxyContext, ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { QueryClientProvider } from "@tanstack/solid-query"
import { onSettled } from "solid-js"
import { I18nProvider } from "@/components/i18n-provider"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { useTypography } from "@/hooks/use-typography"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/appearance/theme"
import { loadProxyImage } from "@/lib/image"

export function PreviewProvider(props: ParentProps<{ queryClient: QueryClient, imageRevision?: number }>) {
  useTypography()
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
