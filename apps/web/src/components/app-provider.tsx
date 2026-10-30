import type { LiveCardReadResult } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/react-query"
import type { PropsWithChildren } from "react"
import { ImageProxyContext } from "@newsnext/ui/hooks/use-proxied-image"
import { QueryClientProvider } from "@tanstack/react-query"
import { useStore } from "jotai"
import { domMax, LazyMotion, MotionConfig } from "motion/react"
import { useEffect } from "react"
import { I18nProvider } from "@/components/i18n-provider"
import { getFeedErrorCode } from "@/hooks/feed-login-error"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { daemonEvents } from "@/lib/daemon"
import { matchesLiveCardResult, setLiveCardResult } from "@/lib/feed/card-results"
import { refreshLiveCardSummaries, updateLiveCardSummary } from "@/lib/feed/card-summaries"
import { feedCatalogQueryFilter } from "@/lib/feed/catalog-queries"
import { loadProxyImage } from "@/lib/image"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/utils/swith-theme"
import { applicationDataAtom } from "@/store/board"

interface AppProviderProps {
  queryClient: QueryClient
}
export function AppProvider({ children, queryClient }: PropsWithChildren<AppProviderProps>) {
  const store = useStore()
  useEffect(() => {
    const preference = window.matchMedia("(prefers-color-scheme: dark)")
    const syncSystemTheme = (): void => {
      if ((localStorage.getItem(THEME_MODE_KEY) ?? "system") === "system") handleThemeModeSwitch("system")
    }
    syncSystemTheme()
    preference.addEventListener("change", syncSystemTheme)
    return () => preference.removeEventListener("change", syncSystemTheme)
  }, [])
  useDaemonEvent("browser.changed", () => {
    void queryClient.invalidateQueries({ queryKey: ["app-connection"], exact: true })
    void queryClient.invalidateQueries({ predicate: query => ["card", "feed"].includes(String(query.queryKey[0])) && ["BROWSER_DISCONNECTED", "BROWSER_NOT_SELECTED"].includes(getFeedErrorCode(query.state.error) ?? "") })
  })
  useDaemonEvent("browser.selectionChanged", () => {
    const refresh = async () => {
      await queryClient.cancelQueries({ predicate: query => ["card", "feed"].includes(String(query.queryKey[0])) })
      await queryClient.resetQueries({ queryKey: ["feed"] })
      await queryClient.invalidateQueries({ queryKey: ["card"] })
    }
    void refresh()
  })
  useDaemonEvent("source.catalogChanged", ({ feedIds }) => {
    const data = store.get(applicationDataAtom)
    const cards = Object.entries(data.liveCards).map(([cardId, card]) => ({ ...card, cardId }))
    const filter = feedCatalogQueryFilter(feedIds, cards)
    void queryClient.cancelQueries(filter).then(() => Promise.all([
      queryClient.invalidateQueries(filter),
      refreshLiveCardSummaries(queryClient, cards.filter(card => feedIds.includes(card.feedId))),
    ]))
  })
  useEffect(() => {
    const updated = (event: Event): void => {
      const { cardId, state } = (event as CustomEvent<{
        cardId: string
        state: LiveCardReadResult
      }>).detail
      const card = store.get(applicationDataAtom).liveCards[cardId]
      if (!card || (state.snapshot && !matchesLiveCardResult(card, state.snapshot))) return
      const current = setLiveCardResult(queryClient, cardId, state)
      updateLiveCardSummary(queryClient, { ...card, cardId }, current)
    }
    const reconnected = (): void => {
      void queryClient.invalidateQueries()
    }
    daemonEvents.addEventListener("liveCard.changed", updated)
    daemonEvents.addEventListener("reconnected", reconnected)
    return () => {
      daemonEvents.removeEventListener("liveCard.changed", updated)
      daemonEvents.removeEventListener("reconnected", reconnected)
    }
  }, [queryClient, store])
  useEffect(() => {
    const preventChromeContextMenu = (event: MouseEvent) => {
      const target = event.target
      if (target instanceof Element) {
        // Keep platform editing, spelling and copy actions in content areas.
        if (
          target.closest("input, textarea, [data-news-item], .select-text")
          || (target instanceof HTMLElement && target.isContentEditable)
        ) {
          return
        }
      }
      event.preventDefault()
    }
    document.addEventListener("contextmenu", preventChromeContextMenu)
    return () => document.removeEventListener("contextmenu", preventChromeContextMenu)
  }, [])
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={domMax}>
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            <ImageProxyContext value={loadProxyImage}>
              {children}
            </ImageProxyContext>
          </QueryClientProvider>
        </I18nProvider>
      </LazyMotion>
    </MotionConfig>
  )
}
