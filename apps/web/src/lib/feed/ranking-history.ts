import { daemonCall } from "../daemon"

export interface RankingPosition {
  observedAt: number
  position: number | null
}
export interface RankingHistoryData {
  positions: RankingPosition[]
  queriedAt: number
}
export interface RankingHistoryFeed {
  cardId: string
  feedVersion: number
  params: Record<string, unknown>
}
export interface RankingHistoryQuery extends RankingHistoryFeed {
  id?: string
  url: string
}
export function fetchRankingHistory(input: RankingHistoryQuery, signal?: AbortSignal): Promise<RankingPosition[]> {
  return daemonCall("app.ranking", input, { signal })
}
