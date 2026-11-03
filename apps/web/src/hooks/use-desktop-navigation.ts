import type { HeaderNotification } from "@/components/header/notification"
import { onSettled } from "solid-js"
import { isDesktop, openDesktopExternal, openDesktopPeek } from "@/lib/desktop"
import { resolveDesktopLink } from "@/lib/desktop-navigation"
import { events } from "@/lib/mygo.gen"
import { linkOpening } from "@/store/settings"
import { useI18n } from "./use-i18n"

export function useDesktopNavigation(notify: (notification: HeaderNotification) => void): void {
  const i18n = useI18n()
  onSettled(() => {
    if (!isDesktop())
      return
    const open = (url: string, target = linkOpening()) => {
      const action = target === "peek" ? openDesktopPeek : openDesktopExternal
      void action(url).catch(() => {
        notify({
          tone: "error",
          title: i18n.t("linkOpeningFailed"),
          description: i18n.t("linkOpeningRetry"),
        })
      })
    }
    const activate = (event: MouseEvent) => {
      const link = resolveDesktopLink(event, linkOpening())
      if (!link)
        return
      event.preventDefault()
      open(link.url, link.target)
    }
    const unsubscribe = events.desktopLinkRequested.on(url => open(url))
    document.addEventListener("click", activate)
    document.addEventListener("auxclick", activate)
    return () => {
      unsubscribe()
      document.removeEventListener("click", activate)
      document.removeEventListener("auxclick", activate)
    }
  })
}
