import type { LiveCardReadResult } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import type { ParentProps } from "solid-js"
import { ImageProxyContext, ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { hashKey, QueryClientProvider } from "@tanstack/solid-query"
import { createEffect, createSignal, onSettled } from "solid-js"
import { I18nProvider } from "@/components/i18n-provider"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { getFeedErrorCode } from "@/hooks/feed-login-error"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { useTypography } from "@/hooks/use-typography"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/appearance/theme"
import { daemonEvents } from "@/lib/daemon"
import { feedCatalogQueryFilter } from "@/lib/feed/catalog-queries"
import { getLiveCardInputKey, LIVE_CARD_SUMMARIES_QUERY_KEY } from "@/lib/feed/live-card-presentation"
import { applyLiveCardResult } from "@/lib/feed/live-card-results"
import { loadProxyImage } from "@/lib/image"
import { applicationData as storeApplicationData } from "@/store/board"

interface AppProviderProps {
  queryClient: QueryClient
}
export function AppProvider(props: ParentProps<AppProviderProps>) {
  useTypography()
  const [imageRevision, setImageRevision] = createSignal(0)
  const invalidateImages = () => setImageRevision(value => value + 1)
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
    invalidateImages()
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
    invalidateImages()
    const data = storeApplicationData()
    const cards = Object.entries(data.liveCards).map(([cardId, card]) => ({ ...card, cardId }))
    const filter = feedCatalogQueryFilter(change.feedIds, cards)
    void props.queryClient.cancelQueries(filter).then(() => props.queryClient.invalidateQueries(filter))
  })
  let previousCardInputs: string | undefined
  createEffect(() => hashKey(Object.entries(storeApplicationData().liveCards).map(([cardId, card]) => [cardId, getLiveCardInputKey(card)])), (inputs) => {
    if (previousCardInputs !== undefined && previousCardInputs !== inputs) {
      const filter = { queryKey: LIVE_CARD_SUMMARIES_QUERY_KEY, exact: true }
      void props.queryClient.cancelQueries(filter).then(() => props.queryClient.invalidateQueries(filter))
    }
    previousCardInputs = inputs
  })
  createEffect(() => [props.queryClient] as const, ([currentQueryClient]) => {
    const updated = (event: Event): void => {
      const cardUpdate = (event as CustomEvent<{
        cardId: string
        state: LiveCardReadResult
      }>).detail
      const card = storeApplicationData().liveCards[cardUpdate.cardId]
      if (!card || cardUpdate.cardId !== cardUpdate.state.cardId)
        return
      applyLiveCardResult(currentQueryClient, card, cardUpdate.state)
    }
    const reconnected = (): void => {
      invalidateImages()
      void currentQueryClient.invalidateQueries()
    }
    daemonEvents.addEventListener("liveCard.changed", updated)
    daemonEvents.addEventListener("reconnected", reconnected)
    return () => {
      daemonEvents.removeEventListener("liveCard.changed", updated)
      daemonEvents.removeEventListener("reconnected", reconnected)
    }
  })
  return (
    <I18nProvider>
      <QueryClientProvider client={props.queryClient}>
        <ImageProxyContext value={loadProxyImage}>
          <ImageRequestContext value={{ get revision() {
            return imageRevision()
          } }}
          >
            <ItemPreviewProvider>{props.children}</ItemPreviewProvider>
          </ImageRequestContext>
        </ImageProxyContext>
      </QueryClientProvider>
    </I18nProvider>
  )
}
