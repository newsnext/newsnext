import type { SourceText } from "@newsnext/sdk/models"
import type { RankingHistorySource } from "@/lib/ranking-history"
import type { LiveCardViewModel, NewsItem } from "@/typings/source"
import { getNewsItemsPresentation } from "@/lib/source/presentation"
import { Ranking } from "./ranking"
import { Timeline } from "./timeline"
import { UnorderedList } from "./unordered-list"

interface LiveCardItemsProps {
  items: NewsItem[]
  annotations?: SourceText[]
  rankingHistory?: RankingHistorySource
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
