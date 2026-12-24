import type { JSX } from "@solidjs/web"
import type { RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { LiveCardViewModel, NewsItem } from "@/types/feed"
import { createMemo, createSignal, omit, Show } from "solid-js"
import { getNewsItemsPresentation } from "@/lib/feed/item-layout"
import { FeedMarkScaleProvider } from "./feed-mark-scale"
import { Ranking } from "./ranking"
import { Timeline } from "./timeline"
import { UnorderedList } from "./unordered-list"

interface LiveCardItemsProps {
  items: NewsItem[]
  rankingHistory?: RankingHistoryFeed
  presentationType?: LiveCardViewModel["metadata"]["type"]
  scrollElement: HTMLDivElement | null
}
export function CardNewsList(props: Omit<LiveCardItemsProps, "scrollElement"> & {
  feedKey: string
  fetching: boolean
  fallback?: JSX.Element
}) {
  const [scrollElement, setScrollElement] = createSignal<HTMLDivElement | null>(null)
  return (
    <div data-slot="card-feed-scroll" ref={setScrollElement} onPointerDown={event => event.stopPropagation()} class="relative min-h-0 flex-1 overflow-y-auto p-(--inset-panel) last:curve-inherit">
      <div aria-busy={props.fetching ? "true" : "false"} class="min-h-full">
        {props.items.length > 0
          ? (
              <FeedMarkScaleProvider items={props.items} feedKey={props.feedKey}>
                <LiveCardItems items={props.items} rankingHistory={props.rankingHistory} presentationType={props.presentationType} scrollElement={scrollElement()} />
              </FeedMarkScaleProvider>
            )
          : props.fallback}
      </div>
    </div>
  )
}

export function LiveCardItems(props: LiveCardItemsProps): JSX.Element {
  const rest = omit(props, "presentationType", "rankingHistory")
  const presentation = createMemo(() => getNewsItemsPresentation(rest.items, props.presentationType))
  const timeline = () => {
    const view = presentation()
    return view.type === "timeline" && view.times
  }
  return (
    <Show
      when={timeline()}
      fallback={presentation().type === "ranking"
        ? <Ranking {...rest} rankingHistory={props.rankingHistory} />
        : <UnorderedList {...rest} />}
    >
      {times => <Timeline {...rest} times={times()} />}
    </Show>
  )
}
