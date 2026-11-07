import type { HeaderNotification } from "@/components/header/notification"
import { onSettled } from "solid-js"
import { resolveDesktopLink } from "@/lib/desktop/external-links"
import { isDesktop, openDesktopExternal, openDesktopPeek } from "@/lib/desktop/index"
import { subscribeToDesktopRouteErrors } from "@/lib/desktop/route-requests"
import { events } from "@/lib/mygo.gen"
import { linkOpening } from "@/store/settings"
import { useI18n } from "./use-i18n"

export function useDesktopNavigation(notify: (notification: HeaderNotification) => void): void {
  const i18n = useI18n()
  onSettled(() => {
    if (!isDesktop())
      return
    const report = () => notify({
      tone: "error",
      title: i18n.t("linkOpeningFailed"),
      description: i18n.t("linkOpeningRetry"),
    })
    const open = (url: string, target = linkOpening()) => {
      const action = target === "peek" ? openDesktopPeek : openDesktopExternal
      void action(url).catch(report)
    }
    const activate = (event: MouseEvent) => {
      const link = resolveDesktopLink(event, linkOpening())
      if (!link)
        return
      event.preventDefault()
      open(link.url, link.target)
    }
    const unsubscribe = events.desktopLinkRequested.on(url => open(url))
    const offErrors = subscribeToDesktopRouteErrors(report)
    document.addEventListener("click", activate)
    document.addEventListener("auxclick", activate)
    return () => {
      unsubscribe()
      offErrors()
      document.removeEventListener("click", activate)
      document.removeEventListener("auxclick", activate)
    }
  })
}
