import type { ActionInput, ActionName, ActionResult } from "@newsnext/sdk/actions"
import type { RankingHistoryQuery, RankingPosition } from "./ranking-history"

export interface BackgroundService {
  action: { execute: <Name extends ActionName>(name: Name, input: ActionInput<Name>) => Promise<ActionResult<Name>> }
  rankingHistory: (input: RankingHistoryQuery) => Promise<RankingPosition[]>
}
