import type { JSX } from "@solidjs/web"
import type { RankingHistoryFeed } from "@/lib/ranking-history"
import type { LiveCardViewModel, NewsItem } from "@/typings/feed"
import { createMemo, omit } from "solid-js"
import { getNewsItemsPresentation } from "@/lib/feed/presentation"
import { Ranking } from "./ranking"
import { Timeline } from "./timeline"
import { UnorderedList } from "./unordered-list"

interface LiveCardItemsProps {
  items: NewsItem[]
  rankingHistory?: RankingHistoryFeed
  markScale?: number
  presentationType?: LiveCardViewModel["metadata"]["type"]
  scrollElement: HTMLDivElement | null
}
export function LiveCardItems(props: LiveCardItemsProps): JSX.Element {
  const rest = omit(props, "presentationType", "rankingHistory")
  const presentation = createMemo(() => getNewsItemsPresentation(rest.items, props.presentationType))
  return (
    <>
      {presentation().type === "ranking"
        ? <Ranking {...rest} rankingHistory={props.rankingHistory} />
        : presentation().type === "list"
          ? <UnorderedList {...rest} />
          : (
              <Timeline
                {...rest}
                times={"times" in presentation()
                  ? (presentation() as {
                      times: number[]
                    }).times
                  : []}
              />
            )}
    </>
  )
}
