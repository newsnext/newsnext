import type { UpdateStatus } from "@/lib/pwa-update"
import type { HeaderNotification } from "./notification"
import { createMemo, createSignal, onSettled } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { refreshPage, dismissUpdate, subscribeUpdate } from "@/lib/pwa-update"
import { version } from "../../../package.json"

export function useUpdateNotification() {
  const i18n = useI18n()
  const [state, setState] = createSignal<UpdateStatus>("idle")
  const [visible, setVisible] = createSignal(!document.hidden)
  onSettled(() => {
    const unsubscribe = subscribeUpdate(setState)
    const visibility = () => setVisible(!document.hidden)
    document.addEventListener("visibilitychange", visibility)
    return () => {
      unsubscribe()
      document.removeEventListener("visibilitychange", visibility)
    }
  })
  const notification = createMemo<HeaderNotification | null>(() => {
    if (!visible()) return null
    switch (state()) {
      case "ready": return { title: i18n.t("updateReady"), tone: "update", action: { label: i18n.t("refresh"), run: refreshPage } }
      case "successful": return { title: i18n.t("updateSuccessful", { version }), tone: "success" }
      default: return null
    }
  })
  return { notification, dismiss: dismissUpdate, deferred: () => state() === "deferred" ? refreshPage : undefined }
}
