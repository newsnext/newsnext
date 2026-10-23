import type { RankingHistoryFeed } from "@/lib/ranking-history"
import type { LiveCardViewModel, NewsItem } from "@/typings/feed"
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

export function LiveCardItems({ presentationType, rankingHistory, ...props }: LiveCardItemsProps): React.JSX.Element {
  const presentation = getNewsItemsPresentation(props.items, presentationType)
  if (presentation.type === "ranking") return <Ranking {...props} rankingHistory={rankingHistory} />
  if (presentation.type === "list") return <UnorderedList {...props} />
  return <Timeline {...props} times={presentation.times} />
}
