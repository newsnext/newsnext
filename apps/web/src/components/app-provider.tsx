import type { QueryClient, QueryKey } from "@tanstack/solid-query"
import type { ParentProps } from "solid-js"
import { hashKey } from "@tanstack/solid-query"
import { createEffect, createSignal } from "solid-js"
import { PreviewProvider } from "@/components/preview-provider"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { setObservedCards } from "@/lib/daemon"
import { feedCatalogQueryFilter } from "@/lib/feed/catalog-queries"
import { observeActiveLiveCards } from "@/lib/feed/live-card-observers"
import { getLiveCardInputKey, LIVE_CARD_SUMMARIES_QUERY_KEY } from "@/lib/feed/live-card-presentation"
import { applyLiveCardResult } from "@/lib/feed/live-card-results"
import { applyLiveCardSummary } from "@/lib/feed/live-card-summaries"
import { invalidateProxyImages } from "@/lib/image"
import { applicationData as storeApplicationData } from "@/store/board"

interface AppProviderProps {
  queryClient: QueryClient
}
export function AppProvider(props: ParentProps<AppProviderProps>) {
  const [imageRevision, setImageRevision] = createSignal(0)
  const invalidateImages = () => {
    invalidateProxyImages()
    setImageRevision(value => value + 1)
  }
  useDaemonEvent("browser.changed", () => {
    invalidateImages()
    void props.queryClient.invalidateQueries({ queryKey: ["app-connection"], exact: true })
  })
  useDaemonEvent("browser.selectionChanged", () => {
    const liveCards = storeApplicationData().liveCards
    const feeds = {
      predicate: ({ queryKey: [kind, , browserConnectionId] }: { queryKey: QueryKey }) => kind === "feed" && !browserConnectionId,
    }
    const placements = {
      predicate: ({ queryKey: [kind, id, browserConnectionId] }: { queryKey: QueryKey }) => kind === "card"
        ? !liveCards[String(id)]?.browserConnectionId
        : kind === "live-widget" && !browserConnectionId,
    }
    const refresh = async () => {
      await Promise.all([props.queryClient.cancelQueries(feeds), props.queryClient.cancelQueries(placements)])
      await Promise.all([props.queryClient.resetQueries(feeds), props.queryClient.invalidateQueries(placements)])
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
  createEffect(() => props.queryClient, client => observeActiveLiveCards(client, setObservedCards))
  useDaemonEvent("liveCard.summary", (summary) => {
    const card = storeApplicationData().liveCards[summary.cardId]
    if (card)
      applyLiveCardSummary(props.queryClient, card, summary)
  })
  useDaemonEvent("liveCard.changed", ({ cardId, state }) => {
    const card = storeApplicationData().liveCards[cardId]
    if (card && cardId === state.cardId)
      applyLiveCardResult(props.queryClient, card, state)
  })
  useDaemonEvent("reconnected", ({ initial }) => {
    invalidateImages()
    // A late first handshake must not restart a hydrated card's pending refresh.
    void props.queryClient.invalidateQueries({}, { cancelRefetch: !initial })
  })
  return <PreviewProvider queryClient={props.queryClient} imageRevision={imageRevision()}>{props.children}</PreviewProvider>
}
