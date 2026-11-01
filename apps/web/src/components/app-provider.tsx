import type { LiveCardReadResult } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import type { ParentProps } from "solid-js"
import { ImageProxyContext } from "@newsnext/ui/hooks/use-proxied-image"
import { QueryClientProvider } from "@tanstack/solid-query"
import { createEffect, onSettled } from "solid-js"
import { I18nProvider } from "@/components/i18n-provider"
import { getFeedErrorCode } from "@/hooks/feed-login-error"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { daemonEvents } from "@/lib/daemon"
import { matchesLiveCardResult, setLiveCardResult } from "@/lib/feed/card-results"
import { refreshLiveCardSummaries, updateLiveCardSummary } from "@/lib/feed/card-summaries"
import { feedCatalogQueryFilter } from "@/lib/feed/catalog-queries"
import { loadProxyImage } from "@/lib/image"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/utils/swith-theme"
import { applicationData as storeApplicationData } from "@/store/board"

interface AppProviderProps {
  queryClient: QueryClient
}
export function AppProvider(props: ParentProps<AppProviderProps>) {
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
  useDaemonEvent("browser.changed", () => {
    void props.queryClient.invalidateQueries({ queryKey: ["app-connection"], exact: true })
    void props.queryClient.invalidateQueries({ predicate: query => ["card", "feed"].includes(String(query.queryKey[0])) && ["BROWSER_DISCONNECTED", "BROWSER_NOT_SELECTED"].includes(getFeedErrorCode(query.state.error) ?? "") })
  })
  useDaemonEvent("browser.selectionChanged", () => {
    const refresh = async () => {
      await props.queryClient.cancelQueries({ predicate: query => ["card", "feed"].includes(String(query.queryKey[0])) })
      await props.queryClient.resetQueries({ queryKey: ["feed"] })
      await props.queryClient.invalidateQueries({ queryKey: ["card"] })
    }
    void refresh()
  })
  useDaemonEvent("source.catalogChanged", (change) => {
    const data = storeApplicationData()
    const cards = Object.entries(data.liveCards).map(([cardId, card]) => ({ ...card, cardId }))
    const filter = feedCatalogQueryFilter(change.feedIds, cards)
    void props.queryClient.cancelQueries(filter).then(() => Promise.all([
      props.queryClient.invalidateQueries(filter),
      refreshLiveCardSummaries(props.queryClient, cards.filter(card => change.feedIds.includes(card.feedId))),
    ]))
  })
  createEffect(() => [props.queryClient] as const, ([currentQueryClient]) => {
    const updated = (event: Event): void => {
      const cardUpdate = (event as CustomEvent<{
        cardId: string
        state: LiveCardReadResult
      }>).detail
      const card = storeApplicationData().liveCards[cardUpdate.cardId]
      if (!card || (cardUpdate.state.snapshot && !matchesLiveCardResult(card, cardUpdate.state.snapshot)))
        return
      const current = setLiveCardResult(currentQueryClient, cardUpdate.cardId, cardUpdate.state)
      updateLiveCardSummary(currentQueryClient, { ...card, cardId: cardUpdate.cardId }, current)
    }
    const reconnected = (): void => {
      void currentQueryClient.invalidateQueries()
    }
    daemonEvents.addEventListener("liveCard.changed", updated)
    daemonEvents.addEventListener("reconnected", reconnected)
    return () => {
      daemonEvents.removeEventListener("liveCard.changed", updated)
      daemonEvents.removeEventListener("reconnected", reconnected)
    }
  })
  onSettled(() => {
    const preventChromeContextMenu = (event: MouseEvent) => {
      const target = event.target
      if (target instanceof Element) {
        // Keep platform editing, spelling and copy actions in content areas.
        if (target.closest("input, textarea, [data-news-item], .select-text")
          || (target instanceof HTMLElement && target.isContentEditable)) {
          return
        }
      }
      event.preventDefault()
    }
    document.addEventListener("contextmenu", preventChromeContextMenu)
    return () => document.removeEventListener("contextmenu", preventChromeContextMenu)
  })
  return (
    <>
      <>
        <I18nProvider>
          <QueryClientProvider client={props.queryClient}>
            <ImageProxyContext value={loadProxyImage}>
              {props.children}
            </ImageProxyContext>
          </QueryClientProvider>
        </I18nProvider>
      </>
    </>
  )
}
