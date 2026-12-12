import type { QueryClient, QueryKey } from "@tanstack/solid-query"
import type { ParentProps } from "solid-js"
import { RSS_FEED_ID } from "@newsnext/application/feed/builtin-rss"
import { ImageProxyContext, ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { hashKey, QueryClientProvider } from "@tanstack/solid-query"
import { createEffect, createSignal, onSettled } from "solid-js"
import { I18nProvider } from "@/components/i18n-provider"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { useTypography } from "@/hooks/use-typography"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/appearance/theme"
import { subscribeDaemonEvent } from "@/lib/daemon-events"
import { feedCatalogQueryFilter } from "@/lib/feed/catalog-queries"
import { getLiveCardInputKey, LIVE_CARD_SUMMARIES_QUERY_KEY } from "@/lib/feed/live-card-presentation"
import { applyLiveCardResult } from "@/lib/feed/live-card-results"
import { invalidateProxyImages, loadProxyImage } from "@/lib/image"
import { applicationData as storeApplicationData } from "@/store/board"

interface AppProviderProps {
  queryClient: QueryClient
}
export function AppProvider(props: ParentProps<AppProviderProps>) {
  useTypography()
  const [imageRevision, setImageRevision] = createSignal(0)
  const invalidateImages = () => {
    invalidateProxyImages()
    setImageRevision(value => value + 1)
  }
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
  })
  useDaemonEvent("browser.offline", invalidateImages)
  useDaemonEvent("browser.selectionChanged", () => {
    invalidateImages()
    const liveCards = storeApplicationData().liveCards
    const feeds = {
      predicate: ({ queryKey }: { queryKey: QueryKey }) => queryKey[0] === "feed" && queryKey[1] !== RSS_FEED_ID,
    }
    const cards = {
      predicate: ({ queryKey }: { queryKey: QueryKey }) => queryKey[0] === "card" && liveCards[String(queryKey[1])]?.feedId !== RSS_FEED_ID,
    }
    const refresh = async () => {
      await Promise.all([props.queryClient.cancelQueries(feeds), props.queryClient.cancelQueries(cards)])
      await Promise.all([props.queryClient.resetQueries(feeds), props.queryClient.invalidateQueries(cards)])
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
    const unsubscribeUpdated = subscribeDaemonEvent("liveCard.changed", (cardUpdate) => {
      const card = storeApplicationData().liveCards[cardUpdate.cardId]
      if (!card || cardUpdate.cardId !== cardUpdate.state.cardId)
        return
      applyLiveCardResult(currentQueryClient, card, cardUpdate.state)
    })
    const unsubscribeReconnected = subscribeDaemonEvent("reconnected", ({ initial }) => {
      invalidateImages()
      // A late first handshake must not cancel and restart a hydrated card's
      // pending refresh. Recover normally after an actual gap in the stream.
      void currentQueryClient.invalidateQueries({}, { cancelRefetch: !initial })
    })
    return () => {
      unsubscribeUpdated()
      unsubscribeReconnected()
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
